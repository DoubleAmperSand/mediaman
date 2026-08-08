FROM nvidia/cuda:12.4.1-base-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive

# Install Node.js 20 + build tools (ffmpeg installed separately below as a static NVENC build)
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates xz-utils && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y --no-install-recommends \
        nodejs python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

# FFmpeg with NVENC/NVDEC. Use the BtbN static "gpl" build rather than Ubuntu's apt ffmpeg:
# it is current (matches the dev binary at /workspace/bin), reliably ships the *_nvenc
# encoders, and dlopen's the host's libnvidia-encode at runtime — which the NVIDIA container
# runtime provides, so the container must be started with --gpus all / --runtime=nvidia.
RUN curl -fsSL https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz -o /tmp/ffmpeg.tar.xz && \
    mkdir -p /tmp/ffmpeg && tar -xJf /tmp/ffmpeg.tar.xz -C /tmp/ffmpeg --strip-components=1 && \
    cp /tmp/ffmpeg/bin/ffmpeg /tmp/ffmpeg/bin/ffprobe /usr/local/bin/ && \
    chmod +x /usr/local/bin/ffmpeg /usr/local/bin/ffprobe && \
    rm -rf /tmp/ffmpeg /tmp/ffmpeg.tar.xz

WORKDIR /app
COPY worker/package.json .
RUN npm install --production

# Worker shares processors and libs from the server source tree
COPY server/src/processors ./server/src/processors
COPY server/src/lib ./server/src/lib
COPY server/src/db ./server/src/db
COPY worker/src ./src

ENV NODE_ENV=production
ENV NVIDIA_DRIVER_CAPABILITIES=video,compute,utility
ENV NVIDIA_VISIBLE_DEVICES=all

EXPOSE 4000

CMD ["node", "src/index.js"]
