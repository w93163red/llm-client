ARG BASE
FROM ${BASE}
ENV DEBIAN_FRONTEND=noninteractive
COPY mishu.deb /tmp/mishu.deb
# One apt command with nothing else installed first, so a Depends line that does not resolve on this distro fails here.
RUN apt-get update && apt-get install -y /tmp/mishu.deb && rm -rf /var/lib/apt/lists/* /tmp/mishu.deb
# Test tools only. A user installing the package never needs them.
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb xdotool wmctrl desktop-file-utils x11-utils imagemagick openbox dbus-x11 libgl1-mesa-dri xauth curl jq procps ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --shell /bin/bash tester
