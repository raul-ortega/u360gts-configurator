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
 * opened -- they fall back to Node fs (available in every nw.js
 * renderer): saving writes straight to ~/Downloads and opening asks for
 * the path in an in-app dialog. The chooseEntry() flow is kept as-is for
 * the legacy chrome app runtime (no Node integration there).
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

/**
 * Save text content to a file chosen by the user.
 *
 * options: {suggestedName, accepts, content, onSaved(path), onError(message)}
 */
function fileDialogSave(options) {
    var nodeFs = fileDialogNodeFs();
    var t0 = Date.now();

    var fallbackSave = function () {
        try {
            var target = require('path').join(fileDialogDownloadsDir(nodeFs), options.suggestedName);
            nodeFs.writeFileSync(target, options.content);
            if (options.onSaved)
                options.onSaved(target);
        } catch (ex) {
            if (options.onError)
                options.onError(ex.message);
        }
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

    try {
        chrome.fileSystem.chooseEntry({
            type: 'openFile',
            accepts: options.accepts
        }, function (entry) {
            if (!entry && Date.now() - t0 < FILE_DIALOG_BROKEN_MS) {
                // the dialog never opened (nw.js): ask for the path
                if (nodeFs) {
                    fileDialogAskPath(function (chosenPath) {
                        try {
                            options.onOpened(nodeFs.readFileSync(chosenPath, 'utf8'), chosenPath);
                        } catch (ex) {
                            if (options.onError)
                                options.onError(ex.message);
                        }
                    });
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
            fileDialogAskPath(function (chosenPath) {
                try {
                    options.onOpened(nodeFs.readFileSync(chosenPath, 'utf8'), chosenPath);
                } catch (ex2) {
                    if (options.onError)
                        options.onError(ex2.message);
                }
            });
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
                if (nodeFs) {
                    fileDialogAskPath(options.onPath);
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
            fileDialogAskPath(options.onPath);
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