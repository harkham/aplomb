# Aplomb: a single Node program that serves the interface and the API, plus Codex. Build it from the root of the project.
FROM node:24-slim AS build
# First, so that every layer carries it: deploy/deploy.sh uses it to remove this stage from the disk.
LABEL aplomb.stage=build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Shown in the settings, next to the version number.
ARG APLOMB_COMMIT=
RUN npx tsc && APLOMB_COMMIT=$APLOMB_COMMIT npm run build

FROM node:24-slim
# Certificates to reach OpenAI and IGN, the font of the numbers drawn on thumbnails, and HEIC photos.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates fontconfig fonts-liberation libheif-examples \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g --no-audit --no-fund @openai/codex@0.180.0 && npm cache clean --force
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist dist
COPY server server
COPY shared shared
COPY web/public web/public
RUN mkdir -p /data/codex && chown -R node:node /data
USER node
# /data: the projects, and Codex's ChatGPT sign-in, which renews itself.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 HOME=/tmp APLOMB_DATA=/data CODEX_HOME=/data/codex
VOLUME /data
EXPOSE 8080
CMD ["node", "server/index.ts"]
