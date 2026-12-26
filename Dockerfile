FROM --platform=$BUILDPLATFORM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY index.html vite.config.ts postcss.config.ts tailwind.config.ts tsconfig*.json ./
COPY public/ public/
COPY src/ src/
COPY scripts/check-build-output.mjs scripts/
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS audit-reader

WORKDIR /src
COPY services/audit-reader/ ./
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/vault-console-audit .

FROM nginx:1.30.9-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682

# The upstream runtime predates the patched Alpine packages. Keep the
# minimums until a newer pinned base includes them on both architectures.
RUN apk add --no-cache --upgrade \
    'busybox>=1.37.0-r35' 'busybox-binsh>=1.37.0-r35' 'ssl_client>=1.37.0-r35' 'zlib>=1.4-r0'

COPY deploy/nginx.conf /etc/vault-console/nginx.conf
COPY deploy/nginx.runtime.conf.template /etc/vault-console/server.conf.template
COPY deploy/security-headers.conf /etc/nginx/security-headers.conf
COPY deploy/runtime-config.js.template /etc/vault-console/runtime-config.js.template
COPY --chmod=0555 deploy/vault-console-entrypoint.sh /usr/local/bin/vault-console-entrypoint
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=audit-reader /out/vault-console-audit /usr/local/bin/vault-console-audit

USER nginx

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/vault-console-entrypoint"]
CMD ["nginx", "-c", "/etc/vault-console/nginx.conf", "-g", "daemon off;"]
