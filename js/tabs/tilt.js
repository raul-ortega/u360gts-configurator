'use strict';

// Tilt tab: tilt servo slider/outputs and pulse limits, plus the tilt
// compensation feature (feature flag + min angle + compensation limit).
TABS.tilt = {
    initialize: function (callback) {
        TABS.configuration.tabInit('tilt', 'tilt.html', TABS.tilt.wiring, null, callback);
    },

    wiring: function () {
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
    },

    cleanup: TABS.configuration.tabCleanup
};
