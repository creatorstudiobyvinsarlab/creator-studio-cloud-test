FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY studio ./studio
USER node
ENV PORT=10000 NODE_ENV=production STUDIO_STORAGE_MODE=cloud
CMD ["node", "studio/server.mjs"]
