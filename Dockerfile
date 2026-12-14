# Build image for the u360gts-configurator distribution packages.
#
# It packages the application sources with pristine NW.js runtimes and writes
# the artifacts (linux tar.gz + AppImage, macOS zip and Windows NSIS
# installers) to /out.
#
# No project dependencies are installed and nothing is installed on the host:
# the package is built with plain shell tools (curl/tar/zip/unzip/makensis) and
# python3 for the macOS plist editing. NW.js runtimes and appimagetool (for
# the linux-x64 AppImage) are downloaded on demand and cached in /cache.
FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        bash \
        ca-certificates \
        curl \
        tar \
        gzip \
        zip \
        unzip \
        python3 \
        nsis \
        file \
    && rm -rf /var/lib/apt/lists/*

# Build scripts + application sources.
COPY build/ /build/
COPY . /src
RUN chmod -R a+rX /src \
    && chmod -R a+rX /build \
    && chmod 0755 /build/build.sh

# Build configuration (override through docker-compose or `docker run -e`).
ENV SRC_DIR=/src \
    OUT_DIR=/out \
    WORK_DIR=/tmp/u360gts-build \
    CACHE_DIR=/cache \
    NWJS_VERSION=0.80.0 \
    APP_NAME=u360gts-configurator \
    APP_ID=com.u360gts.configurator \
    TARGETS="linux-x64 linux-ia32 osx-x64 win-ia32 win-x64" \
    TMPDIR=/tmp

WORKDIR /tmp
ENTRYPOINT ["/build/build.sh"]
