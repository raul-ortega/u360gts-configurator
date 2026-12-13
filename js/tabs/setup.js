'use strict';

// Setup tab (default when connected): the minimum to get tracking — magnetometer
// calibration/alignment and pan servo calibration. Reuses the shared core in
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
    },

    cleanup: TABS.configuration.tabCleanup
};
