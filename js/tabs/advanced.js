'use strict';

// Advanced tab: display, VBAT/RSSI monitoring, board alignment and the debug
// section (firmware debug output toggle, stored in chrome.storage like the
// rest of the GUI state).
TABS.advanced = {
    initialize: function (callback) {
        TABS.configuration.tabInit('advanced', 'advanced.html', TABS.advanced.wiring, null, callback);
    },

    wiring: function () {
        // --- debug mode: show the firmware calibration debug output in the log ---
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
