'use strict';

/*
 * calibrationCharts.js — real-time visualisation of the compass/pan
 * calibration debug output, plus a self-contained Markdown report export.
 *
 * The firmware's calibration code prints a debug stream (ts=..., evSample=...,
 * magZero..., EVB..., softIron..., Raw STD=..., Set pan_inverted=...) that the
 * Configuration tab forwards here while debug mode is enabled (see
 * TABS.configuration.captureDebugLine). This module parses that stream into a
 * data model, redraws the charts live, and can export a single self-contained
 * Markdown report (figures embedded as base64 PNG + summary + raw log).
 *
 * The parser / model / verification / report builder are pure (no DOM) so they
 * can be unit-tested in Node; the chart rendering and window wiring are
 * browser-only and guarded.
 *
 * Mirrors the algorithm documented in logs/analisis-calibracion-magnetica.md
 * and logs/plot_calibration.py.
 */

var CalibCharts = (function () {

    // ---- palette (matches plot_calibration.py) ----
    var C = {
        accepted:  '#2ca02c',
        rejected:  '#d62728',
        small:     '#ff7f0e',
        data:      '#1f77b4',
        corrected: '#2ca02c',
        circle:    '#9467bd',
        ellipse:   '#8c564b',
        axis:      '#777777',
        grid:      '#e3e3e3',
        text:      '#333333',
        bg:        '#ffffff'
    };

    var TH = {
        angle_min: 9.0, glitch_max: 90.0, dist_min: 10.0,
        success: 340.0, gate_close: 380.0, samples: 32
    };

    // ------------------------------------------------------------------
    // data model
    // ------------------------------------------------------------------
    function emptyModel() {
        return {
            readings: [],        // {ts,p2x,p2y,p1x,p1y,vap12,dist,da,sda}
            accepted: [],        // {i,sa,ssa}
            covPerSample: [],    // {i,b11,b12,b21,b22}
            magZeroMin: {}, magZeroMax: {}, magZero: {},
            scalars: {},         // EVB11, EVAL(X), EVSCALE, phase, ...
            softIron: null,      // [ [a,b], [c,d] ]
            circleRadius: null,
            backtest: [],        // [ [mx,my,cx,cy], ... ]
            rawStd: null, corrStd: null,
            panInverted: null,
            rawLines: [],        // calibration-related firmware lines (for the report)
            acceptedMask: []     // per-reading boolean (sequential gate replay)
        };
    }

    var model = emptyModel();
    var dirty = false;
    var renderTimer = null;
    var onRender = null;   // set by the UI (main window) to redraw

    // ------------------------------------------------------------------
    // parsers (firmware lines WITHOUT the configurator's "date @ time -- " prefix)
    // ------------------------------------------------------------------
    var RE_READ = /^ts=(\d+),\s*p2x=(-?\d+),\s*p2y=(-?\d+),\s*p1x=(-?\d+),\s*p1y=(-?\d+),\s*vap12=(-?[\d.]+),\s*dist=(-?[\d.]+),\s*da=(-?[\d.]+)\s+sda=(-?[\d.]+)/;
    var RE_ACC  = /^evSample=(\d+),sum_vec_angle=(-?[\d.]+),signed_sum_vec_angle=(-?[\d.]+)/;
    var RE_COV  = /^evSample=(\d+),evb11=(-?[\d.]+),evb12=(-?[\d.]+),ev21=(-?[\d.]+),ev22=(-?[\d.]+)/;
    var RE_MIN  = /magZeroTempMin\.raw\[(\d)\]=(-?\d+)/;
    var RE_MAX  = /magZeroTempMax\.raw\[(\d)\]=(-?\d+)/;
    var RE_MZ   = /MagZero\[(\d)\]=(-?\d+)/;
    var RE_BACK = /^(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)$/;
    var RE_STD  = /Raw STD=(\d+)\s+Corrected STD=(\d+)/;
    var RE_PINV = /Set pan_inverted=(\d+)/;
    var RE_CIRC = /^circle radius=(-?[\d.]+)/;
    var SCALAR_KEYS = ['EVB11','EVB12','EVB21','EVB22','TR(B)','DET(B)','EVAL(X)','EVAL(Y)',
                       'EVSCALE','EVECX','EVECY','primary','secondary','phase1','phase2','phase'];

    function num(s) { return parseFloat(s); }

    /*
     * Feed one firmware debug line. Returns true if it was recognised as
     * calibration output (and therefore stored in the model / report log).
     */
    function feedLine(raw) {
        var line = String(raw).replace(/[\r\n]+$/g, '').replace(/^\s+|\s+$/g, '');
        // strip a dangling CLI prompt fragment if present
        if (line.charAt(0) === '#') line = line.substring(1).replace(/^\s+/, '');
        if (!line) return false;

        var m;
        if ((m = RE_READ.exec(line))) {
            model.readings.push({ts:num(m[1]),p2x:num(m[2]),p2y:num(m[3]),p1x:num(m[4]),
                                 p1y:num(m[5]),vap12:num(m[6]),dist:num(m[7]),da:num(m[8]),sda:num(m[9])});
            replayGate();
            keep(line); markDirty(); return true;
        }
        if ((m = RE_COV.exec(line))) {
            model.covPerSample.push({i:num(m[1]),b11:num(m[2]),b12:num(m[3]),b21:num(m[4]),b22:num(m[5])});
            keep(line); markDirty(); return true;
        }
        if ((m = RE_ACC.exec(line))) {
            model.accepted.push({i:num(m[1]),sa:num(m[2]),ssa:num(m[3])});
            keep(line); markDirty(); return true;
        }
        if ((m = RE_MIN.exec(line))) { model.magZeroMin[m[1]] = num(m[2]); keep(line); markDirty(); return true; }
        if ((m = RE_MAX.exec(line))) { model.magZeroMax[m[1]] = num(m[2]); keep(line); markDirty(); return true; }
        if ((m = RE_MZ.exec(line)))  { model.magZero[m[1]]  = num(m[2]); keep(line); markDirty(); return true; }
        if ((m = RE_BACK.exec(line))) {
            model.backtest.push([num(m[1]),num(m[2]),num(m[3]),num(m[4])]);
            keep(line); markDirty(); return true;
        }
        if ((m = RE_STD.exec(line))) {
            model.rawStd = parseInt(m[1],10); model.corrStd = parseInt(m[2],10);
            keep(line); markDirty(); return true;
        }
        if ((m = RE_PINV.exec(line))) { model.panInverted = parseInt(m[1],10); keep(line); markDirty(); return true; }
        if ((m = RE_CIRC.exec(line))) { model.circleRadius = num(m[1]); keep(line); markDirty(); return true; }
        if (line.indexOf('softIron[0][0]=') === 0) {
            var v0 = (line.match(/=\s*(-?[\d.]+)/g) || []).map(function (s) { return num(s.replace('=','')); });
            model._si0 = v0.slice(0,2); keep(line); markDirty(); return true;
        }
        if (line.indexOf('softIron[1][0]=') === 0) {
            var v1 = (line.match(/=\s*(-?[\d.]+)/g) || []).map(function (s) { return num(s.replace('=','')); });
            model._si1 = v1.slice(0,2);
            if (model._si0 && model._si1) model.softIron = [model._si0.slice(), model._si1.slice()];
            keep(line); markDirty(); return true;
        }
        for (var k = 0; k < SCALAR_KEYS.length; k++) {
            var key = SCALAR_KEYS[k];
            if (line.indexOf(key + '=') === 0) {
                model.scalars[key] = num(line.substring(key.length + 1));
                keep(line); markDirty(); return true;
            }
        }
        return false;
    }

    function keep(line) {
        model.rawLines.push(line);
        if (model.rawLines.length > 4000) model.rawLines.splice(0, model.rawLines.length - 4000);
    }

    /*
     * Replay the firmware acceptance gate sequentially over the readings so the
     * charts can tell accepted from rejected exactly as the firmware does
     * (depends on the accumulated sum_vec_angle and the sample count).
     */
    function replayGate() {
        var mask = [], cum = 0, count = 0;
        for (var i = 0; i < model.readings.length; i++) {
            var r = model.readings[i];
            var ok = (r.da > TH.angle_min && r.da < TH.glitch_max &&
                      r.dist > TH.dist_min && count < TH.samples && cum < TH.gate_close);
            mask.push(ok);
            if (ok) { if (count > 0) cum += r.da; count++; }
        }
        model.acceptedMask = mask;
    }

    function reset() {
        model = emptyModel();
        markDirty();
    }

    // prefix the configurator log adds to every entry ("2026-12-08  @ 10:47:50 -- ")
    var RE_PREFIX = /^\s*\d{4}-\d{2}-\d{2}[^\n]*?--\s*/;

    /*
     * Load a whole log file (exported from the configurator log window or
     * a raw firmware capture): strip the timestamp prefix when present and
     * feed every line to the parser. Returns the number of calibration
     * lines recognised.
     */
    function feedText(text) {
        var lines = String(text).split(/\r?\n/);
        var fed = 0;
        for (var i = 0; i < lines.length; i++) {
            if (!lines[i].trim())
                continue;
            var l = lines[i].replace(RE_PREFIX, '');
            if (feedLine(l))
                fed++;
        }
        markDirty();
        return fed;
    }

    function markDirty() {
        dirty = true;
        if (renderTimer === null) {
            renderTimer = setTimeout(function () {
                renderTimer = null;
                if (dirty) { dirty = false; if (onRender) onRender(); }
            }, 120);
        }
    }

    // ------------------------------------------------------------------
    // numerical verification (re-derive and compare with the logged values)
    // ------------------------------------------------------------------
    function verify() {
        var v = {}, s = model.scalars;
        if (s.EVB11 !== undefined && s.EVB22 !== undefined) {
            var a = s.EVB11, b = s.EVB12, c = s.EVB22;
            var tr = -(a + c);
            var det = a * c - (s.EVB21 !== undefined ? s.EVB21 : b) * b;
            var disc = Math.max(tr * tr - 4 * det, 0);
            var eX = (-tr + Math.sqrt(disc)) / 2, eY = (-tr - Math.sqrt(disc)) / 2;
            v.eig = [eX, eY];
            if (s['EVAL(X)'] !== undefined)
                v.eigErr = Math.max(Math.abs(eX - s['EVAL(X)']), Math.abs(eY - (s['EVAL(Y)'] !== undefined ? s['EVAL(Y)'] : eY)));
            if (eY > 0) v.evscale = Math.sqrt(eX / eY);
        }
        if (model.softIron && s.phase !== undefined && s.EVSCALE !== undefined) {
            var ph = s.phase * Math.PI / 180, sc = s.EVSCALE;
            var si = [[Math.cos(ph), Math.sin(ph)], [-Math.sin(ph) * sc, Math.cos(ph) * sc]];
            v.softIron = si;
            var err = 0;
            for (var r = 0; r < 2; r++) for (var q = 0; q < 2; q++)
                err = Math.max(err, Math.abs(si[r][q] - model.softIron[r][q]));
            v.softIronErr = err;
        }
        if (model.softIron && model.backtest.length) {
            var M = model.softIron;
            var A = [[M[0][0], M[1][0]], [M[0][1], M[1][1]]];
            var berr = 0;
            for (var i = 0; i < model.backtest.length; i++) {
                var p = model.backtest[i];
                var px = A[0][0] * p[0] + A[0][1] * p[1];
                var py = A[1][0] * p[0] + A[1][1] * p[1];
                berr = Math.max(berr, Math.abs(px - p[2]), Math.abs(py - p[3]));
            }
            v.backtestErr = berr;
        }
        if (model.backtest.length && model.circleRadius !== null) {
            var R = model.circleRadius, n = model.backtest.length;
            var rb = [], ra = [];
            for (var j = 0; j < n; j++) {
                rb.push(Math.hypot(model.backtest[j][0], model.backtest[j][1]));
                ra.push(Math.hypot(model.backtest[j][2], model.backtest[j][3]));
            }
            var sd = function (arr) { var s2 = 0; for (var t = 0; t < arr.length; t++) { var d = arr[t] - R; s2 += d * d; } return Math.sqrt(s2 / (arr.length - 1)) * 1000; };
            v.sd1 = sd(rb); v.sd2 = sd(ra);
            v.meanRb = rb.reduce(function (x, y) { return x + y; }, 0) / n;
            v.meanRa = ra.reduce(function (x, y) { return x + y; }, 0) / n;
            v.guardKeeps = v.sd2 < v.sd1;
        }
        return v;
    }

    function hasData() {
        return model.readings.length > 0 || model.accepted.length > 0 || model.backtest.length > 0;
    }

    // ------------------------------------------------------------------
    // Markdown report (pure; figures supplied as base64 PNG data URIs)
    // ------------------------------------------------------------------
    function T(key, fallback) {
        if (typeof i18n !== 'undefined' && i18n.getMessage) {
            var m = i18n.getMessage(key);
            if (m && m !== key) return m;   // i18next returns the key when missing
        }
        return fallback;
    }

    // log a message in the GUI log, translated when the i18n key exists
    function notice(key, fallback, args) {
        var text = fallback;
        if (typeof i18n !== 'undefined' && i18n.getMessage) {
            var m = i18n.getMessage(key, args);
            if (m && m !== key) text = m;
        }
        if (typeof GUI !== 'undefined' && GUI.log) GUI.log(text);
    }

    function buildReport(figures, meta) {
        figures = figures || {};   // {trajectory:uri, da:uri, cumulative:uri, centered:uri, corrected:uri, radial:uri}
        meta = meta || {};
        var s = model.scalars;
        var v = verify();
        var L = [];
        var f1 = function (x, d) { return (x === undefined || x === null || isNaN(x)) ? '—' : Number(x).toFixed(d === undefined ? 3 : d); };

        L.push('# ' + T('calibReportTitle', 'Magnetic calibration report'));
        L.push('');
        L.push('- ' + T('calibReportDate', 'Date') + ': ' + (meta.date || new Date().toISOString()));
        if (meta.board)    L.push('- ' + T('calibReportBoard', 'Board') + ': ' + meta.board);
        if (meta.firmware) L.push('- ' + T('calibReportFirmware', 'Firmware') + ': ' + meta.firmware);
        L.push('');

        L.push('## ' + T('calibReportSummary', 'Summary'));
        L.push('');
        L.push('| ' + T('calibReportQuantity', 'Quantity') + ' | ' + T('calibReportValue', 'Value') + ' |');
        L.push('|---|---|');
        L.push('| ' + T('calibReadings', 'Readings') + ' | ' + model.readings.length + ' |');
        L.push('| ' + T('calibAccepted', 'Accepted samples') + ' | ' + model.accepted.length + ' |');
        if (model.accepted.length) {
            var last = model.accepted[model.accepted.length - 1];
            L.push('| ' + T('calibAbsRotation', 'Absolute rotation') + ' | ' + f1(last.sa, 1) + '° |');
            L.push('| ' + T('calibNetRotation', 'Net (signed) rotation') + ' | ' + f1(last.ssa, 1) + '° |');
        }
        if (model.magZero[0] !== undefined)
            L.push('| ' + T('calibHardIron', 'Hard iron (magZero)') + ' | X=' + model.magZero[0] + ', Y=' + model.magZero[1] + (model.magZero[2] !== undefined ? ', Z=' + model.magZero[2] : '') + ' |');
        if (s.EVSCALE !== undefined) L.push('| EVSCALE | ' + f1(s.EVSCALE) + ' |');
        if (s.primary !== undefined) L.push('| primary / secondary | ' + f1(s.primary) + ' / ' + f1(s.secondary) + ' |');
        if (s.phase !== undefined)   L.push('| phase | ' + f1(s.phase, 2) + '° |');
        if (model.circleRadius !== null) L.push('| ' + T('calibCircleRadius', 'Circle radius') + ' | ' + f1(model.circleRadius) + ' |');
        if (model.rawStd !== null)   L.push('| Raw STD / Corrected STD | ' + model.rawStd + ' / ' + model.corrStd + ' |');
        if (v.guardKeeps !== undefined) L.push('| ' + T('calibGuard', 'Guard (sd2<sd1)') + ' | ' + (v.guardKeeps ? T('calibGuardKeeps', 'keeps matrix') : T('calibGuardResets', 'would reset to identity')) + ' |');
        if (model.panInverted !== null) L.push('| pan_inverted | ' + model.panInverted + ' |');
        L.push('');

        function fig(title, uri) {
            if (!uri) return;
            L.push('## ' + title);
            L.push('');
            L.push('![](' + uri + ')');
            L.push('');
        }
        fig(T('calibFigAcquisition', 'Acquisition'), figures.trajectory);
        fig(T('calibFigAcquisitionGate', 'Acceptance gate'), figures.da);
        fig(T('calibFigCumulative', 'Cumulative rotation'), figures.cumulative);
        fig(T('calibFigCentered', 'Centered samples, ellipse and target circle'), figures.centered);
        fig(T('calibFigCorrected', 'Corrected samples'), figures.corrected);
        fig(T('calibFigRadial', 'Radial spread before/after'), figures.radial);

        L.push('## ' + T('calibReportVerification', 'Numerical verification'));
        L.push('');
        L.push('| ' + T('calibReportQuantity', 'Quantity') + ' | ' + T('calibReportMaxError', 'Max error') + ' |');
        L.push('|---|---|');
        if (v.eigErr !== undefined) L.push('| eigenvalues | ' + v.eigErr.toExponential(2) + ' |');
        if (v.softIronErr !== undefined) L.push('| softIron matrix | ' + v.softIronErr.toExponential(2) + ' |');
        if (v.backtestErr !== undefined) L.push('| corrected points | ' + v.backtestErr.toExponential(2) + ' |');
        if (v.sd1 !== undefined) L.push('| radial SD before | ' + f1(v.sd1, 1) + ' |');
        if (v.sd2 !== undefined) L.push('| radial SD after | ' + f1(v.sd2, 1) + ' |');
        L.push('');

        L.push('## ' + T('calibReportLog', 'Raw debug log'));
        L.push('');
        L.push('```');
        for (var i = 0; i < model.rawLines.length; i++) L.push(model.rawLines[i]);
        L.push('```');
        L.push('');
        return L.join('\n');
    }

    // ------------------------------------------------------------------
    // SVG helpers (browser)
    // ------------------------------------------------------------------
    var SVG_NS = 'http://www.w3.org/2000/svg';
    function el(name, attrs) {
        var e = document.createElementNS(SVG_NS, name);
        if (attrs) for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
        return e;
    }
    function niceTicks(min, max, count) {
        if (!(isFinite(min) && isFinite(max))) return [0];
        if (min === max) { min -= 1; max += 1; }
        var span = max - min;
        var step = Math.pow(10, Math.floor(Math.log(span / count) / Math.LN10));
        var err = (span / count) / step;
        if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
        var start = Math.ceil(min / step) * step;
        var out = [];
        for (var val = start; val <= max + step * 1e-6; val += step) out.push(Math.round(val / step) * step);
        return out;
    }
    function fmtTick(v) {
        var a = Math.abs(v);
        if (a >= 1000) return (v / 1000) + 'k';
        if (a >= 10 || a === 0) return String(Math.round(v * 100) / 100);
        return String(Math.round(v * 1000) / 1000);
    }

    /*
     * Generic chart. cfg:
     *   title, xlabel, ylabel, width, height, equal(bool)
     *   points: [{x,y,fill,r,opacity}]
     *   lines:  [{pts:[[x,y]..], stroke, dash, width}]
     *   hlines: [{y, stroke, dash, label}]
     *   circles:[{cx,cy,r,stroke,dash,width}]
     *   ellipses:[{cx,cy,rx,ry,rot,stroke,dash,width}]
     *   arrows: [{x1,y1,x2,y2,stroke,width}]
     *   markers:[{x,y,fill}]  (e.g. MagZero centre)
     */
    function drawChart(container, cfg) {
        if (!container) return null;
        while (container.firstChild) container.removeChild(container.firstChild);

        var W = cfg.width || 340, H = cfg.height || 250;
        var M = {t: 30, r: 14, b: 40, l: 50};
        var pw = W - M.l - M.r, ph = H - M.t - M.b;

        // collect domain
        var xs = [], ys = [];
        (cfg.points || []).forEach(function (p) { xs.push(p.x); ys.push(p.y); });
        (cfg.lines || []).forEach(function (l) { l.pts.forEach(function (p) { xs.push(p[0]); ys.push(p[1]); }); });
        (cfg.hlines || []).forEach(function (h) { ys.push(h.y); });
        (cfg.circles || []).forEach(function (c) { xs.push(c.cx - c.r); xs.push(c.cx + c.r); ys.push(c.cy - c.r); ys.push(c.cy + c.r); });
        (cfg.ellipses || []).forEach(function (e) {
            var rr = Math.max(e.rx, e.ry);
            xs.push(e.cx - rr); xs.push(e.cx + rr); ys.push(e.cy - rr); ys.push(e.cy + rr);
        });
        (cfg.markers || []).forEach(function (m) { xs.push(m.x); ys.push(m.y); });

        if (!xs.length) { xs = [0, 1]; ys = [0, 1]; }
        var xmin = Math.min.apply(null, xs), xmax = Math.max.apply(null, xs);
        var ymin = Math.min.apply(null, ys), ymax = Math.max.apply(null, ys);
        var padX = (xmax - xmin) * 0.08 || 1, padY = (ymax - ymin) * 0.08 || 1;
        xmin -= padX; xmax += padX; ymin -= padY; ymax += padY;

        if (cfg.equal) {
            var side = Math.max(xmax - xmin, ymax - ymin);
            var cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
            xmin = cx - side / 2; xmax = cx + side / 2;
            ymin = cy - side / 2; ymax = cy + side / 2;
            // make plot square
            var dim = Math.min(pw, ph);
            pw = ph = dim;
            M.l = M.l + (W - M.l - M.r - dim) / 2;
        }

        var sx = function (v) { return M.l + (v - xmin) / (xmax - xmin) * pw; };
        var sy = function (v) { return M.t + ph - (v - ymin) / (ymax - ymin) * ph; };

        var svg = el('svg', {xmlns: SVG_NS, width: W, height: H, viewBox: '0 0 ' + W + ' ' + H});
        svg.appendChild(el('rect', {x: 0, y: 0, width: W, height: H, fill: C.bg}));

        // grid + axes
        var xt = niceTicks(xmin, xmax, 5), yt = niceTicks(ymin, ymax, 5);
        xt.forEach(function (t) {
            svg.appendChild(el('line', {x1: sx(t), y1: M.t, x2: sx(t), y2: M.t + ph, stroke: C.grid, 'stroke-width': 1}));
            var tx = el('text', {x: sx(t), y: M.t + ph + 16, 'font-size': 9, fill: C.text, 'text-anchor': 'middle', 'font-family': 'sans-serif'});
            tx.textContent = fmtTick(t); svg.appendChild(tx);
        });
        yt.forEach(function (t) {
            svg.appendChild(el('line', {x1: M.l, y1: sy(t), x2: M.l + pw, y2: sy(t), stroke: C.grid, 'stroke-width': 1}));
            var tx = el('text', {x: M.l - 6, y: sy(t) + 3, 'font-size': 9, fill: C.text, 'text-anchor': 'end', 'font-family': 'sans-serif'});
            tx.textContent = fmtTick(t); svg.appendChild(tx);
        });
        svg.appendChild(el('rect', {x: M.l, y: M.t, width: pw, height: ph, fill: 'none', stroke: C.axis, 'stroke-width': 1}));

        // axis labels
        if (cfg.xlabel) { var lx = el('text', {x: M.l + pw / 2, y: H - 8, 'font-size': 10, fill: C.text, 'text-anchor': 'middle', 'font-family': 'sans-serif'}); lx.textContent = cfg.xlabel; svg.appendChild(lx); }
        if (cfg.ylabel) { var ly = el('text', {x: 12, y: M.t + ph / 2, 'font-size': 10, fill: C.text, 'text-anchor': 'middle', 'font-family': 'sans-serif', transform: 'rotate(-90 12 ' + (M.t + ph / 2) + ')'}); ly.textContent = cfg.ylabel; svg.appendChild(ly); }
        if (cfg.title) { var tt = el('text', {x: W / 2, y: 16, 'font-size': 11, 'font-weight': 'bold', fill: C.text, 'text-anchor': 'middle', 'font-family': 'sans-serif'}); tt.textContent = cfg.title; svg.appendChild(tt); }

        // horizontal threshold lines
        (cfg.hlines || []).forEach(function (h) {
            svg.appendChild(el('line', {x1: M.l, y1: sy(h.y), x2: M.l + pw, y2: sy(h.y), stroke: h.stroke, 'stroke-width': 1.2, 'stroke-dasharray': h.dash || '5,4'}));
            if (h.label) { var ht = el('text', {x: M.l + pw - 4, y: sy(h.y) - 3, 'font-size': 8.5, fill: h.stroke, 'text-anchor': 'end', 'font-family': 'sans-serif'}); ht.textContent = h.label; svg.appendChild(ht); }
        });

        // lines
        (cfg.lines || []).forEach(function (l) {
            var d = l.pts.map(function (p, i) { return (i ? 'L' : 'M') + sx(p[0]) + ' ' + sy(p[1]); }).join(' ');
            svg.appendChild(el('path', {d: d, fill: 'none', stroke: l.stroke, 'stroke-width': l.width || 1.2, 'stroke-dasharray': l.dash || ''}));
        });

        // ellipses / circles
        (cfg.ellipses || []).forEach(function (e) {
            svg.appendChild(el('ellipse', {cx: sx(e.cx), cy: sy(e.cy), rx: Math.abs(sx(e.cx + e.rx) - sx(e.cx)), ry: Math.abs(sy(e.cy) - sy(e.cy + e.ry)),
                fill: 'none', stroke: e.stroke, 'stroke-width': e.width || 1.5, 'stroke-dasharray': e.dash || '',
                transform: 'rotate(' + (e.rot || 0) + ' ' + sx(e.cx) + ' ' + sy(e.cy) + ')'}));
        });
        (cfg.circles || []).forEach(function (c) {
            svg.appendChild(el('circle', {cx: sx(c.cx), cy: sy(c.cy), r: Math.abs(sx(c.cx + c.r) - sx(c.cx)), fill: 'none', stroke: c.stroke, 'stroke-width': c.width || 1.5, 'stroke-dasharray': c.dash || ''}));
        });

        // points
        (cfg.points || []).forEach(function (p) {
            svg.appendChild(el('circle', {cx: sx(p.x), cy: sy(p.y), r: p.r || 2.5, fill: p.fill, opacity: p.opacity === undefined ? 1 : p.opacity, stroke: '#00000055', 'stroke-width': 0.4}));
        });

        // markers
        (cfg.markers || []).forEach(function (m) {
            svg.appendChild(el('path', {d: 'M' + (sx(m.x) - 6) + ' ' + sy(m.y) + ' H' + (sx(m.x) + 6) + ' M' + sx(m.x) + ' ' + (sy(m.y) - 6) + ' V' + (sy(m.y) + 6), stroke: m.fill || '#000', 'stroke-width': 2.5}));
        });

        // arrows
        (cfg.arrows || []).forEach(function (a) {
            svg.appendChild(el('line', {x1: sx(a.x1), y1: sy(a.y1), x2: sx(a.x2), y2: sy(a.y2), stroke: a.stroke, 'stroke-width': a.width || 1.6}));
            var ang = Math.atan2(sy(a.y2) - sy(a.y1), sx(a.x2) - sx(a.x1));
            var ah = 7;
            svg.appendChild(el('path', {d: 'M' + sx(a.x2) + ' ' + sy(a.y2) +
                ' L' + (sx(a.x2) - ah * Math.cos(ang - 0.4)) + ' ' + (sy(a.y2) - ah * Math.sin(ang - 0.4)) +
                ' L' + (sx(a.x2) - ah * Math.cos(ang + 0.4)) + ' ' + (sy(a.y2) - ah * Math.sin(ang + 0.4)) + ' Z',
                fill: a.stroke}));
        });

        container.appendChild(svg);
        return svg;
    }

    // ------------------------------------------------------------------
    // chart builders from the model
    // ------------------------------------------------------------------
    function chartTrajectory() {
        var pts = model.readings.map(function (r, i) {
            return {x: r.p2x, y: r.p2y, fill: model.acceptedMask[i] ? C.accepted : C.rejected, r: model.acceptedMask[i] ? 3 : 1.8, opacity: model.acceptedMask[i] ? 1 : 0.6};
        });
        var line = {pts: model.readings.map(function (r) { return [r.p2x, r.p2y]; }), stroke: '#bbbbbb', width: 0.8};
        var markers = model.magZero[0] !== undefined ? [{x: model.magZero[0], y: model.magZero[1], fill: '#000000'}] : [];
        return {title: T('calibChartTrajectory', 'Magnetic trajectory (360°)'), xlabel: 'X (ADC)', ylabel: 'Y (ADC)', equal: true, points: pts, lines: model.readings.length > 1 ? [line] : [], markers: markers};
    }

    function chartDa() {
        var idx = model.readings.map(function (r, i) { return i; });
        var pts = model.readings.map(function (r, i) {
            return {x: i, y: r.da, fill: model.acceptedMask[i] ? C.accepted : C.rejected, r: model.acceptedMask[i] ? 2.6 : 1.6, opacity: model.acceptedMask[i] ? 1 : 0.7};
        });
        return {title: T('calibChartDa', 'Angle gate: da per reading'), xlabel: T('calibReadingN', 'Reading #'), ylabel: 'da (°)',
                points: pts, lines: [{pts: idx.map(function (i) { return [i, model.readings[i].da]; }), stroke: '#cccccc', width: 0.7}],
                hlines: [{y: TH.angle_min, stroke: C.accepted, label: T('calibThMin', 'min') + ' 9°'}, {y: TH.glitch_max, stroke: C.rejected, label: T('calibThGlitch', 'glitch') + ' 90°'}]};
    }

    function chartCumulative() {
        var ai = model.accepted.map(function (a, i) { return i; });
        return {title: T('calibChartCumulative', 'Cumulative rotation (abs vs net)'), xlabel: T('calibAcceptedSample', 'Accepted sample'), ylabel: '°',
                lines: [
                    {pts: ai.map(function (i) { return [i, model.accepted[i].sa]; }), stroke: C.data, width: 1.6},
                    {pts: ai.map(function (i) { return [i, model.accepted[i].ssa]; }), stroke: C.small, width: 1.6}
                ],
                hlines: [{y: TH.success, stroke: C.accepted, label: T('calibThSuccess', 'success') + ' 340°'}, {y: TH.gate_close, stroke: C.rejected, label: T('calibThGate', 'gate') + ' 380°'}]};
    }

    function chartDistance() {
        var pts = model.readings.map(function (r, i) {
            return {x: i, y: r.dist, fill: model.acceptedMask[i] ? C.accepted : C.rejected, r: model.acceptedMask[i] ? 2.6 : 1.6, opacity: model.acceptedMask[i] ? 1 : 0.7};
        });
        return {title: T('calibChartDistance', 'Distance gate'), xlabel: T('calibReadingN', 'Reading #'), ylabel: 'dist',
                points: pts, lines: [{pts: model.readings.map(function (r, i) { return [i, r.dist]; }), stroke: '#cccccc', width: 0.7}],
                hlines: [{y: TH.dist_min, stroke: C.rejected, label: T('calibThMin', 'min') + ' 10'}]};
    }

    function chartCentered() {
        if (!model.backtest.length) return null;
        var pts = model.backtest.map(function (p) { return {x: p[0], y: p[1], fill: C.data, r: 2.6}; });
        var s = model.scalars;
        var ellipses = [];
        if (s.primary !== undefined && s.secondary !== undefined && s.phase !== undefined) {
            // rotation of the major axis; SVG rotate uses degrees clockwise-positive on screen,
            // and y is flipped, so negate the math phase for the visual rotation
            ellipses.push({cx: 0, cy: 0, rx: s.primary, ry: s.secondary, rot: -s.phase, stroke: C.ellipse, dash: '6,4'});
        }
        var circles = model.circleRadius !== null ? [{cx: 0, cy: 0, r: model.circleRadius, stroke: C.circle, width: 1.8}] : [];
        return {title: T('calibChartCentered', 'Centered samples + ellipse + circle'), xlabel: 'X', ylabel: 'Y', equal: true, points: pts, ellipses: ellipses, circles: circles};
    }

    function chartCorrected() {
        if (!model.backtest.length) return null;
        var pts = model.backtest.map(function (p) { return {x: p[2], y: p[3], fill: C.corrected, r: 2.6}; });
        var circles = model.circleRadius !== null ? [{cx: 0, cy: 0, r: model.circleRadius, stroke: C.circle, width: 1.8}] : [];
        return {title: T('calibChartCorrected', 'Corrected samples on the circle'), xlabel: 'X', ylabel: 'Y', equal: true, points: pts, circles: circles};
    }

    function chartRadial() {
        if (!model.backtest.length) return null;
        var n = model.backtest.length;
        var rb = [], ra = [], ai = [];
        for (var i = 0; i < n; i++) {
            rb.push(Math.hypot(model.backtest[i][0], model.backtest[i][1]));
            ra.push(Math.hypot(model.backtest[i][2], model.backtest[i][3]));
            ai.push(i);
        }
        var hl = model.circleRadius !== null ? [{y: model.circleRadius, stroke: C.circle, label: 'R'}] : [];
        return {title: T('calibChartRadial', 'Radial spread before/after'), xlabel: T('calibSample', 'Sample'), ylabel: 'r',
                lines: [{pts: ai.map(function (i) { return [i, rb[i]]; }), stroke: C.data, width: 1.6},
                        {pts: ai.map(function (i) { return [i, ra[i]]; }), stroke: C.corrected, width: 1.6}],
                hlines: hl};
    }

    function chartSoftIron() {
        if (!model.softIron) return null;
        var M = model.softIron;
        var A = [[M[0][0], M[1][0]], [M[0][1], M[1][1]]];
        var unit = [], img = [];
        for (var i = 0; i <= 64; i++) {
            var t = i / 64 * 2 * Math.PI, ux = Math.cos(t), uy = Math.sin(t);
            unit.push([ux, uy]);
            img.push([A[0][0] * ux + A[0][1] * uy, A[1][0] * ux + A[1][1] * uy]);
        }
        return {title: T('calibChartSoftIron', 'softIron matrix action'), xlabel: 'X', ylabel: 'Y', equal: true,
                lines: [{pts: unit, stroke: '#999999', dash: '5,4', width: 1.2}, {pts: img, stroke: C.ellipse, width: 1.8}],
                arrows: [{x1: 0, y1: 0, x2: A[0][0], y2: A[1][0], stroke: C.data}, {x1: 0, y1: 0, x2: A[0][1], y2: A[1][1], stroke: C.small}]};
    }

    // ------------------------------------------------------------------
    // DOM rendering (browser)
    // ------------------------------------------------------------------
    function $(id) { return document.getElementById(id); }

    function renderCharts() {
        var jobs = [
            ['calib-chart-trajectory', chartTrajectory],
            ['calib-chart-da', chartDa],
            ['calib-chart-cumulative', chartCumulative],
            ['calib-chart-distance', chartDistance],
            ['calib-chart-centered', chartCentered],
            ['calib-chart-corrected', chartCorrected],
            ['calib-chart-radial', chartRadial],
            ['calib-chart-softiron', chartSoftIron]
        ];
        jobs.forEach(function (j) {
            var container = $(j[0]);
            if (!container) return;
            var cfg = j[1]();
            if (!cfg || !hasData()) {
                // empty state: drop the card frame so the placeholder's
                // dashed border is the only one visible
                container.className = 'calib-chart calib-empty';
                container.innerHTML = '<div class="calib-placeholder">' + T('calibNoData', 'No calibration data yet') + '</div>';
                return;
            }
            container.className = 'calib-chart';
            drawChart(container, cfg);
        });
        renderSummary();
    }

    function row(t, v) { return '<tr><td>' + t + '</td><td>' + v + '</td></tr>'; }

    function renderSummary() {
        var box = $('calib-summary');
        if (!box) return;
        if (!hasData()) { box.innerHTML = '<div class="calib-placeholder">' + T('calibNoData', 'No calibration data yet') + '</div>'; return; }
        var s = model.scalars, v = verify();
        var f1 = function (x, d) { return (x === undefined || x === null || isNaN(x)) ? '—' : Number(x).toFixed(d === undefined ? 3 : d); };
        var html = '<table class="calib-table">';
        html += row(T('calibReadings', 'Readings'), model.readings.length);
        html += row(T('calibAccepted', 'Accepted samples'), model.accepted.length);
        if (model.accepted.length) {
            var last = model.accepted[model.accepted.length - 1];
            html += row(T('calibAbsRotation', 'Absolute rotation'), f1(last.sa, 1) + '°');
            html += row(T('calibNetRotation', 'Net rotation'), f1(last.ssa, 1) + '°');
        }
        if (model.magZero[0] !== undefined) html += row('magZero', 'X=' + model.magZero[0] + ' Y=' + model.magZero[1] + ' Z=' + (model.magZero[2] !== undefined ? model.magZero[2] : '—'));
        if (s.EVSCALE !== undefined) html += row('EVSCALE', f1(s.EVSCALE));
        if (model.rawStd !== null) html += row('Raw / Corrected STD', model.rawStd + ' / ' + model.corrStd);
        if (v.guardKeeps !== undefined) html += row(T('calibGuard', 'Guard'), v.guardKeeps ? T('calibGuardKeeps', 'keeps') : T('calibGuardResets', 'resets'));
        if (model.panInverted !== null) html += row('pan_inverted', model.panInverted);
        html += '</table>';
        if (v.eigErr !== undefined || v.softIronErr !== undefined || v.backtestErr !== undefined) {
            html += '<table class="calib-table"><tr><th colspan="2">' + T('calibReportVerification', 'Numerical verification') + '</th></tr>';
            if (v.eigErr !== undefined) html += row('eigenvalues', v.eigErr.toExponential(1));
            if (v.softIronErr !== undefined) html += row('softIron', v.softIronErr.toExponential(1));
            if (v.backtestErr !== undefined) html += row('points', v.backtestErr.toExponential(1));
            html += '</table>';
        }
        box.innerHTML = html;
    }

    // ------------------------------------------------------------------
    // SVG -> PNG (for the report)
    // ------------------------------------------------------------------
    function svgToPng(svg, scale, cb) {
        if (!svg || typeof cb !== 'function') return;
        try {
            var xml = new XMLSerializer().serializeToString(svg);
            var img = new Image();
            img.onload = function () {
                try {
                    var canvas = document.createElement('canvas');
                    canvas.width = svg.getAttribute('width') * scale;
                    canvas.height = svg.getAttribute('height') * scale;
                    var ctx = canvas.getContext('2d');
                    ctx.fillStyle = C.bg;
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    cb(canvas.toDataURL('image/png'));
                } catch (e) { cb(null); }
            };
            img.onerror = function () { cb(null); };
            img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
        } catch (e) { cb(null); }
    }

    // ------------------------------------------------------------------
    // window management
    // ------------------------------------------------------------------
    var prevFocus = null;

    function open() {
        var win = $('calib-window'), back = $('calib-window-backdrop');
        if (!win) return;
        renderCharts();
        back.style.display = 'block';
        win.style.display = 'block';
        if (!win.dataset.positioned) {
            win.style.left = Math.max(10, (window.innerWidth - win.offsetWidth) / 2) + 'px';
            win.style.top = Math.max(10, (window.innerHeight - win.offsetHeight) / 2) + 'px';
            win.dataset.positioned = '1';
        }
        var active = document.activeElement;
        if (active && active !== document.body && !win.contains(active)) prevFocus = active;
        win.focus();
    }

    function close() {
        var win = $('calib-window'), back = $('calib-window-backdrop');
        if (win) win.style.display = 'none';
        if (back) back.style.display = 'none';
        if (prevFocus && document.contains(prevFocus)) prevFocus.focus();
        prevFocus = null;
    }

    function isOpen() {
        var win = $('calib-window');
        return win && win.style.display === 'block';
    }

    function exportReport() {
        // rasterise the charts that exist, then build the markdown
        var want = {
            trajectory: 'calib-chart-trajectory', da: 'calib-chart-da', cumulative: 'calib-chart-cumulative',
            centered: 'calib-chart-centered', corrected: 'calib-chart-corrected', radial: 'calib-chart-radial'
        };
        var figures = {};
        var keys = Object.keys(want);
        var pending = 0;
        var meta = {date: new Date().toLocaleString(), board: (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG.targetName : '', firmware: (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG.firmwareVersion : ''};

        function finish() {
            var md = buildReport(figures, meta);
            var filename = (typeof generateFilename === 'function') ? generateFilename('calibration_report', 'md') : 'calibration_report.md';
            fileDialogSave({
                suggestedName: filename,
                accepts: [{extensions: ['md']}],
                content: md,
                onSaved: function (path) { if (typeof GUI !== 'undefined') GUI.log(i18n.getMessage('calibReportExported', [path])); },
                onError: function (msg) { if (typeof GUI !== 'undefined') GUI.log(i18n.getMessage('calibReportExportFailed', [msg])); }
            });
        }

        keys.forEach(function (key) {
            var svg = $(want[key]) ? $(want[key]).querySelector('svg') : null;
            if (!svg) return;
            pending++;
            svgToPng(svg, 2, function (uri) {
                if (uri) figures[key] = uri;
                pending--;
                if (pending === 0) finish();
            });
        });
        if (pending === 0) finish();
    }

    function init() {
        onRender = function () { if (isOpen()) renderCharts(); };

        // the "show charts" trigger lives in the Configuration tab, which is
        // loaded dynamically after this script runs -> delegate the click
        document.addEventListener('click', function (e) {
            var t = e.target && e.target.closest ? e.target.closest('#showcalibwindow') : null;
            if (t) { e.preventDefault(); open(); }
        });

        var closeBtn = $('calib-window-close');
        if (closeBtn) closeBtn.addEventListener('click', function (e) { e.preventDefault(); close(); });
        var resetBtn = $('calib-window-reset');
        if (resetBtn) resetBtn.addEventListener('click', function (e) { e.preventDefault(); reset(); renderCharts(); });
        var exportBtn = $('calib-window-export');
        if (exportBtn) exportBtn.addEventListener('click', function (e) { e.preventDefault(); exportReport(); });

        // load a saved log file (exported from the log window or a raw
        // firmware capture) and visualise it in the same charts
        var loadBtn = $('calib-window-load');
        if (loadBtn) loadBtn.addEventListener('click', function (e) {
            e.preventDefault();
            fileDialogOpenText({
                accepts: [{extensions: ['txt', 'log', 'md']}],
                onOpened: function (content) {
                    reset();
                    var fed = feedText(content);
                    renderCharts();
                    if (fed > 0)
                        notice('calibLogLoaded', 'Calibration log loaded: ' + fed + ' lines', [fed]);
                    else
                        notice('calibLogNoData', 'No calibration data in that file');
                },
                onError: function (message) {
                    notice('calibLogLoadFailed', 'Failed to load calibration log: ' + message, [message]);
                }
            });
        });

        document.addEventListener('keyup', function (e) { if (e.keyCode == 27 && isOpen()) close(); });

        // drag the floating window by its title bar (buttons excluded),
        // same pattern as the log window in main.js but in plain DOM
        var win = $('calib-window'), titlebar = $('calib-window-titlebar');
        if (win && titlebar) {
            var dragging = false, offsetX = 0, offsetY = 0;
            titlebar.addEventListener('mousedown', function (e) {
                if (e.target.closest && e.target.closest('a'))
                    return;
                dragging = true;
                offsetX = e.pageX - win.offsetLeft;
                offsetY = e.pageY - win.offsetTop;
                e.preventDefault();
            });
            document.addEventListener('mousemove', function (e) {
                if (!dragging)
                    return;
                win.style.left = (e.pageX - offsetX) + 'px';
                win.style.top = (e.pageY - offsetY) + 'px';
            });
            document.addEventListener('mouseup', function () { dragging = false; });
        }
    }

    // public API
    return {
        feedLine: feedLine,
        feedText: feedText,
        reset: reset,
        verify: verify,
        buildReport: buildReport,
        renderCharts: renderCharts,
        open: open,
        close: close,
        isOpen: isOpen,
        exportReport: exportReport,
        init: init,
        model: function () { return model; },
        hasData: hasData
    };
})();

// boot the UI wiring once the DOM is ready (script is loaded in <head>)
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { CalibCharts.init(); });
    } else {
        CalibCharts.init();
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = CalibCharts;   // for Node unit tests
}