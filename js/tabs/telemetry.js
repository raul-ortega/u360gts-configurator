'use strict';

// Telemetry tab: protocol/baud/provider selection, softserial and the
// telemetry relaying port table. The "serial N ..." dump lines are parsed by
// TABS.configuration.loadData, gated on this tab being active (the port table
// only lives here).
TABS.telemetry = {
    initialize: function (callback) {
        TABS.configuration.tabInit('telemetry', 'telemetry.html', null, null, callback);
    },

    cleanup: TABS.configuration.tabCleanup
};
