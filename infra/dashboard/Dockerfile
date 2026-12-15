# Dockerfile for MANGO VPN Admin — reproducible custom-branded NetBird dashboard.
#
#   docker build -t mango-dashboard:local .
#   docker build --build-arg DASHBOARD_TAG=v2.100.0 -t mango-dashboard:v2.100.0 .
#
# Deliberately classic-builder compatible (no BuildKit-only features), so it
# builds on plain Docker Desktop as well as buildx.

# The image is byte-for-byte the upstream runtime (same Nginx + supervisord image
# layout, same /usr/local/init_react_envs.sh contract), so every documented
# NETBIRD_* / AUTH_* runtime environment variable keeps working identically.
# The only additions are the brand skin applied to the source tree before the
# static export and the AGPLv3 §13 Corresponding Source tarball served from the
# web root.
#
# The only thing that varies between builds of a given DASHBOARD_TAG is the
# upstream tag itself: the clone is pinned, `npm ci` uses the committed lockfile,
# the skin is deterministic, and the source tarball is written with sorted
# entries and normalised ownership.
#
ARG DASHBOARD_TAG=v2.100.0
ARG NODE_IMAGE=node:24-bookworm-slim
ARG RUNTIME_IMAGE=alpine:3.24

# ---------------------------------------------------------------------------
# Stage 1 — clone upstream at the pinned tag, brand it, build the static export
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS builder

ARG DASHBOARD_TAG
ENV DASHBOARD_TAG=${DASHBOARD_TAG} \
    NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=4096

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git bash tar gzip \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /work

# Upstream source, pinned by tag. --depth 1 keeps the context small; the commit
# is recorded in MANGO-MODIFICATIONS.md by the skin script.
RUN test -n "${DASHBOARD_TAG}" \
 && git clone --depth 1 --branch "${DASHBOARD_TAG}" \
      https://github.com/netbirdio/dashboard.git /work/src \
 && git -C /work/src describe --tags --always

# Brand kit: the skin script, its built-in MANGO assets, and any optional
# brand-override/ or Track A theme/dashboard/ drop-in overrides from the repo root.
COPY infra/dashboard/apply-mango-skin.sh /work/mango-skin/apply-mango-skin.sh
COPY infra/dashboard/apply-mango-skin.mjs /work/mango-skin/apply-mango-skin.mjs
COPY infra/dashboard/assets/ /work/mango-skin/assets/
COPY infra/dashboard/brand-override/ /work/mango-skin/brand-override/
COPY theme/ /work/repo-theme/

RUN if [ -d /work/repo-theme/dashboard ]; then \
      cp -a /work/repo-theme/dashboard/. /work/mango-skin/brand-override/; \
    fi \
 && chmod +x /work/mango-skin/apply-mango-skin.sh \
 && bash -n /work/mango-skin/apply-mango-skin.sh \
 && /work/mango-skin/apply-mango-skin.sh /work/src

# Everything below builds the (now branded) source tree.
WORKDIR /work/src

# Dependencies exactly as locked upstream (the tag ships a package-lock.json).
RUN npm ci --no-audit --no-fund

# RDP client artefacts. Upstream CI downloads these from a pinned IronRDP
# release into public/ironrdp-pkg; they are only fetched at runtime (dynamic
# import), so a hiccup here degrades the Remote Access page but never the build.
ARG IRONRDP_TAG=v0.0.2
RUN mkdir -p public/ironrdp-pkg \
 && for f in ironrdp_web.js ironrdp_web.d.ts ironrdp_web_bg.wasm; do \
      curl -fsSL --retry 3 -o "public/ironrdp-pkg/$f" \
        "https://github.com/netbirdio/IronRDP/releases/download/${IRONRDP_TAG}/$f" \
        || { echo "WARN: ironrdp asset $f unavailable — Remote Access RDP will be degraded"; rm -f "public/ironrdp-pkg/$f"; }; \
    done

# `npm run build` == `next build` (output: "export") + postbuild.js, matching CI.
RUN printf '{}\n' > .local-config.json \
 && npm run build \
 && test -f out/index.html

# AGPLv3 §13: bundle the Corresponding Source with the build. The tarball holds
# the complete patched tree (minus node_modules/.git), the upstream LICENSE and
# MANGO-MODIFICATIONS.md, plus mango-brand/ with the skin script and the assets
# used to produce the modifications.
RUN cp -a /work/mango-skin /work/src/mango-brand \
 && cp /work/src/MANGO-MODIFICATIONS.md /work/MANGO-MODIFICATIONS.md \
 && sha256sum /work/MANGO-MODIFICATIONS.md >/dev/null \
 && tar -C /work/src \
      --exclude=./node_modules \
      --exclude=./.git \
      --exclude=./.next \
      --exclude=./mango-dashboard-source.tar.gz \
      --exclude=./e2e/test-results \
      --sort=name --owner=0 --group=0 --numeric-owner \
      -czf /work/mango-dashboard-source.tar.gz . \
 && tar -tzf /work/mango-dashboard-source.tar.gz | grep -qx './LICENSE' \
 && tar -tzf /work/mango-dashboard-source.tar.gz | grep -qx './MANGO-MODIFICATIONS.md' \
 && echo "source tarball: $(du -h /work/mango-dashboard-source.tar.gz | cut -f1)" \
 && sha256sum /work/mango-dashboard-source.tar.gz | tee /work/mango-dashboard-source.sha256

# ---------------------------------------------------------------------------
# Stage 2 — runtime: upstream netbirdio/dashboard image layout, unchanged
# ---------------------------------------------------------------------------
FROM ${RUNTIME_IMAGE}

# Same package set as upstream docker/Dockerfile (Nginx pinned for the
# 2026-11-18 HTTP/2 advisories, certbot for LETSENCRYPT_*, supervisor, gettext
# for the runtime env substitution).
RUN apk add --no-cache bash curl less ca-certificates git tzdata zip gettext \
      'nginx>=1.30.7' supervisor certbot-nginx \
 && rm -rf /var/cache/apk/* \
 && mkdir -p /run/nginx

STOPSIGNAL SIGINT
EXPOSE 80
EXPOSE 443

WORKDIR /usr/share/nginx/html

# Runtime plumbing copied straight out of the pinned checkout, so it is exactly
# upstream's (default.conf additionally carries the two source-download
# locations added by the skin script).
COPY --from=builder /work/src/docker/default.conf /etc/nginx/http.d/default.conf
COPY --from=builder /work/src/docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=builder /work/src/docker/init_cert.sh /usr/local/init_cert.sh
COPY --from=builder /work/src/docker/init_react_envs.sh /usr/local/init_react_envs.sh
COPY --from=builder /work/src/docker/supervisord.conf /etc/supervisord.conf

RUN chmod +x /usr/local/init_cert.sh /usr/local/init_react_envs.sh \
 && rm -f /etc/crontabs/root

# Static export + the AGPLv3 Corresponding Source offer.
COPY --from=builder /work/src/out/ /usr/share/nginx/html/
COPY --from=builder /work/mango-dashboard-source.tar.gz /usr/share/nginx/html/mango-dashboard-source.tar.gz
COPY --from=builder /work/MANGO-MODIFICATIONS.md /usr/share/nginx/html/MANGO-MODIFICATIONS.md
COPY --from=builder /work/mango-dashboard-source.sha256 /usr/local/share/mango-dashboard-source.sha256

# Fail the build if the compliance artefacts are not actually in place.
RUN test -s /usr/share/nginx/html/mango-dashboard-source.tar.gz \
 && test -s /usr/share/nginx/html/index.html \
 && grep -q "MANGO VPN Admin" /usr/share/nginx/html/index.html \
 && tar -tzf /usr/share/nginx/html/mango-dashboard-source.tar.gz | grep -qx './LICENSE' \
 && grep -q "MANGO VPN Admin" /usr/share/nginx/html/MANGO-MODIFICATIONS.md

ARG DASHBOARD_TAG
LABEL org.opencontainers.image.title="MANGO VPN Admin" \
      org.opencontainers.image.description="MANGO VPN branded build of the NetBird dashboard (AGPLv3). Corresponding Source: /mango-dashboard-source.tar.gz" \
      org.opencontainers.image.source="https://github.com/netbirdio/dashboard" \
      org.opencontainers.image.version="${DASHBOARD_TAG}" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.vendor="MANGO (Mango Consultant)" \
      com.mango.upstream.tag="${DASHBOARD_TAG}" \
      com.mango.agpl.source-url="/mango-dashboard-source.tar.gz"

ENTRYPOINT ["/usr/bin/supervisord","-c","/etc/supervisord.conf"]