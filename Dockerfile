FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.mjs .
COPY studio ./studio
COPY deployment/phase2-supabase ./deployment/phase2-supabase
COPY deployment/phase3-gemini ./deployment/phase3-gemini
COPY deployment/phase4-google ./deployment/phase4-google
USER node
ENV PORT=10000
CMD ["node", "server.mjs"]
