#!/usr/bin/env python3
"""Post-process a pristine NW.js macOS bundle into the u360gts-configurator app.

Renames the bundle executable and the embedded helper applications, and updates
their Info.plist files so the app shows up with the right name and identifier.

Usage:
    macos_bundle.py <bundle.app> <app-name> <app-version> <app-id>
"""

import os
import plistlib
import shutil
import sys


HELPER_IDS = {
    "Alerts": "helper.alert",
    "GPU": "helper.gpu",
    "Renderer": "helper.renderer",
    "Plugin": "helper.plugin",
}


def load_plist(path):
    with open(path, "rb") as handle:
        return plistlib.load(handle)


def save_plist(path, data):
    with open(path, "wb") as handle:
        plistlib.dump(data, handle)


def helper_id(app_name):
    """Return the bundle identifier suffix for a given helper app name."""
    if app_name == "nwjs Helper":
        return "helper"
    for marker, suffix in HELPER_IDS.items():
        if "({})".format(marker) in app_name:
            return suffix
    return "helper"


def main():
    if len(sys.argv) != 5:
        print(__doc__, file=sys.stderr)
        return 2

    bundle, app_name, app_version, app_id = sys.argv[1:5]

    contents = os.path.join(bundle, "Contents")
    macos_dir = os.path.join(contents, "MacOS")
    info_plist = os.path.join(contents, "Info.plist")

    # --- Main executable -----------------------------------------------------
    old_exec = os.path.join(macos_dir, "nwjs")
    new_exec = os.path.join(macos_dir, app_name)
    if os.path.exists(old_exec):
        os.rename(old_exec, new_exec)
    os.chmod(new_exec, 0o755)

    # --- Main Info.plist -----------------------------------------------------
    info = load_plist(info_plist)
    info["CFBundleExecutable"] = app_name
    info["CFBundleName"] = app_name
    info["CFBundleDisplayName"] = app_name
    info["CFBundleIdentifier"] = app_id
    info["CFBundleShortVersionString"] = app_version
    info["CFBundleVersion"] = app_version
    save_plist(info_plist, info)

    # --- Helper applications -------------------------------------------------
    helpers_dir = os.path.join(
        contents,
        "Frameworks",
        "nwjs Framework.framework",
        "Versions",
        "Current",
        "Helpers",
    )

    if os.path.isdir(helpers_dir):
        for helper in sorted(os.listdir(helpers_dir)):
            if not helper.startswith("nwjs Helper") or not helper.endswith(".app"):
                continue

            old_helper_base = helper[:-4]           # strip ".app"
            new_helper_base = old_helper_base.replace("nwjs", app_name, 1)
            old_helper_path = os.path.join(helpers_dir, helper)
            new_helper_path = os.path.join(helpers_dir, new_helper_base + ".app")

            os.rename(old_helper_path, new_helper_path)

            old_helper_exec = os.path.join(
                new_helper_path, "Contents", "MacOS", old_helper_base
            )
            new_helper_exec = os.path.join(
                new_helper_path, "Contents", "MacOS", new_helper_base
            )
            if os.path.exists(old_helper_exec):
                os.rename(old_helper_exec, new_helper_exec)
            if os.path.exists(new_helper_exec):
                os.chmod(new_helper_exec, 0o755)

            helper_plist = os.path.join(new_helper_path, "Contents", "Info.plist")
            if os.path.exists(helper_plist):
                helper_info = load_plist(helper_plist)
                helper_info["CFBundleExecutable"] = new_helper_base
                helper_info["CFBundleName"] = new_helper_base
                helper_info["CFBundleDisplayName"] = new_helper_base
                helper_info["CFBundleIdentifier"] = "{}.{}".format(
                    app_id, helper_id(old_helper_base)
                )
                save_plist(helper_plist, helper_info)

    print("    -> macOS bundle ready: {}".format(bundle))
    return 0


if __name__ == "__main__":
    sys.exit(main())
