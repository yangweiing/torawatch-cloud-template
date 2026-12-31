FROM metacubex/mihomo:v1.19.36 AS mihomo

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 python3-pip \
  && pip3 install --no-cache-dir --break-system-packages curl_cffi \
  && rm -rf /var/lib/apt/lists/*
COPY --from=mihomo /mihomo /usr/local/bin/mihomo
WORKDIR /app
COPY *.mjs index.html cfetch.py ./
ENV NODE_ENV=production
CMD ["node", "app.mjs"]
