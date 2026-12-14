#!/usr/bin/env bash
#
# Build every u360gts-configurator distribution package from a single source
# tree, on Linux, without installing anything on the host (everything runs
# inside the Docker image defined by the Dockerfile in the repo root).
#
# Targets and resulting artifacts:
#
#   linux-x64  -> u360gts-configurator_<ver>_linux-x64.tar.gz
#                u360gts-configurator_<ver>_linux-x64.AppImage
#   linux-ia32 -> u360gts-configurator_<ver>_linux-ia32.tar.gz
#   osx-x64    -> u360gts-configurator-<ver>-osx-x64.zip
#   win-ia32   -> u360gts-configurator-installer_<ver>_win32.exe
#   win-x64    -> u360gts-configurator-installer_<ver>_win64.exe
#
# The NW.js runtime for each target is downloaded on demand and cached in
# $CACHE_DIR, so rebuilds do not download it again.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Application sources.
SRC_DIR="${SRC_DIR:-$ROOT_DIR}"
# Where the resulting artifacts are written.
OUT_DIR="${OUT_DIR:-/out}"
# Scratch space (recreated on every run).
WORK_DIR="${WORK_DIR:-/tmp/u360gts-build}"
# Downloaded runtime cache (kept between runs).
CACHE_DIR="${CACHE_DIR:-/cache}"

# NW.js runtime used by the official 4.3.1 release (Chromium 117.0.5938.63).
NWJS_VERSION="${NWJS_VERSION:-0.80.0}"
APP_NAME="${APP_NAME:-u360gts-configurator}"
APP_ID="${APP_ID:-com.u360gts.configurator}"

if [[ -n "${APP_VERSION:-}" ]]; then
    app_version="${APP_VERSION}"
else
    app_version="$(sed -nE 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' "${SRC_DIR}/package.json" | head -n1)"
fi
if [[ -z "${app_version}" ]]; then
    echo "ERROR: unable to determine application version from ${SRC_DIR}/package.json" >&2
    exit 1
fi

TARGETS="${TARGETS:-linux-x64 linux-ia32 osx-x64 win-ia32 win-x64}"

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

# make_app_zip <output.zip>
# Packs the application sources (package.json, js/, tabs/, node_modules/, ...)
# into a zip that NW.js can load directly.
make_app_zip() {
    local zip_path="$1"
    rm -f "${zip_path}"
    (
        cd "${SRC_DIR}"
        zip -r -q "${zip_path}" . \
            -x ".git/*" \
            -x ".gitignore" \
            -x ".DS_Store" \
            -x "*/.DS_Store" \
            -x ".dockerignore" \
            -x "Dockerfile" \
            -x "docker-compose.yml" \
            -x "build/*" \
            -x "dist/*" \
            -x ".cache/*" \
            -x "issue_26.md" \
            -x "issue_26.pdf" \
            -x "npm-debug.log" \
            -x "*.swp"
    )
}

# download_runtime <archive-name> <destination-dir>
download_runtime() {
    local archive_name="$1"
    local dest="$2"
    local cached="${CACHE_DIR}/${archive_name}"
    local url="https://dl.nwjs.io/v${NWJS_VERSION}/${archive_name}"

    mkdir -p "${CACHE_DIR}" "${dest}"

    if [[ ! -s "${cached}" ]]; then
        echo "==> Downloading ${url}"
        curl -fL --retry 3 --retry-delay 2 -o "${cached}.part" "${url}"
        mv "${cached}.part" "${cached}"
    else
        echo "==> Using cached ${archive_name}"
    fi

    case "${archive_name}" in
        *.tar.gz) tar -xzf "${cached}" -C "${dest}" ;;
        *.zip)    unzip -q "${cached}" -d "${dest}" ;;
        *) echo "ERROR: unsupported archive ${archive_name}" >&2; exit 1 ;;
    esac
}

# ---------------------------------------------------------------------------
# Per-platform builders
# ---------------------------------------------------------------------------

build_linux() {
    local target="$1"                 # linux-x64 | linux-ia32
    local rt="${WORK_DIR}/rt-${target}"
    local nwdir="${rt}/nwjs-v${NWJS_VERSION}-${target}"

    echo "==> [${target}] building"
    rm -rf "${rt}"; mkdir -p "${rt}"
    download_runtime "nwjs-v${NWJS_VERSION}-${target}.tar.gz" "${rt}"

    make_app_zip "${nwdir}/${APP_NAME}.nw"

    # Single-file executable: NW.js loads a "<executable-name>.nw" that is
    # either next to the binary or appended to it.
    cat "${nwdir}/nw" "${nwdir}/${APP_NAME}.nw" > "${nwdir}/${APP_NAME}"
    chmod 0755 "${nwdir}/${APP_NAME}"

    tar -C "${nwdir}" -czf "${OUT_DIR}/${APP_NAME}_${app_version}_${target}.tar.gz" .
    echo "    -> ${OUT_DIR}/${APP_NAME}_${app_version}_${target}.tar.gz"
}

# build_linux_appimage <target>   (linux-x64 only)
# Packages the same runtime + application as the tar.gz into a self-contained
# AppImage. appimagetool is downloaded on demand and cached next to the NW.js
# runtimes; being an AppImage itself it cannot be run directly inside the
# build container (no FUSE), so it is unpacked with --appimage-extract. It
# carries its own mksquashfs, no squashfs-tools package is required.
build_linux_appimage() {
    local target="$1"                 # linux-x64
    local rt="${WORK_DIR}/rt-${target}"
    local nwdir="${rt}/nwjs-v${NWJS_VERSION}-${target}"
    local appdir="${rt}/AppDir"
    local out_file="${OUT_DIR}/${APP_NAME}_${app_version}_${target}.AppImage"
    local tool="${CACHE_DIR}/appimagetool-x86_64.AppImage"

    echo "==> [${target}] building AppImage"

    if [[ ! -s "${tool}" ]]; then
        echo "==> Downloading appimagetool"
        curl -fL --retry 3 --retry-delay 2 -o "${tool}.part" \
            "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"
        mv "${tool}.part" "${tool}"
    fi
    chmod 0755 "${tool}"

    rm -rf "${rt}/appimagetool-extracted"
    mkdir -p "${rt}/appimagetool-extracted"
    ( cd "${rt}/appimagetool-extracted" && "${tool}" --appimage-extract > /dev/null )

    # AppDir layout: the NW.js runtime and the packaged application (single-file
    # executable + .nw) go under usr/bin, plus the AppRun launcher, the desktop
    # entry and the icon.
    rm -rf "${appdir}"
    mkdir -p "${appdir}/usr/bin"
    cp -a "${nwdir}/." "${appdir}/usr/bin/"

    cat > "${appdir}/AppRun" <<'EOF'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
exec "${HERE}/usr/bin/u360gts-configurator" "$@"
EOF
    chmod 0755 "${appdir}/AppRun"

    cat > "${appdir}/${APP_NAME}.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=${APP_NAME}
Comment=Configuration tool for u360gts antenna trackers
Exec=${APP_NAME}
Icon=${APP_NAME}
Categories=HamRadio;
Terminal=false
EOF

    mkdir -p "${appdir}/usr/share/icons/hicolor/128x128/apps"
    cp "${SRC_DIR}/images/gts/gts_icon_128.png" "${appdir}/${APP_NAME}.png"
    cp "${SRC_DIR}/images/gts/gts_icon_128.png" "${appdir}/usr/share/icons/hicolor/128x128/apps/${APP_NAME}.png"

    # appimagetool warns about entries that are not world-readable/executable.
    chmod -R a+rX "${appdir}"

    rm -f "${out_file}"
    ( cd "${rt}" && ARCH=x86_64 ./appimagetool-extracted/squashfs-root/AppRun "${appdir}" "${out_file}" )
    chmod 0755 "${out_file}"
    echo "    -> ${out_file}"
}

build_osx() {
    local target="osx-x64"
    local rt="${WORK_DIR}/rt-${target}"
    local src_dir="${rt}/nwjs-v${NWJS_VERSION}-${target}"
    local bundle="${rt}/${APP_NAME}.app"

    echo "==> [${target}] building"
    rm -rf "${rt}"; mkdir -p "${rt}"
    download_runtime "nwjs-v${NWJS_VERSION}-${target}.zip" "${rt}"

    mv "${src_dir}/nwjs.app" "${bundle}"

    # Application package inside the bundle.
    make_app_zip "${WORK_DIR}/${APP_NAME}.nw"
    mkdir -p "${bundle}/Contents/Resources/app.nw"
    unzip -q "${WORK_DIR}/${APP_NAME}.nw" -d "${bundle}/Contents/Resources/app.nw"

    # Rename the bundle executable/helpers and fix up the plists.
    python3 "${SCRIPT_DIR}/macos_bundle.py" "${bundle}" "${APP_NAME}" "${app_version}" "${APP_ID}"

    rm -f "${OUT_DIR}/${APP_NAME}-${app_version}-${target}.zip"
    (
        cd "${rt}"
        zip -r -q -y "${OUT_DIR}/${APP_NAME}-${app_version}-${target}.zip" "${APP_NAME}.app"
    )
    echo "    -> ${OUT_DIR}/${APP_NAME}-${app_version}-${target}.zip"
}

build_win() {
    local target="$1"                 # win-ia32 | win-x64
    local arch_tag="$2"               # win32 | win64
    local rt="${WORK_DIR}/rt-${target}"
    local windir="${rt}/nwjs-v${NWJS_VERSION}-${target}"
    local out_file="${OUT_DIR}/${APP_NAME}-installer_${app_version}_${arch_tag}.exe"

    echo "==> [${target}] building installer"
    rm -rf "${rt}"; mkdir -p "${rt}"
    download_runtime "nwjs-v${NWJS_VERSION}-${target}.zip" "${rt}"

    # Rename the launcher and drop the application next to it.
    mv "${windir}/nw.exe" "${windir}/${APP_NAME}.exe"
    make_app_zip "${WORK_DIR}/${APP_NAME}.nw"
    mkdir -p "${windir}/package.nw"
    unzip -q "${WORK_DIR}/${APP_NAME}.nw" -d "${windir}/package.nw"

    rm -f "${out_file}"
    makensis -V2 \
        -DAPP_NAME="${APP_NAME}" \
        -DAPP_EXE="${APP_NAME}.exe" \
        -DAPP_DIR="${windir}" \
        -DOUT_FILE="${out_file}" \
        "${SCRIPT_DIR}/installer.nsi"
    echo "    -> ${out_file}"
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

echo "==> u360gts-configurator ${app_version} (NW.js ${NWJS_VERSION})"
echo "==> Targets: ${TARGETS}"

rm -rf "${WORK_DIR}"
mkdir -p "${WORK_DIR}" "${OUT_DIR}"

for target in ${TARGETS}; do
    case "${target}" in
        linux-x64)
            build_linux "linux-x64"
            build_linux_appimage "linux-x64"
            ;;
        linux-ia32) build_linux "linux-ia32" ;;
        osx-x64)    build_osx ;;
        win-ia32)   build_win "win-ia32" "win32" ;;
        win-x64)    build_win "win-x64" "win64" ;;
        *) echo "ERROR: unknown target '${target}'" >&2; exit 1 ;;
    esac
done

echo "==> All done:"
ls -lh "${OUT_DIR}"
