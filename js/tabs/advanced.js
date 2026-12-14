'use strict';

// Advanced tab: display, VBAT/RSSI monitoring, tilt compensation, easing and
// the firmware debug section. Everything is generic (TABS.configuration.loadData
// binds the spinners/checkboxes/feature toggles); no tab-specific wiring.
TABS.advanced = {
    initialize: function (callback) {
        TABS.configuration.tabInit('advanced', 'advanced.html', null, null, callback);
    },

    cleanup: TABS.configuration.tabCleanup
};
