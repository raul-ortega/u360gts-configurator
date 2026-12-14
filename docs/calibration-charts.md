# Compass calibration: charts and report

How to use the live calibration charts of the Configurator, what the exported
report contains, and how to read the results — with reference examples taken
from real calibration runs.

Applies to Configurator **4.4.0-RC6 or later**, with firmware **11.5.0-RC13 or
later** (the debug stream and the acceptance thresholds documented here match
the RC13 algorithm; captures from other versions can still be replayed with
*Load log* as long as they contain the same debug lines).

## 1. What the tool does

While a magnetometer (compass) calibration runs, the firmware prints a debug
stream: one magnetic vector reading every 100 ms while the pan servo sweeps
360°, plus the intermediate and final values of the calibration algorithm.
With **Debug mode** enabled, the Configurator forwards that stream to the
**Calibration Charts** window, which:

- redraws eight live charts as the calibration progresses;
- shows a live summary (readings, accepted samples, rotation, magZero,
  EVSCALE, Raw/Corrected STD, guard decision, pan_inverted);
- exports a single self-contained **Markdown report** with the charts embedded
  as PNG images.

The charts and the report are also a way to audit a calibration after the
fact: any saved capture (`.txt`, `.log`, or a previously exported `.md`
report) can be reloaded with *Load log* and re-analyzed at any time.

## 2. Step by step

1. **Connect** to the tracker with the Configurator (4.4.0-RC6 or later).
2. Open the **Configuration** tab → **Magnetometer** section.
3. Enable the **Debug mode** toggle. The setting is kept between sessions and
   the firmware calibration output is also shown in the main log window.
4. Press **Calibrate Mag**. With Debug mode on, the **Calibration Charts**
   window opens automatically and fills in live while the tracker performs its
   sweep. You only need to watch: the sweep is driven by the firmware.
   - The window can be opened at any moment with the **Calibration charts**
     button, closed with ✕ or *Esc*, moved by its title bar, cleared with
     **Reset**, or replayed from a saved capture with **Load log**.
5. When the run finishes, check the summary panel and the charts (section 3),
   then press **Export report** to save the Markdown report (section 5).

Tip: run the calibration away from metal objects, magnets and heavy
current-carrying wires. Speed changes during the sweep only cause rejected
samples; they do not corrupt an otherwise clean run.

## 3. The eight charts

| # | Chart | What it shows | Healthy look |
|---|-------|---------------|--------------|
| 1 | Magnetic trajectory (360°) | every 100 ms reading of the magnetic vector (X/Y in ADC counts); accepted samples in green, rejected in red; the black cross is the hard-iron centre (magZero) | one closed loop (a thin annulus); the band thickness is the noise |
| 2 | Angle gate: da per reading | rotation per 100 ms step; the acceptance window is 9°–90° per step (dashed lines) | most of the sweep inside the window; below = too slow, above = too fast or glitch |
| 3 | Cumulative rotation (abs vs net) | accumulated absolute and signed rotation over the accepted samples; lines at 340° (success) and 380° (gate close) | abs curve reaches ≥ 340°; net stays close to abs (no direction changes) |
| 4 | Distance gate | step distance per reading, minimum 10 | above the line during the accepted part of the sweep |
| 5 | Centered samples + ellipse + circle | hard-iron-removed samples (blue), the fitted ellipse (brown dashed) and the target circle R (purple) | the cloud follows the ellipse; ellipse and circle nearly coincide |
| 6 | Corrected samples on the circle | samples after applying the soft-iron correction (green) vs circle R | points on the circle, tightly |
| 7 | Radial spread before/after | distance of each sample to the centre, before (blue) and after (green), with the R line | green closer to R and less spread than blue |
| 8 | softIron matrix action | the unit circle (grey dashed) and its image under the correction matrix (brown), with the basis vectors | a moderate, well-shaped ellipse (the correction should not blow the circle up) |

The summary panel above the charts shows the live values; the ones that
decide "is this calibration good?" are discussed in section 6.

## 4. How the firmware produces the numbers

A short recap of the algorithm (all thresholds are firmware constants):

1. During the sweep, one reading every 100 ms: magnetic vector (X, Y) plus the
   step angle `da` and step distance since the previous reading.
2. **Acceptance gate**: a reading is accepted when `9° < da < 90°` (not too
   slow, not a glitch), step distance > 10, and the run has not yet reached
   its caps (`MAG_SAMPLES` = 32 samples, or ~380° accumulated). Accepted
   samples are what the algorithm fits.
3. **Hard iron**: magZero is the centre of the min/max envelope of the
   accepted vectors; it is subtracted from every reading ("centered samples").
4. **Soft iron**: the centered cloud is fitted with an ellipse (eigenvalues of
   the covariance); from it come `primary`/`secondary` (axis lengths), `phase`
   (orientation), `EVSCALE = sqrt(eX/eY)` (ellipticity) and the `softIron`
   correction matrix.
5. **Back-test**: the matrix is applied to the raw samples; `Raw STD` and
   `Corrected STD` are the radial scatters (in thousandths) of the before and
   after points around the fitted circle radius R.
6. **Guard**: if the corrected scatter is not smaller than the raw one
   (`sd2 >= sd1`), the firmware discards the soft-iron matrix (resets it to
   identity). Only the soft-iron matrix is discarded: the hard-iron centre
   (magZero) and the automatic pan direction remain applied.
7. **pan_inverted** is set automatically from the sweep direction
   (signed accumulated angle).

## 5. The exported report

**Export report** saves one Markdown file. The suggested name combines the
board target, the firmware version and a timestamp (for example
`NAZE_11.5.0_..._calibration_report_20261210_124637.md`). The file is fully
self-contained — the charts are embedded as base64 PNG — so it can be viewed
in any Markdown reader or attached to a GitHub issue as a single artifact. It
contains:

1. **Header**: date, board, firmware version.
2. **Summary** table: readings, accepted samples, absolute and net rotation,
   hard iron (magZero), EVSCALE, primary/secondary, phase, circle radius,
   Raw/Corrected STD, guard decision, pan_inverted.
3. **Six figures** (PNG): acquisition (trajectory), acceptance gate,
   cumulative rotation, centered samples + ellipse + circle, corrected
   samples, radial spread before/after.
4. **Numerical verification**: the Configurator re-derives the eigenvalues,
   the soft-iron matrix and the corrected points from the raw log and reports
   the maximum error against the firmware values (healthy runs are ~1e-6 or
   better), plus the radial SD before/after.
5. **Raw debug log**: every calibration line printed by the firmware (up to
   4000 lines), so the report can be reloaded later with *Load log*.

## 6. Is my calibration good?

**Quick check — the OLED numbers.** For general use you do not need the
charts: after a successful calibration the OLED shows `SD=raw,corrected`,
the radial scatter of the samples (in thousandths) before and after the
soft-iron correction, plus the radius/aspect/rotation and the correction
matrix. Rule of thumb (contributed by @AlexC176 in u360gts#166): on clean
sensor input a good run shows the second (corrected) number clearly below
the first — e.g. `SD=32,16` — meaning the correction turned the rotated
ellipse (distortion) into a near-circle, and the matrix is not all (1,0)
(there was distortion to fix). If the corrected number does not drop, the
firmware guard resets the matrix to the identity anyway (`corrected >= raw`):
the run did not help, redo it. The charts below are the deep dive for
diagnosing *why*.

Check in this order:

1. **Guard** — *keeps matrix* means the correction was applied and helped.
   *would reset to identity* means the firmware discarded the soft-iron
   matrix: treat the run as failed and redo it (see the bad example in
   section 7.3).
2. **Raw vs Corrected STD** — the correction must not make the fit much
   worse. Corrected ≈ Raw is fine when the raw loop was already almost
   circular (the correction then mostly re-centres and rescales the radius —
   see the good example, 28 → 28). Corrected ≫ Raw (e.g. 143 → 1342) means
   the data or the geometry is bad.
3. **Trajectory** — a single clean closed loop with a thin band. Jagged or
   doubled bands mean noise (interference, wiring, servo proximity); several
   concentric loops are harmless.
4. **Cumulative rotation** — absolute should reach at least ~340° (a full
   sweep) and net should stay close to absolute. A net much smaller than
   absolute (e.g. 135.7° vs 419.9°) means the tracker reversed direction
   during the sweep: a contaminated run even if enough samples were accepted.
5. **Accepted count** — losing many readings is normal. The gate only accepts
   steps between 9° and 90° per 100 ms, so a sweep that starts too slow and
   finishes too fast can reject most readings; 20 accepted out of 141 is
   perfectly fine (good example, section 7.1). Judge the accepted set, not
   the count; only a very small accepted set (below ~10 samples) makes the
   fit weak.
6. **EVSCALE / primary-secondary** — EVSCALE near 1 means a mildly elliptical
   cloud; very large values (3–7) mean a strongly distorted fit: suspect
   interference or a wrong board geometry during the run.
7. **Charts 5–7** — the centered cloud should follow the fitted ellipse, the
   corrected points should land on the circle, and the green (corrected)
   radial spread should stay at or below the blue (raw) one.
8. **pan_inverted** — set automatically from the sweep direction; do not
   fight it by hand after a calibration.

As a final functional sanity check, point the tracker north and verify the
reported heading (CLI `heading 0`, `heading 90`, ... or in flight). For
vertical or non-standard mounts, read [the board-alignment documentation](https://github.com/raul-ortega/u360gts/blob/development/docs/configuration-compass.md#board-alignment-vertical--non-standard-mounting) in the u360gts repository: a
wrong `align_board_pitch`/`align_board_roll` produces a calibration that
"passes" but points the wrong way.

## 7. Reference examples

Real runs, rendered with this tool.

### 7.1 Good — clean sweep, correction kept

NAZE, firmware 11.5.0-RC13, 2026-12-08 (the log attached to [issue #156](https://github.com/raul-ortega/u360gts/issues/156)):
141 readings, 20 accepted (the sweep started too slow and finished too fast,
so most readings fell outside the 9–90° window — normal), absolute 396.4° /
net 303.2°, EVSCALE 1.157, Raw STD 28 → Corrected STD 28, guard keeps the
matrix, pan_inverted 0 (auto).

![Acquisition: magnetic trajectory](images/calib-good-trajectory.png)

![Acceptance gate: da per reading](images/calib-good-angle-gate.png)

![Cumulative rotation, absolute vs net](images/calib-good-cumulative.png)

![Centered samples, fitted ellipse and target circle](images/calib-good-centered-ellipse.png)

![Corrected samples on the circle](images/calib-good-corrected.png)

![Radial spread before/after](images/calib-good-radial-spread.png)

How to read it: the trajectory is a single clean loop centred on magZero and
the accepted samples span the whole circle; the correction moves the mean
radius toward R (0.308 → 0.336) without increasing the scatter, so the guard
keeps the matrix. This is what a healthy run looks like — including the
"only 20 of 141 accepted" case.

### 7.2 Acceptable — noisier, but corrected

NAZE vertical-mount test, 2026-12-10: Raw STD 52 → Corrected STD 49, guard
keeps the matrix. The band in the trajectory is thicker (the magnetometer sits
close to the servo and the wiring there), but the correction still improves
the fit and the guard keeps it: a usable calibration. If the scatter keeps
growing between runs, move the mag wiring away from the servo and power leads
and recalibrate.

### 7.3 Bad — contaminated run, correction discarded

Run of 2026-12-08 (`Mag_cal_log.txt`, [issue #156](https://github.com/raul-ortega/u360gts/issues/156)): 41 readings, 32 accepted,
absolute 419.9° but net only 135.7° (the tracker reversed direction several
times), Raw STD 73 → Corrected STD 82, guard resets to identity.

![Acquisition: contaminated trajectory](images/calib-bad-trajectory.png)

![Centered samples: no clean ellipse](images/calib-bad-centered-ellipse.png)

![Radial spread: the correction makes it worse](images/calib-bad-radial-spread.png)

How to read it: the trajectory is not a single clean loop, the centered cloud
does not follow a clean ellipse, and the correction increases the spread — so
the firmware discards the matrix. A second bad pattern observed in the field:
141 readings with only 13 accepted, EVSCALE 7.079 and Raw 143 → Corrected
1342 (guard resets) — a strongly elliptical fit, typical of interference or a
wrong mount geometry during the sweep.

## 8. See also

- Firmware board-alignment documentation:
  [`docs/configuration-compass.md`](https://github.com/raul-ortega/u360gts/blob/development/docs/configuration-compass.md#board-alignment-vertical--non-standard-mounting)
  (u360gts repository) — parameters and procedure for vertical / non-standard
  mounts.
- [Issue #156](https://github.com/raul-ortega/u360gts/issues/156) (SH-1106
  display support and magnetometer calibration rework) and
  [issue #166](https://github.com/raul-ortega/u360gts/issues/166) (feedback
  on the calibration visualizations).