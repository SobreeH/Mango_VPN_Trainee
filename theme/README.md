# MANGO VPN — Shared Theme & Design Tokens (`theme/`)

Owned by **Track A (Rain / `@Muhammadfarid09`)** per [ADR-0003](../docs/adr/0003-open-source-vpn-foundation.md) and [contracts/netbird-integration.md](../contracts/netbird-integration.md).

Aligned with the official **Mango Consultant** visual identity (`mangoconsultant.com`):
- **Leaf Green**: `#86C341` → `#68BB45` → `#4E9F36`
- **Wordmark Charcoal**: `#231F20`
- **Tech Teal Accent**: `#14B8A6`

This directory provides a single visual identity shared across:
1. **Admin Dashboard** (`http://admin.mango.localhost:8080/`) — unmodified `netbirdio/dashboard` styled via Nginx `sub_filter` injecting `<link rel="stylesheet" href="/mango-theme/theme.css">`.
2. **Companion Portal** (`http://portal.mango.localhost:8080/`) — Next.js App Router application in `apps/companion/`.

---

## Files

| File | Purpose |
| :--- | :--- |
| `tokens.css` | Canonical CSS custom properties for Mango Consultant Leaf Green brand colors, light/dark surfaces, VPN status colors, typography (`th`/`en` system stack), spacing, radii, shadows, and motion. |
| `theme.css` | External CSS overlay for the unmodified NetBird **Admin Dashboard**. Imports `/mango-theme/tokens.css` and references `/mango-theme/logo.svg` strictly from `'self'`. |
| `logo.svg` | Vector Mango Consultant logo (zero external references). |
| `logo.png` | Official cropped Mango Consultant PNG logo asset. |

---

## Design Token Reference (`tokens.css`)

### Brand & Accent
- `--mango-brand-50` … `--mango-brand-900` — Mango Consultant Leaf Green palette (`#86C341` / `#68BB45` / `#4E9F36`)
- `--mango-charcoal` (`#231F20`), `--mango-teal-400` … `--mango-teal-600` (`#14B8A6`)
- `--mango-primary`, `--mango-primary-hover`, `--mango-primary-active`, `--mango-primary-subtle`, `--mango-primary-contrast`

### Surfaces & Text (Light + Dark)
- `--mango-bg-canvas`, `--mango-bg-surface`, `--mango-bg-elevated`
- `--mango-border-subtle`, `--mango-border-strong`
- `--mango-text-primary`, `--mango-text-secondary`, `--mango-text-muted`
- Dark mode automatically activates on `:root.dark` or `[data-theme="dark"]`.

### VPN Status Semantics (`Device`, `VPN Peer`, `VPN Session`)
- `--mango-status-connected` / `--mango-status-connected-bg` — Active tunnel / connected `Device` (`--mango-brand-500`)
- `--mango-status-warning` / `--mango-status-warning-bg` — Expiring `VPN Session` / MFA re-auth needed
- `--mango-status-disconnected` / `--mango-status-disconnected-bg` — Disconnected / blocked `Device`
- `--mango-status-info` / `--mango-status-info-bg` — Informational notices (`--mango-teal-500`)

### Typography, Spacing, Radii & Motion
- `--mango-font-sans` (Thai + English system font stack), `--mango-font-mono` (for `VPN Peer` IPs & CIDRs)
- `--mango-text-xs` … `--mango-text-3xl`
- `--mango-leading-tight`, `--mango-leading-normal`, `--mango-leading-relaxed`
- `--mango-space-1` … `--mango-space-12`
- `--mango-radius-sm`, `--mango-radius-md`, `--mango-radius-lg`, `--mango-radius-xl`, `--mango-radius-full`
- `--mango-shadow-sm`, `--mango-shadow-md`, `--mango-shadow-lg`, `--mango-focus-ring`
- `--mango-transition-fast`, `--mango-transition-base`

---

## Reusing in `apps/companion/` (Companion Portal)

1. Import `theme/tokens.css` in the root stylesheet (e.g., `apps/companion/src/app/globals.css`) or copy/reference it via Next.js static asset bundling:
   ```css
   @import "../../../../theme/tokens.css";
   ```
2. Reference the tokens directly in Tailwind CSS v4 `@theme` blocks or standard CSS rules:
   ```css
   .vpn-status-connected {
     color: var(--mango-status-connected);
     background-color: var(--mango-status-connected-bg);
     border-radius: var(--mango-radius-full);
   }
   ```
3. Use `theme/logo.png` or `theme/logo.svg` in the **Companion Portal** header so both portals display the exact same company brand mark.

---

## Guardrails

- **CSP (`'self'`)**: Never add external CDN URLs (`https://fonts.googleapis.com`, etc.) to `tokens.css` or `theme.css`. NetBird's `Content-Security-Policy` allows `style-src 'self' 'unsafe-inline'; img-src * data:; font-src 'self';`, and Phase 2 GNS3 labs run offline.
- **AGPLv3**: Never copy, fork, or modify `netbirdio/dashboard` source code. Keep `theme.css` strictly an external stylesheet overlay and preserve all NetBird copyright and license notices.
