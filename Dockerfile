FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    EXELYN_HOME=/data \
    NIM_BASE_URL=http://nim:8000/v1 \
    AI_PROVIDER=nvidia

RUN apt-get update \
    && apt-get install -y --no-install-recommends git curl ca-certificates bash ripgrep \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --ignore-scripts --no-audit --no-fund

COPY . .
RUN npm --prefix web run build && rm -rf web/node_modules
RUN mkdir -p /data /app/memory /app/logs \
    && groupadd --system exelyn \
    && useradd --system --gid exelyn --home-dir /data --shell /bin/bash exelyn \
    && chown -R exelyn:exelyn /app /data

USER exelyn
WORKDIR /workspace

ENTRYPOINT ["node", "/app/main.js"]
