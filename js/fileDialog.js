'use strict';

/*
 * File selection helpers with a nw.js fallback.
 *
 * chrome.fileSystem.chooseEntry() never shows a dialog on nw.js: the
 * callback fires right away (a few ms) with a null entry and a bogus
 * "User cancelled" error, and the HTML <input type="file"> doesn't show
 * one either in this runtime (verified on nw 0.80 / Chromium 117, which
 * is what all the official builds use).
 *
 * These helpers try chooseEntry() first, so runtimes and platforms where
 * the native dialog works keep it. When the callback comes back with no
 * entry almost immediately -- the signature of a dialog that never
 * opened -- they fall back, in order:
 *
 *  1. zenity (Linux desktops): spawn the desktop's GTK file picker and
 *     read the chosen path from its stdout -- a real native dialog.
 *  2. Node fs (available in every nw.js renderer): saving writes to
 *     ~/Downloads, opening asks for the path in an in-app dialog.
 *
 * The chooseEntry() flow is kept as-is for the legacy chrome app runtime
 * (no Node integration there).
 */

// a real dialog can't be dismissed by the user in a few ms; a callback
// this fast means the dialog never opened
var FILE_DIALOG_BROKEN_MS = 300;

function fileDialogNodeFs() {
    try {
        return require('fs');
    } catch (ex) {
        return null; // legacy chrome app runtime, no Node integration
    }
}

function fileDialogDownloadsDir(nodeFs) {
    var dir = require('path').join(require('os').homedir(), 'Downloads');
    if (!nodeFs.existsSync(dir))
        nodeFs.mkdirSync(dir, {recursive: true});
    return dir;
}

/* ------------------------------------------------------------------ *
 * zenity: the desktop's own file picker (Linux only)
 *
 * nw.js has no dialog API of its own, and on some Linux setups its
 * Chromium dialog layer dies inside xdg-desktop-portal. zenity ships
 * with most desktop Linux installs and draws a real GTK file picker;
 * we spawn it and read the chosen path from its stdout. When zenity is
 * not installed (or fails to start) the callers fall through to the
 * Node fs fallbacks.
 * ------------------------------------------------------------------ */

function fileDialogZenityFilter(accepts) {
    var filters = [];

    if (accepts && accepts.length && accepts[0].extensions && accepts[0].extensions.length) {
        var extensions = accepts[0].extensions;
        var patterns = extensions.map(function (extension) {
            return '*.' + extension;
        }).join(' ');

        filters.push('--file-filter=' + extensions.join('/').toUpperCase() +
            ' files (' + patterns + ')|' + patterns);
    }

    filters.push('--file-filter=All files (*)|*');

    return filters;
}

// i18n.getMessage() can come back empty while the app's message bundle is
// still loading; zenity has sensible default titles, so just skip the flag
function fileDialogZenityTitle(key) {
    var message = i18n.getMessage(key);
    return message ? ['--title=' + message] : [];
}

/**
 * Run zenity and hand the chosen path over.
 *
 * onPath(path)    -- the user picked a file
 * onUnavailable() -- zenity is missing or failed to run: fall through
 * onCancelled()   -- the user cancelled: do nothing (optional)
 */
function fileDialogZenity(args, onPath, onUnavailable, onCancelled) {
    if (process.platform !== 'linux') {
        onUnavailable();
        return;
    }

    var child;

    try {
        child = require('child_process').spawn('zenity', args);
    } catch (ex) {
        onUnavailable();
        return;
    }

    var stdout = '';
    var stderr = '';
    var settled = false;

    child.stdout.on('data', function (chunk) {
        stdout += chunk;
    });
    child.stderr.on('data', function (chunk) {
        stderr += chunk;
    });

    // zenity not installed / not executable: same as "unavailable"
    child.on('error', function () {
        if (!settled) {
            settled = true;
            onUnavailable();
        }
    });

    child.on('close', function (code) {
        if (settled)
            return;
        settled = true;

        var chosenPath = stdout.replace(/^\s+|\s+$/g, '');

        if (code === 0 && chosenPath) {
            onPath(chosenPath);
        } else if (code === 1 || code === 5) {
            // cancelled / ESC: respect it, no fallback dialog
            if (onCancelled)
                onCancelled();
        } else {
            if (stderr)
                console.error('zenity: ' + stderr);
            onUnavailable();
        }
    });
}

/**
 * Fallback for the "open" flows: native zenity picker first, in-app path
 * dialog when zenity is not available. handOver(chosenPath) does the work.
 */
function fileDialogOpenWithFallback(nodeFs, accepts, handOver) {
    fileDialogZenity(
        ['--file-selection']
            .concat(fileDialogZenityTitle('filePathDialogTitle'))
            .concat(fileDialogZenityFilter(accepts)),
        handOver,
        function () {
            fileDialogAskPath(handOver);
        },
        null
    );
}

/**
 * Save text content to a file chosen by the user.
 *
 * options: {suggestedName, accepts, content, onSaved(path), onError(message)}
 */
function fileDialogSave(options) {
    var nodeFs = fileDialogNodeFs();
    var t0 = Date.now();

    var fallbackSave = function () {
        var writeWithFs = function (target) {
            try {
                nodeFs.writeFileSync(target, options.content);
                if (options.onSaved)
                    options.onSaved(target);
            } catch (ex) {
                if (options.onError)
                    options.onError(ex.message);
            }
        };

        // real native picker first (Linux desktops with zenity), ~/Downloads
        // as the last resort
        fileDialogZenity(
            ['--file-selection', '--save', '--confirm-overwrite']
                .concat(fileDialogZenityTitle('fileDialogSaveTitle'))
                .concat(['--filename=' + options.suggestedName])
                .concat(fileDialogZenityFilter(options.accepts)),
            function (target) {
                writeWithFs(target);
            },
            function () {
                writeWithFs(require('path').join(fileDialogDownloadsDir(nodeFs), options.suggestedName));
            },
            null // user cancelled: do nothing
        );
    };

    try {
        chrome.fileSystem.chooseEntry({
            type: 'saveFile',
            suggestedName: options.suggestedName,
            accepts: options.accepts
        }, function (entry) {
            if (!entry && Date.now() - t0 < FILE_DIALOG_BROKEN_MS) {
                // the dialog never opened (nw.js): write to ~/Downloads
                if (nodeFs) {
                    fallbackSave();
                    return;
                }
                console.error('No file selected');
                return;
            }

            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError.message);
                return;
            }

            if (!entry) {
                console.log('No file selected');
                return;
            }

            chrome.fileSystem.getDisplayPath(entry, function (path) {
                entry.createWriter(function (writer) {
                    var wrote = false;

                    writer.onerror = function (e) {
                        console.error(e);
                    };

                    writer.onwriteend = function () {
                        if (!wrote) {
                            wrote = true;
                            writer.write(new Blob([options.content], {type: 'text/plain'}));
                        } else if (options.onSaved) {
                            options.onSaved(path);
                        }
                    };

                    writer.truncate(0);
                }, function (e) {
                    console.error(e);
                });
            });
        });
    } catch (ex) {
        if (nodeFs) {
            fallbackSave();
        } else {
            console.error(ex.message);
        }
    }
}

/**
 * Open a text file chosen by the user and hand its contents over.
 *
 * options: {accepts, onOpened(text, path), onError(message)}
 */
function fileDialogOpenText(options) {
    var nodeFs = fileDialogNodeFs();
    var t0 = Date.now();

    var handOver = function (chosenPath) {
        try {
            options.onOpened(nodeFs.readFileSync(chosenPath, 'utf8'), chosenPath);
        } catch (ex) {
            if (options.onError)
                options.onError(ex.message);
        }
    };

    try {
        chrome.fileSystem.chooseEntry({
            type: 'openFile',
            accepts: options.accepts
        }, function (entry) {
            if (!entry && Date.now() - t0 < FILE_DIALOG_BROKEN_MS) {
                // the dialog never opened (nw.js): zenity, then the path dialog
                if (nodeFs) {
                    fileDialogOpenWithFallback(nodeFs, options.accepts, handOver);
                    return;
                }
                console.error('No file selected');
                return;
            }

            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError.message);
                return;
            }

            if (!entry) {
                console.log('No file selected');
                return;
            }

            entry.file(function (file) {
                var reader = new FileReader();

                reader.onloadend = function () {
                    options.onOpened(reader.result, file.name);
                };

                reader.onerror = function () {
                    if (options.onError)
                        options.onError(reader.error);
                };

                reader.readAsText(file);
            });
        });
    } catch (ex) {
        if (nodeFs) {
            fileDialogOpenWithFallback(nodeFs, options.accepts, handOver);
        } else {
            console.error(ex.message);
        }
    }
}

/**
 * Open a file chosen by the user and hand its path over, for the cases
 * that don't need the contents (e.g. loading an image straight from
 * disk). On nw.js the file entry exposes the real path anyway.
 *
 * options: {accepts, onPath(path)}
 */
function fileDialogOpenPath(options) {
    var nodeFs = fileDialogNodeFs();
    var t0 = Date.now();

    try {
        chrome.fileSystem.chooseEntry({
            type: 'openFile',
            accepts: options.accepts
        }, function (entry) {
            if (!entry && Date.now() - t0 < FILE_DIALOG_BROKEN_MS) {
                // the dialog never opened (nw.js): zenity, then the path dialog
                if (nodeFs) {
                    fileDialogOpenWithFallback(nodeFs, options.accepts, options.onPath);
                    return;
                }
                console.error('No file selected');
                return;
            }

            if (chrome.runtime.lastError) {
                console.error(chrome.runtime.lastError.message);
                return;
            }

            if (!entry) {
                console.log('No file selected');
                return;
            }

            entry.file(function (file) {
                options.onPath(file.path);
            });
        });
    } catch (ex) {
        if (nodeFs) {
            fileDialogOpenWithFallback(nodeFs, options.accepts, options.onPath);
        } else {
            console.error(ex.message);
        }
    }
}

/* ------------------------------------------------------------------ *
 * In-app "enter the file path" dialog, used as the open fallback when
 * the native file picker is not available
 * ------------------------------------------------------------------ */

var fileDialogPathPending = null;
var fileDialogPathWired = false;

function fileDialogPathConfirm() {
    var input = document.getElementById('filePathDialog-input');
    var error = document.getElementById('filePathDialog-error');
    var chosenPath = input.value.replace(/^\s+|\s+$/g, '');

    if (!chosenPath)
        return;

    var nodeFs = fileDialogNodeFs();
    if (nodeFs && !nodeFs.existsSync(chosenPath)) {
        error.textContent = i18n.getMessage('filePathDialogNotFound', [chosenPath]);
        error.style.display = 'block';
        return;
    }

    var callback = fileDialogPathPending;
    fileDialogPathPending = null;
    document.getElementById('filePathDialog').close();

    if (callback)
        callback(chosenPath);
}

function fileDialogPathClose() {
    fileDialogPathPending = null;
    document.getElementById('filePathDialog').close();
}

function fileDialogAskPath(onPath) {
    var dialog = document.getElementById('filePathDialog');

    if (!fileDialogPathWired) {
        fileDialogPathWired = true;

        jQuery('#filePathDialog-openbtn').on('click', function (e) {
            e.preventDefault();
            fileDialogPathConfirm();
        });
        jQuery('#filePathDialog-cancelbtn').on('click', function (e) {
            e.preventDefault();
            fileDialogPathClose();
        });
        jQuery('#filePathDialog-input').on('keydown', function (e) {
            if (e.keyCode == 13) {
                e.preventDefault();
                fileDialogPathConfirm();
            }
        });
        // ESC / native close: drop the pending request
        dialog.addEventListener('close', function () {
            fileDialogPathPending = null;
        });
    }

    fileDialogPathPending = onPath;
    document.getElementById('filePathDialog-input').value = '';
    var error = document.getElementById('filePathDialog-error');
    error.textContent = '';
    error.style.display = 'none';

    dialog.showModal();
    document.getElementById('filePathDialog-input').focus();
}