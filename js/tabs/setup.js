'use strict';

// Setup tab (default when connected): the minimum to get tracking — magnetometer
// calibration/alignment, pan servo calibration and the tilt servo section (plus
// board/sensor alignment). Reuses the shared core in
// TABS.configuration (data load/cache, save button, calibration helpers).
TABS.setup = {
    initialize: function (callback) {
        TABS.configuration.tabInit('setup', 'setup.html', TABS.setup.wiring, null, callback);
    },

    wiring: function () {
        // pan servo slider/output pair (live servo move)
        $('#pan-slider').on('input', function () {
            $('#pan-output').val($('#pan-slider').val());
            TABS.configuration.moveServo('heading', $('#pan-output').val());
        });
        $('#pan-output').on('input', function () {
            if ($('#pan-output').val() !== $('#pan-slider').val()) {
                $('#pan-slider').val($('#pan-output').val());
                TABS.configuration.moveServo('heading', $('#pan-output').val());
            }
        });

        // tilt servo slider/output pair (live servo move)
        $('#tilt-slider').on('input', function () {
            $('#tilt-output').val($('#tilt-slider').val());
            TABS.configuration.moveServo('tilt', $('#tilt-output').val());
        });
        $('#tilt-output').on('input', function () {
            if ($('#tilt-output').val() !== $('#tilt-slider').val()) {
                $('#tilt-slider').val($('#tilt-output').val());
                TABS.configuration.moveServo('tilt', $('#tilt-output').val());
            }
        });
        // moving the pulse limits re-centres the servo at the current output
        $('#tilt0-spinner').on('input', function () {
            TABS.configuration.moveServo('tilt', $('#tilt-output').val());
        });
        $('#tilt90-spinner').on('input', function () {
            TABS.configuration.moveServo('tilt', $('#tilt-output').val());
        });

        // calibration buttons (the mag charts window is opened globally by
        // calibrationCharts.js via the #showcalibwindow element)
        $("#calibrate_mag").click(function () {
            GUI.calibrate_lock = true;
            TABS.configuration.calibrateMag();
        });
        $("#calibrate_pan").click(function () {
            GUI.calibrate_lock = true;
            TABS.configuration.calibratePan();
        });

        // --- debug mode: show the firmware calibration debug output in the log ---
        // the toggle lives in the Mag section (it is specific to mag
        // calibration); the flag is GUI state stored in chrome.storage
        chrome.storage.local.get('debugMode', function (result) {
            GUI.debugModeEnabled = (result.debugMode === true);
            $('#debugModeToggle').prop('checked', GUI.debugModeEnabled);
            if (GUI.switcheries['debugModeToggle'])
                // resync the widget to the stored state — setPosition() with
                // a truthy argument would toggle it back off
                GUI.switcheries['debugModeToggle'].setPosition(false);
        });

        $('#debugModeToggle').change(function () {
            GUI.debugModeEnabled = $(this).prop('checked');
            chrome.storage.local.set({'debugMode': GUI.debugModeEnabled});
            GUI.log(i18n.getMessage(GUI.debugModeEnabled ? 'debugModeEnabled' : 'debugModeDisabled'));
        });
    },

    cleanup: TABS.configuration.tabCleanup
};
