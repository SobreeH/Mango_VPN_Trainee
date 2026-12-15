# MANGO VPN Admin — branded NetBird dashboard image

Reproducible, custom-branded build of upstream
[`netbirdio/dashboard`](https://github.com/netbirdio/dashboard) pinned at
`v2.100.0`. Everything here is self-contained: the Dockerfile clones the pinned
tag itself, so no vendored source tree has to be kept in sync.

```
MANGO VPN Admin • Powered by NetBird OSS (AGPLv3 Source)
```

## What the image is

* **Upstream runtime, untouched contract.** The final stage mirrors upstream's
  `docker/Dockerfile`: Alpine + Nginx + supervisord, the same
  `/usr/local/init_react_envs.sh` hook, the same ports (80/443), the same
  `ENTRYPOINT ["/usr/bin/supervisord","-c","/etc/supervisord.conf"]`. Every
  documented `NETBIRD_*` / `AUTH_*` runtime variable keeps working identically —
  nothing in the auth, API or policy path was modified.
* **Mango presentation.** Leaf-green palette, MANGO VPN wordmark/leaf mark,
  favicon + apple icon, `MANGO VPN Admin` document title.
* **AGPLv3 §13 compliance.** A Corresponding Source tarball is baked into the
  image and offered on every route; the upstream AGPLv3 `LICENSE` and a
  `MANGO-MODIFICATIONS.md` notice travel inside it.

## Layout

| Path | Purpose |
| --- | --- |
| `Dockerfile` | clone `$DASHBOARD_TAG` → skin → `next build` → Nginx/supervisord image |
| `apply-mango-skin.sh` | executable entry point (`bash -n` and shellcheck clean); resolves brand assets, then calls the patch engine |
| `apply-mango-skin.mjs` | the actual source surgery — exact-match patches, each asserted |
| `assets/` | built-in MANGO brand kit (3 SVGs + favicon + apple icon) |
| `brand-override/` | optional drop-in replacement per asset (see its README) |
| `tools/generate-brand-assets.py` | regenerates `assets/` deterministically from the Inter font bundled with the dashboard |
| `tools/qa-svg-ascii.py` | dependency-free ASCII rasteriser used to eyeball the SVGs |
| `tools/verify-mango-image.py` | HTTP acceptance test for a running container |
| `verify-mango-image.sh` | scripted container lifecycle + HTTP acceptance test |
| `_inspect/`, `_skintest2/` | pristine upstream checkout / skinned checkout kept for diffing (`diff -ru _inspect _skintest2`) |
| `_probe/` | sandbox probes and recorded evidence (build log, hash checks, typecheck) |

## Build

```bash
docker build -t mango-dashboard-test:local .
docker build --build-arg DASHBOARD_TAG=v2.100.0 -t mango-dashboard:v2.100.0 .
```

Build args: `DASHBOARD_TAG` (default `v2.100.0`), `IRONRDP_TAG` (RDP client
artefacts, default `v0.0.2`), `NODE_IMAGE`, `RUNTIME_IMAGE`.

The Dockerfile is deliberately classic-builder compatible (no BuildKit-only
features), so it builds on plain Docker Desktop as well as buildx. The build
fails loudly — never silently — if the upstream tree drifts from what the
patcher expects, if the AGPLv3 licence is missing, or if the compliance
artefacts are not in place.

## Run

```bash
docker run --rm -p 8080:80 \
  -e NETBIRD_MGMT_API_ENDPOINT=https://mgmt.example.com:443 \
  -e AUTH_CLIENT_ID=... -e AUTH_AUDIENCE=... -e AUTH_SUPPORTED_SCOPES=... \
  mango-dashboard-test:local
```

Without `AUTH_*` the app renders its "Unauthenticated" error view — expected for
a bare container, and a useful smoke test (it is also where the AGPL notice
first becomes visible).

## Verify

```bash
docker run --rm -d --name mango-verify -p 127.0.0.1::80 mango-dashboard-test:local
docker port mango-verify 80                     # -> 127.0.0.1:NNNNN
python3 tools/verify-mango-image.py http://127.0.0.1:NNNNN
./verify-mango-image.sh mango-dashboard-test:local     # spawns + tears down its own container
docker stop mango-verify
```

Checks performed (all currently passing):

1. `<title>MANGO VPN Admin</title>` in the served HTML.
2. Compiled CSS contains `#68bb45`, `#86c341`, `#4e9f36` and **no** `#f68330`.
3. `/mango-dashboard-source.tar.gz` and `/downloads/mango-dashboard-source.tar.gz`
   return 200 and are valid gzip tarballs (≈19 MB, 3557 entries) containing
   `LICENSE`, `MANGO-MODIFICATIONS.md`, the patched source and `mango-brand/`,
   with `node_modules` and `.git` excluded.
4. The AGPL source offer is in the live DOM (client-rendered) and the runtime
   env contract (`init_react_envs.sh`, nginx config validity) is intact.
5. `_probe/check-image-assets.py` byte-compares the served logo/favicon assets
   against `assets/`.

## Customise without touching the patch script

Drop any of `logo-full.svg`, `logo-full-light.svg`, `logo-mark.svg`,
`favicon.ico`, `apple-icon.png` into `brand-override/` and rebuild — the script
resolves each file individually and falls back to `assets/` for the rest.

Colour lives in `src/app/globals.css` (`@theme`): the `netbird-50…950` ramp is
rewritten to the Mango leaf-green ramp, so every existing
`text-netbird-*/bg-netbird-*` utility picks it up. Palette: light leaf
`#86C341`, primary `#68BB45`, deep `#4E9F36`, charcoal `#231F20`, tech teal
`#14B8A6`.

Note on file names: `logo-full.svg` carries **light** glyphs and is shown in dark
theme; `logo-full-light.svg` carries **dark** glyphs and is shown in light
theme. That is upstream's own `netbird-full.svg` / `netbird-full-light.svg`
semantics, preserved deliberately so the theme toggle keeps working.

## AGPLv3

The dashboard is AGPLv3 (see upstream `LICENSE`, shipped unchanged). This build
is a modified version: the modifications are listed in `MANGO-MODIFICATIONS.md`
(generated at build time), the full patched source is offered at
`/mango-dashboard-source.tar.gz`, and the same offer is a link on every page.
No `netbird-server` or `netbirdio/dashboard` code is vendored, forked or
silently re-licensed. NetBird® is a trademark of NetBird GmbH; this build is not
affiliated with or endorsed by NetBird GmbH.
