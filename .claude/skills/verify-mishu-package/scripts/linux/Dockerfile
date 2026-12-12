ARG BASE
FROM ${BASE}
ENV DEBIAN_FRONTEND=noninteractive
COPY mishu.deb /tmp/mishu.deb
RUN apt-get update && apt-get install -y /tmp/mishu.deb && rm -rf /var/lib/apt/lists/* /tmp/mishu.deb
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb xdotool wmctrl desktop-file-utils x11-utils imagemagick openbox dbus-x11 libgl1-mesa-dri xauth curl jq procps ca-certificates binutils \
 && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --shell /bin/bash tester
