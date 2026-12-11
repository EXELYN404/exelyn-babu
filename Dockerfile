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

COPY . .
RUN mkdir -p /data /app/memory /app/logs \
    && groupadd --system exelyn \
    && useradd --system --gid exelyn --home-dir /data --shell /bin/bash exelyn \
    && chown -R exelyn:exelyn /app /data

USER exelyn
WORKDIR /workspace

ENTRYPOINT ["node", "/app/main.js"]
