# ---------- Dependencies ----------
FROM node:24-bookworm-slim AS deps
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
# bedrock-protocol (Realm bot) needs Node >= 24 and compiles native code (raknet-native) when no
# prebuilt binary matches, so this stage needs a C++ toolchain. git: one dependency is a git URL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates git python3 make g++ cmake \
    && rm -rf /var/lib/apt/lists/* \
    && git config --global url."https://github.com/".insteadOf "ssh://git@github.com/"
COPY package*.json ./
RUN npm ci

# ---------- Builder ----------
FROM node:24-bookworm-slim AS builder
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---------- Runtime ----------
FROM node:24-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app .
EXPOSE 3000
COPY docker/start.sh /start.sh
RUN chmod +x /start.sh
CMD ["/start.sh"]
