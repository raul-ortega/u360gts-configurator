'use strict';

// GPS & Home tab: GPS source/baud/feature options plus the manual home
// coordinates. Everything is generic (TABS.configuration.loadData binds the
// spinners/checkboxes); no tab-specific wiring.
TABS.gps_home = {
    initialize: function (callback) {
        TABS.configuration.tabInit('gps_home', 'gps_home.html', null, null, callback);
    },

    cleanup: TABS.configuration.tabCleanup
};
