# Stage 1 — Build the React client
FROM node:20-alpine AS client-build
WORKDIR /client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2 — Production server
# nvidia/cuda base ensures the NVIDIA encode/decode libraries are accessible
# at runtime when the container is started with --gpus (NVENC for FFmpeg).
FROM nvidia/cuda:12.4.1-base-ubuntu22.04

# Suppress interactive apt prompts
ENV DEBIAN_FRONTEND=noninteractive

# Install Node.js 20 + FFmpeg (Ubuntu's ffmpeg is built with NVENC/NVDEC support)
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y --no-install-recommends \
        nodejs ffmpeg python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server/package*.json ./
RUN npm install --production
COPY server/src ./src

# Copy the built client so Express serves it as a SPA
COPY --from=client-build /client/dist ./public

ENV NODE_ENV=production
# Tell the NVIDIA runtime which driver capabilities to expose
ENV NVIDIA_DRIVER_CAPABILITIES=video,compute,utility
ENV NVIDIA_VISIBLE_DEVICES=all

EXPOSE 3001
CMD ["node", "src/index.js"]
