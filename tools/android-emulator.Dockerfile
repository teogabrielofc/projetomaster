FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates libglib2.0-0t64 libnss3 libx11-6 libxcb1 libxkbcommon0 \
    libpulse0 libfontconfig1 libdbus-1-3 libgl1 libasound2t64 \
    libegl1 libegl-mesa0 libgl1-mesa-dri libgbm1 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
