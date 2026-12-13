'use strict';

openNewWindowsInExternalBrowser();

//Asynchronous configuration to be done.
//When finish the startProcess() function must be called 
$(document).ready(function () {
    i18n.init(function () {
        startProcess();
        initializeSerialBackend();
    });
});

var debugEnabled = false;
//Process to execute to real start the app
function startProcess() {

/*
var dgram = require('dgram');
var s = dgram.createSocket('udp4');
s.send(Buffer.from('RRR'), 9876, '192.168.1.1');
*/


    // translate to user-selected language
    i18n.localizePage();

    // alternative - window.navigator.appVersion.match(/Chrome\/([0-9.]*)/)[1];
    GUI.log(i18n.getMessage('infoVersions', {operatingSystem: GUI.operating_system,
        chromeVersion: window.navigator.appVersion.replace(/.*Chrome\/([0-9.]*).*/, "$1"),
        configuratorVersion: getManifestVersion()}));

    $('#logo .version').text(getManifestVersion());
    updateStatusBarVersion();
    updateTopBarVersion();

    // notification messages for various operating systems
    switch (GUI.operating_system) {
        case 'Windows':
            break;
        case 'MacOS':
            // var main_chromium_version = window.navigator.appVersion.replace(/.*Chrome\/([0-9.]*).*/,"$1").split('.')[0];
            break;
        case 'ChromeOS':
            break;
        case 'Linux':
            break;
        case 'UNIX':
            break;
    }


    if (GUI.operating_system !== 'ChromeOS') {
        checkForConfiguratorUpdates();
    }

    chrome.storage.local.get('logopen', function (result) {
        if (result.logopen) {
            $("#showlog").trigger('click');
        }
    });

    // preload the persisted debug mode so the firmware debug capture works
    // even before the Configuration tab (where the toggle lives) is opened
    chrome.storage.local.get('debugMode', function (result) {
        GUI.debugModeEnabled = (result.debugMode === true);
    });

    // --- floating log window (modal; opened from the log switch bar) ---
    // element that had the focus before the window was opened, so it can be
    // handed back to the configurator when the window closes
    var logWindowPreviousFocus = null;

    function openLogWindow() {
        // sync a fresh copy of the docked log into the window
        $('#log-window div.wrapper').html($('#log div.wrapper').html());
        $('#log-window-backdrop').show();
        $('#log-window').show();
        // center it the first time it is opened
        if (!$('#log-window').data('positioned')) {
            $('#log-window').css({
                left: Math.max(10, (window.innerWidth - $('#log-window').outerWidth()) / 2),
                top: Math.max(10, (window.innerHeight - $('#log-window').outerHeight()) / 2)
            });
            $('#log-window').data('positioned', true);
        }
        var wrapper = $('#log-window div.wrapper');
        wrapper.prop('scrollTop', wrapper.prop('scrollHeight'));
        // modal behaviour: remember where the focus was and move it into the
        // window (the backdrop blocks the mouse, this takes the keyboard)
        var active = document.activeElement;
        if (active && active !== document.body &&
                !$.contains(document.getElementById('log-window'), active))
            logWindowPreviousFocus = active;
        document.getElementById('log-window').focus();
    }

    function closeLogWindow() {
        $('#log-window').hide();
        $('#log-window-backdrop').hide();
        // give the focus back to the configurator
        if (logWindowPreviousFocus && document.contains(logWindowPreviousFocus))
            logWindowPreviousFocus.focus();
        else
            document.body.focus();
        logWindowPreviousFocus = null;
    }

    $('#showlogwindow').click(function () {
        openLogWindow();
        return false;
    });

    $('#log-window-close').click(function () {
        closeLogWindow();
        return false;
    });

    $(document).on('keyup', function (e) {
        if (e.keyCode == 27 && $('#log-window').is(':visible'))
            closeLogWindow();
    });

    // keep the Tab navigation inside the modal window while it is open
    $(document).on('keydown', '#log-window', function (e) {
        if (e.keyCode != 9)
            return;
        var focusables = $('#log-window').find('a[href], [tabindex="0"]').get();
        if (!focusables.length)
            return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        var active = document.activeElement;
        if (e.shiftKey && active === first) {
            last.focus();
            e.preventDefault();
        } else if (!e.shiftKey && active === last) {
            first.focus();
            e.preventDefault();
        }
    });

    $('#log-window-export').click(function () {
        // export the docked (canonical) log as plain text, one entry per line
        var lines = [];
        $('#log div.wrapper p').each(function () {
            lines.push($(this).text());
        });

        var filename = generateFilename('log', 'txt');

        // ask where to save: native dialog where available (zenity on Linux,
        // chooseEntry on the other platforms), ~/Downloads as the last resort
        fileDialogSave({
            suggestedName: filename,
            accepts: [{
                extensions: ['txt'],
            }],
            content: lines.join('\n') + '\n',
            onSaved: function (path) {
                GUI.log(i18n.getMessage('logWindowExported', [path]));
            },
            onError: function (message) {
                GUI.log(i18n.getMessage('logWindowExportFailed', [message]));
            }
        });

        return false;
    });

    // drag the floating window by its title bar (buttons excluded)
    (function () {
        var dragging = false;
        var offsetX = 0;
        var offsetY = 0;
        var win = $('#log-window');

        $('#log-window-titlebar').on('mousedown', function (e) {
            if ($(e.target).closest('a').length)
                return;
            dragging = true;
            offsetX = e.pageX - win.offset().left;
            offsetY = e.pageY - win.offset().top;
            e.preventDefault();
        });

        $(document).on('mousemove', function (e) {
            if (!dragging)
                return;
            win.offset({left: e.pageX - offsetX, top: e.pageY - offsetY});
        });

        $(document).on('mouseup', function () {
            dragging = false;
        });
    })();

    // log webgl capability
    // it would seem the webgl "enabling" through advanced settings will be ignored in the future
    // and webgl will be supported if gpu supports it by default (canary 40.0.2175.0), keep an eye on this one
    //var canvas = document.createElement('canvas');

    // log library versions in console to make version tracking easier
    console.log('Libraries: jQuery - ' + $.fn.jquery + ', d3 - ' + d3.version + ', three.js - ' + THREE.REVISION);

    // Tabs
    var ui_tabs = $('#tabs > ul');
    $('a', ui_tabs).click(function () {
        if ($(this).parent().hasClass('active') == false && !GUI.tab_switch_in_progress) { // only initialize when the tab isn't already active
            var self = this,
                    tabClass = $(self).parent().prop('class');

            var tabRequiresConnection = $(self).parent().hasClass('mode-connected');

            var tab = tabClass.substring(4);
            var tabName = $(self).text();

            if (tabRequiresConnection && !CONFIGURATOR.connectionValid) {
                GUI.log(i18n.getMessage('tabSwitchConnectionRequired'));
                return;
            }

            if (GUI.connect_lock) { // tab switching disabled while operation is in progress
                GUI.log(i18n.getMessage('tabSwitchWaitForOperation'));
                return;
            }

            if (GUI.allowedTabs.indexOf(tab) < 0) {
                GUI.log(i18n.getMessage('tabSwitchDeniedOnSim', [tabName]));
                return;
            }

            GUI.tab_switch_in_progress = true;

            GUI.tab_switch_cleanup(function () {
                // disable previously active tab highlight
                $('li', ui_tabs).removeClass('active');

                // Highlight selected tab
                $(self).parent().addClass('active');

                // detach listeners and remove element data
                var content = $('#content');
                content.empty();

                // display loading screen
                $('#cache .data-loading').clone().appendTo(content);

                function content_ready() {
                    GUI.tab_switch_in_progress = false;
                }

                switch (tab) {
                    case 'landing':
                        TABS.landing.initialize(content_ready);
                        break;
                    case 'sim':
                        TABS.sim.initialize(content_ready);
                        break;
                    case 'firmware_flasher':
                        TABS.firmware_flasher.initialize(content_ready);
                        break;
                    case 'help':
                        TABS.help.initialize(content_ready);
                        break;
                    case 'setup':
                        TABS.setup.initialize(content_ready);
                        break;
                    case 'tracking':
                        TABS.tracking.initialize(content_ready);
                        break;
                    case 'gps_home':
                        TABS.gps_home.initialize(content_ready);
                        break;
                    case 'telemetry':
                        TABS.telemetry.initialize(content_ready);
                        break;
                    case 'tilt':
                        TABS.tilt.initialize(content_ready);
                        break;
                    case 'advanced':
                        TABS.advanced.initialize(content_ready);
                        break;
                    case 'cli':
                        TABS.cli.initialize(content_ready);
                        break;

                    default:
                        console.log('Tab not found:' + tab);
                }
            });
        }
    });

    $('#tabs ul.mode-disconnected li a:first').click();

    // options
    $('a#options').click(function () {
        var el = $(this);

        if (!el.hasClass('active')) {
            el.addClass('active');
            el.after('<div id="options-window"></div>');

            $('div#options-window').load('./tabs/options.html', function () {


                // translate to user-selected language
                i18n.localizePage();

                // if notifications are enabled, or wasn't set, check the notifications checkbox
                chrome.storage.local.get('update_notify', function (result) {
                    if (typeof result.update_notify === 'undefined' || result.update_notify) {
                        $('div.notifications input').prop('checked', true);
                    }
                });

                $('div.notifications input').change(function () {
                    var checked = $(this).is(':checked');


                    chrome.storage.local.set({'update_notify': check});
                });

                // if tracking is enabled, check the statistics checkbox
//                if (googleAnalyticsConfig.isTrackingPermitted()) {
//                    $('div.statistics input').prop('checked', true);
//                }

                $('div.statistics input').change(function () {
                    var checked = $(this).is(':checked');
                    //googleAnalytics.sendEvent('Settings', 'GoogleAnalytics', checked);
                    //googleAnalyticsConfig.setTrackingPermitted(check);
                });

                if (GUI.operating_system !== 'ChromeOS') {
                    chrome.storage.local.get('checkForConfiguratorUnstableVersions', function (result) {
                        if (result.checkForConfiguratorUnstableVersions) {
                            $('div.checkForConfiguratorUnstableVersions input').prop('checked', true);
                        }

                        $('div.checkForConfiguratorUnstableVersions input').change(function () {
                            var checked = $(this).is(':checked');

                            chrome.storage.local.set({'checkForConfiguratorUnstableVersions': checked});

                            checkForConfiguratorUpdates();
                        });
                    });
                } else {
                    $('div.checkForConfiguratorUnstableVersions').hide();
                }

                chrome.storage.local.get('userLanguageSelect', function (result) {

                    var userLanguage_e = $('div.userLanguage select');
                    var languagesAvailables = i18n.getLanguagesAvailables();
                    userLanguage_e.append('<option value="DEFAULT">' + i18n.getMessage('language_default') + '</option>');
                    userLanguage_e.append('<option disabled>------</option>');
                    languagesAvailables.forEach(function (element) {
                        var languageName = i18n.getMessage('language_' + element);
                        userLanguage_e.append('<option value="' + element + '">' + languageName + '</option>');
                    });

                    if (result.userLanguageSelect) {
                        userLanguage_e.val(result.userLanguageSelect);
                    }

                    userLanguage_e.change(function () {
                        var languageSelected = $(this).val();

                        // Select the new language, a restart is required
                        chrome.storage.local.set({'userLanguageSelect': languageSelected});
                    });
                });

                function close_and_cleanup(e) {
                    if (e.type == 'click' && !$.contains($('div#options-window')[0], e.target) || e.type == 'keyup' && e.keyCode == 27) {
                        $(document).unbind('click keyup', close_and_cleanup);

                        $('div#options-window').slideUp(250, function () {
                            el.removeClass('active');
                            $(this).empty().remove();
                        });
                    }
                }

                $(document).bind('click keyup', close_and_cleanup);

                $(this).slideDown(250);
            });
        }
    });

    // listen to all input change events and adjust the value within limits if necessary
    $("#content").on('focus', 'input[type="number"]', function () {
        var element = $(this),
                val = element.val();

        if (!isNaN(val)) {
            element.data('previousValue', parseFloat(val));
        }
    });

    $("#content").on('keydown', 'input[type="number"]', function (e) {
        // whitelist all that we need for numeric control
        var whitelist = [
            96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, // numpad and standard number keypad
            109, 189, // minus on numpad and in standard keyboard
            8, 46, 9, // backspace, delete, tab
            190, 110, // decimal point
            37, 38, 39, 40, 13 // arrows and enter
        ];

        if (whitelist.indexOf(e.keyCode) == -1) {
            e.preventDefault();
        }
    });

    $("#content").on('change', 'input[type="number"]', function () {
        var element = $(this),
                min = parseFloat(element.prop('min')),
                max = parseFloat(element.prop('max')),
                step = parseFloat(element.prop('step')),
                val = parseFloat(element.val()),
                decimal_places;

        // only adjust minimal end if bound is set
        if (element.prop('min')) {
            if (val < min) {
                element.val(min);
                val = min;
            }
        }

        // only adjust maximal end if bound is set
        if (element.prop('max')) {
            if (val > max) {
                element.val(max);
                val = max;
            }
        }

        // if entered value is illegal use previous value instead
        if (isNaN(val)) {
            element.val(element.data('previousValue'));
            val = element.data('previousValue');
        }

        // if step is not set or step is int and value is float use previous value instead
        if (isNaN(step) || step % 1 === 0) {
            if (val % 1 !== 0) {
                element.val(element.data('previousValue'));
                val = element.data('previousValue');
            }
        }

        // if step is set and is float and value is int, convert to float, keep decimal places in float according to step *experimental*
        if (!isNaN(step) && step % 1 !== 0) {
            decimal_places = String(step).split('.')[1].length;

            if (val % 1 === 0) {
                element.val(val.toFixed(decimal_places));
            } else if (String(val).split('.')[1].length != decimal_places) {
                element.val(val.toFixed(decimal_places));
            }
        }
    });

    $("#showlog").on('click', function () {
        var state = $(this).data('state');
        if (state) {
            $("#log").animate({height: 27}, 200, function () {
                var command_log = $('div#log');
                command_log.scrollTop($('div.wrapper', command_log).height());
            });
            $("#log").removeClass('active');
            $("#content").removeClass('logopen');
            $(".tab_container").removeClass('logopen');
            $("#scrollicon").removeClass('active');
            chrome.storage.local.set({'logopen': false});

            state = false;
        } else {
            $("#log").animate({height: 111}, 200);
            $("#log").addClass('active');
            $("#content").addClass('logopen');
            $(".tab_container").addClass('logopen');
            $("#scrollicon").addClass('active');
            chrome.storage.local.set({'logopen': true});

            state = true;
        }
        $(this).text(state ? i18n.getMessage('logActionHide') : i18n.getMessage('logActionShow'));
        $(this).data('state', state);
    });

    $("#simModeSwitch").on('click', function () {
        GUI.simModeEnabled = $(this).is(':checked');
        console.log("Sim Mode: " + GUI.simModeEnabled);
    });
    
}

function checkForConfiguratorUpdates() {
    var releaseChecker = new ReleaseChecker('configurator', 'https://api.github.com/repos/raul-ortega/u360gts-configurator/releases');

    releaseChecker.loadReleaseData(notifyOutdatedVersion);
}

function notifyOutdatedVersion(releaseData) {
    chrome.storage.local.get('checkForConfiguratorUnstableVersions', function (result) {
        var showUnstableReleases = false;
        if (result.checkForConfiguratorUnstableVersions) {
            showUnstableReleases = true;
        }
        var versions = releaseData.filter(function (version) {
            var semVerVersion = semver.parse(version.tag_name);
            if (semVerVersion && (showUnstableReleases || semVerVersion.prerelease.length === 0)) {
                return version;
            }
        }).sort(function (v1, v2) {
            try {
                return semver.compare(v2.tag_name, v1.tag_name);
            } catch (e) {
                return false;
            }
        });

        if (versions.length > 0 && semver.lt(getManifestVersion(), versions[0].tag_name)) {
            GUI.log(i18n.getMessage('configuratorUpdateNotice', [versions[0].tag_name, versions[0].html_url]));

            var dialog = $('.dialogConfiguratorUpdate')[0];

            $('.dialogConfiguratorUpdate-content').html(i18n.getMessage('configuratorUpdateNotice', [versions[0].tag_name, versions[0].html_url]));

            $('.dialogConfiguratorUpdate-closebtn').click(function () {
                dialog.close();
            });

            $('.dialogConfiguratorUpdate-websitebtn').click(function () {
                dialog.close();

                if (!openUrlInBrowser(versions[0].html_url))
                    window.open(versions[0].html_url, '_blank');
            });

            dialog.showModal();
        }
    });
}

//function update_packet_error(caller) {
//    $('span.packet-error').html(caller.packet_error);
//}

function microtime() {
    var now = new Date().getTime() / 1000;

    return now;
}

function millitime() {
    var now = new Date().getTime();

    return now;
}

var DEGREE_TO_RADIAN_RATIO = Math.PI / 180;

function degToRad(degrees) {
    return degrees * DEGREE_TO_RADIAN_RATIO;
}

function bytesToSize(bytes) {
    if (bytes < 1024) {
        bytes = bytes + ' Bytes';
    } else if (bytes < 1048576) {
        bytes = (bytes / 1024).toFixed(3) + ' KB';
    } else if (bytes < 1073741824) {
        bytes = (bytes / 1048576).toFixed(3) + ' MB';
    } else {
        bytes = (bytes / 1073741824).toFixed(3) + ' GB';
    }

    return bytes;
}

function zeroPad(value, width) {
    value = "" + value;

    while (value.length < width) {
        value = "0" + value;
    }

    return value;
}

function generateFilename(prefix, suffix) {
    var date = new Date();
    var filename = prefix;

    if (CONFIG) {
        if (CONFIG.targetName) {
            filename = CONFIG.targetName + '_' + filename;
        }
        if (CONFIG.firmwareVersion) {
            filename = CONFIG.firmwareVersion + '_' + filename;
        }
        if (CONFIG.firmwareName) {
            filename = CONFIG.firmwareName + '_' + filename;
        }
        /*if (CONFIG.name && CONFIG.name.trim() !== '') {
            filename = filename + '_' + CONFIG.name.trim().replace(' ', '_');
        }*/
    }

    filename = filename + '_' + date.getFullYear()
            + zeroPad(date.getMonth() + 1, 2)
            + zeroPad(date.getDate(), 2)
            + '_' + zeroPad(date.getHours(), 2)
            + zeroPad(date.getMinutes(), 2)
            + zeroPad(date.getSeconds(), 2);

    return filename + '.' + suffix;
}

function getFirmwareVersion(firmwareVersion, firmwareId, hardwareId) {
    var versionText = '';

    if (firmwareVersion) {
        versionText += i18n.getMessage('versionLabelFirmware') + ': ' + firmwareId + ' ' + firmwareVersion;

        if (hardwareId) {
            versionText += ' (' + i18n.getMessage('versionLabelTarget') + ': ' + hardwareId + ')';
        }
    }

    return versionText;
}

function getConfiguratorVersion() {
    return i18n.getMessage('versionLabelConfigurator') + ': ' + getManifestVersion();
}

function updateTopBarVersion(firmwareVersion, firmwareId, hardwareId) {
    var versionText = getConfiguratorVersion() + '<br />';

    versionText = versionText + getFirmwareVersion(firmwareVersion, firmwareId, hardwareId);

    $('#logo .logo_text').html(versionText);
}

function updateStatusBarVersion(firmwareVersion, firmwareId, hardwareId) {
    var versionText = '';

    versionText = versionText + getFirmwareVersion(firmwareVersion, firmwareId, hardwareId);

    if (versionText !== '') {
        versionText = versionText + ', ';
    }

    versionText = versionText + getConfiguratorVersion();

    $('#status-bar .version').text(versionText);
}

function getManifestVersion(manifest) {
    if (!manifest) {
        manifest = chrome.runtime.getManifest();
    }

    var version = manifest.version_name;
    if (!version) {
        version = manifest.version;
    }

    return version;
}

// Open a URL in the system's default browser. Returns false when no nw
// shell is available (legacy chrome app runtime), so the caller can fall
// back to whatever the runtime does by default.
function openUrlInBrowser(url) {
    try {
        require('nw.gui').Shell.openExternal(url);
        return true;
    } catch (ex) {
        return false;
    }
}

function openNewWindowsInExternalBrowser() {
    // Intercept clicks on external links first -- this works regardless of
    // the window context (see the comment in the catch below)
    $(document).on('click', 'a[href^="http"]', function (e) {
        if (openUrlInBrowser(this.href))
            e.preventDefault();
    });

    try {
        var gui = require('nw.gui');

        //Get the current window
        var win = gui.Window.get();

        //Listen to the new window event
        win.on('new-win-policy', function (frame, url, policy) {
            gui.Shell.openExternal(url);
            policy.ignore();
        });
    } catch (ex) {
        // In nw.js the visible window is created by eventPage.js via
        // chrome.app.window.create(), and gui.Window.get() throws "No
        // current window" there (verified on nw.js 0.80 / Chromium 117),
        // so this handler never gets registered -- that is why the
        // target="_blank" links used to open blank in-app windows. The
        // click interceptor above covers the links either way; the
        // registration is kept as a best effort for runtimes where the
        // window object is available.
        console.log("new-win-policy not available: " + ex.message);
    }
}

// Algunas utilidades
String.prototype.contains = function (param)
{
    return this.indexOf(param) != -1;
};

String.prototype.getParamValue = function (parser) {
    var value = this.substr(this.indexOf(parser) + parser.length)
    return value;
}
