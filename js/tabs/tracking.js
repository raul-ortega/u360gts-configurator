'use strict';

// Tracking tab: tracking distances/filters, PID gains, NOPID, easing and EPS.
// All fields are generic (TABS.configuration.loadData binds spinners/selects/
// checkboxes/feature toggles); only the NOPID min-delta clamp is tab-specific.
TABS.tracking = {
    initialize: function (callback) {
        TABS.configuration.tabInit('tracking', 'tracking.html', TABS.tracking.wiring, null, callback);
    },

    wiring: function () {
        // nopid_min_delta is an angle in degrees: clamp to 0..180
        $('#nopid_min_delta-spinner').on('change', function () {
            var value = $('#nopid_min_delta-spinner').val();
            if ($.isNumeric(value)) {
                if (value < 0) value = 0;
                if (value > 180) value = 180;
            } else {
                value = 0;
            }
            $('#nopid_min_delta-spinner').val(value);
        });
    },

    cleanup: TABS.configuration.tabCleanup
};
