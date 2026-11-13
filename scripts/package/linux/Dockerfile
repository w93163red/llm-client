FROM golang:1.27-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgtk-3-dev libwebkit2gtk-4.1-dev pkg-config dpkg-dev xz-utils \
 && rm -rf /var/lib/apt/lists/*
