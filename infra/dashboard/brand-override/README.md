# Brand override drop-in

Anything placed in this directory replaces the matching built-in asset in
`../assets/`. The skin script resolves **each file individually**, so you only
need to drop in the files you actually want to change.

| File | Used for | Recommended form |
| --- | --- | --- |
| `logo-full.svg` | wordmark + mark, **dark** UI (light-coloured text) | SVG, aspect ≈ 6:1, height-normalised |
| `logo-full-light.svg` | wordmark + mark, **light** UI (dark text) | SVG, same geometry as above |
| `logo-mark.svg` | square leaf mark below the `md` breakpoint | SVG, 1:1, `viewBox="0 0 32 32"` |
| `favicon.ico` | `src/app/favicon.ico` | ICO with 16/32/48/64 px frames |
| `apple-icon.png` | `src/app/apple-icon.png` | PNG, 180×180, opaque background |

The script fails loudly if a file is neither overridden here nor present in
`../assets/`, so a typo can never silently ship the wrong logo.

Rebuild the built-in assets (Mark, wordmark, favicon, apple icon) deterministically:

```bash
python3 tools/generate-brand-assets.py
```

That script converts "MANGO VPN" to outlines by parsing the Inter font bundled in
the dashboard, so the SVGs carry no font dependency.