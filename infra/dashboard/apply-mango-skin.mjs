#!/usr/bin/env node
/**
 * apply-mango-skin.mjs — the actual source surgery behind apply-mango-skin.sh.
 *
 * Every edit is exact-match and asserted, so a drift in the upstream tree makes
 * the build fail loudly instead of shipping a half-branded dashboard. The file
 * list and palette are the single source of truth for MANGO-MODIFICATIONS.md.
 */
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, basename } from "node:path";

// ---------------------------------------------------------------------------
// palette — Mango Consultant leaf green
// ---------------------------------------------------------------------------
const RAMP = {
  50: "#f4fbef",
  100: "#e6f6dc",
  150: "#d6efc7",
  200: "#c3e7af",
  300: "#a6d98c",
  400: "#86c341", // light leaf
  500: "#68bb45", // primary
  600: "#4e9f36", // hover / deep
  700: "#3e7f2c",
  800: "#346828",
  900: "#2b5622",
  950: "#152f10",
};
const PRIMARY = RAMP[500];
const CHARCOAL = "#231f20";
const TEAL = "#14b8a6";

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
}
const target = args.get("target");
const title = args.get("title") || "MANGO VPN Admin";
if (!target) {
  console.error("apply-mango-skin.mjs: --target is required");
  process.exit(1);
}

const modified = [];
const created = [];
const SKIN_MARKER = "MANGO VPN Admin";

const log = (msg) => console.log(`  ${msg}`);

function read(rel) {
  const p = join(target, rel);
  if (!existsSync(p)) fail(`expected file is missing: ${rel}`);
  return readFileSync(p, "utf8");
}

function write(rel, content) {
  const p = join(target, rel);
  if (!existsSync(p)) created.push(rel);
  else modified.push(rel);
  writeFileSync(p, content, "utf8");
}

function fail(msg) {
  console.error(`apply-mango-skin: ${msg}`);
  process.exit(1);
}

function replaceOnce(rel, pattern, replacement, label) {
  const before = read(rel);
  const matches = before.match(new RegExp(pattern, "g")) || [];
  if (matches.length !== 1) {
    fail(
      `${label}: expected exactly 1 match in ${rel}, found ${matches.length}. ` +
        `Upstream layout changed?`,
    );
  }
  const after = before.replace(new RegExp(pattern), replacement);
  if (after === before) fail(`${label}: replacement was a no-op in ${rel}`);
  write(rel, after);
}

function expectContains(rel, needle, label) {
  if (!read(rel).includes(needle)) fail(`${label}: ${rel} does not contain ${needle}`);
}

function copyInto(rel, src, label) {
  if (!existsSync(src)) fail(`${label}: source asset not found: ${src}`);
  const dest = join(target, rel);
  if (existsSync(dest)) modified.push(rel);
  else created.push(rel);
  copyFileSync(src, dest);
}

// ---------------------------------------------------------------------------
// 0. sanity: this really is the AGPLv3 dashboard
// ---------------------------------------------------------------------------
const license = read("LICENSE");
if (!license.includes("GNU AFFERO GENERAL PUBLIC LICENSE")) {
  fail("upstream LICENSE is not the GNU AGPLv3 — refusing to rebrand blindly");
}
const pkg = JSON.parse(read("package.json"));
const upstreamTag = execFileSync("git", ["-C", target, "describe", "--tags", "--always"], {
  encoding: "utf8",
}).trim();
let upstreamCommit = "";
try {
  upstreamCommit = execFileSync("git", ["-C", target, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
} catch {
  upstreamCommit = "unknown";
}

// ---------------------------------------------------------------------------
// 1. document title
// ---------------------------------------------------------------------------
replaceOnce(
  "src/utils/meta.ts",
  'export const globalMetaTitle = "NetBird Dashboard";',
  `export const globalMetaTitle = "${title}";`,
  "meta.ts title",
);
log(`title -> ${title}`);

replaceOnce(
  "src/app/layout.tsx",
  'description:\\s*\\n\\s*"NetBird combines a configuration-free peer-to-peer private network and a centralized access control system in a single open-source platform",',
  `description:\n    "MANGO VPN Admin — the management dashboard for the MANGO VPN network: devices, VPN peers, policies and audit events.",`,
  "layout.tsx description",
);
log("metadata description -> MANGO VPN");

// ---------------------------------------------------------------------------
// 2. colour ramp (Tailwind v4 @theme tokens; this tag has no tailwind.config.ts)
// ---------------------------------------------------------------------------
const rampLines = Object.entries(RAMP)
  .map(([stop, hex]) => `  --color-netbird-${stop}: ${hex};`)
  .join("\n");
const mangoLines = Object.entries(RAMP)
  .map(([stop, hex]) => `  --color-mango-${stop}: ${hex};`)
  .join("\n");
replaceOnce(
  "src/app/globals.css",
  "  --color-netbird-50: #fff6ed;[\\s\\S]*?  --color-netbird: #f68330;",
  `${rampLines}
  --color-netbird: ${PRIMARY};
  --color-netbird-ink: ${CHARCOAL};
  --color-mango-teal: ${TEAL};
${mangoLines}`,
  "globals.css netbird ramp",
);
log(`netbird ramp -> Mango leaf green (primary ${PRIMARY})`);

// a stray hard-coded brand colour in the avatar fallback path
replaceOnce(
  "src/utils/helpers.ts",
  'if \\(!str\\) return "#f68330";\\n  if \\(str\\.includes\\("System"\\)\\) return "#808080";\\n  if \\(str\\.toLowerCase\\(\\)\\.startsWith\\("netbird"\\)\\) return "#f68330";',
  `if (!str) return "${PRIMARY}";
  if (str.includes("System")) return "#808080";
  if (str.toLowerCase().startsWith("netbird")) return "${PRIMARY}";
  if (str.toLowerCase().startsWith("mango")) return "${PRIMARY}";`,
  "helpers.ts avatar fallback",
);
replaceOnce(
  "src/utils/avatar.test.ts",
  '"#808080", "#9c9c9c", "#f68330"',
  `"#808080", "#9c9c9c", "${PRIMARY}"`,
  "avatar.test.ts fixture",
);
replaceOnce(
  "src/utils/avatar.test.ts",
  '"System",\\n      "NetBird",',
  `"System",
      "NetBird",
      "MANGO",`,
  "avatar.test.ts fixture names",
);
log("avatar fallback -> Mango green");

// ---------------------------------------------------------------------------
// 3. logo assets
// ---------------------------------------------------------------------------
copyInto("src/assets/netbird.svg", args.get("logo-mark"), "logo mark");
copyInto("src/assets/netbird-full.svg", args.get("logo-full"), "logo wordmark (dark bg)");
copyInto(
  "src/assets/netbird-full-light.svg",
  args.get("logo-full-light"),
  "logo wordmark (light bg)",
);
copyInto("src/app/favicon.ico", args.get("favicon"), "favicon");
copyInto("src/app/apple-icon.png", args.get("apple-icon"), "apple icon");
log("logo + icon assets replaced");

// ---------------------------------------------------------------------------
// 4. NetBirdLogo.tsx — same props/sizing contract, new lockup
// ---------------------------------------------------------------------------
write(
  "src/components/NetBirdLogo.tsx",
  `import { cn } from "@utils/helpers";
import Image from "next/image";
import * as React from "react";
import NetBirdLogoMark from "@/assets/netbird.svg";
import NetBirdLogoFull from "@/assets/netbird-full.svg";
import NetBirdLogoFullLight from "@/assets/netbird-full-light.svg";

type Props = {
  size?: "default" | "large";
  mobile?: boolean;
};

const sizes = {
  default: {
    desktop: 20,
    mobile: 26,
  },
  large: {
    desktop: 24,
    mobile: 32,
  },
};

/**
 * MANGO VPN brand lockup.
 *
 * Props, breakpoints and the rendered heights are unchanged from upstream, so
 * the mark drops into the header (and the mobile nav) at exactly the size the
 * layout expects: the wordmark carries the product name, the leaf mark stands
 * in below the md breakpoint. Both wordmark files are swapped by theme — the
 * dark-text variant on light backgrounds, the light-text variant on dark.
 */
export const NetBirdLogo = ({ size = "default", mobile = true }: Props) => {
  return (
    <>
      <span className={cn("relative", mobile && "hidden md:block")}>
        <Image
          src={NetBirdLogoFullLight}
          height={sizes[size].desktop}
          alt={"${title}"}
          className={"block dark:hidden"}
        />
        <Image
          src={NetBirdLogoFull}
          height={sizes[size].desktop}
          alt={"${title}"}
          className={"hidden dark:block"}
        />
      </span>
      {mobile && (
        <Image
          src={NetBirdLogoMark}
          width={sizes[size].mobile}
          height={sizes[size].mobile}
          alt={"${title}"}
          className={cn("md:hidden ml-4")}
        />
      )}
    </>
  );
};
`,
);
log("NetBirdLogo.tsx -> MANGO lockup");

replaceOnce(
  "src/assets/icons/NetBirdIcon.tsx",
  'alt=\\{"Netbird Icon"\\}',
  `alt={"${title} mark"}`,
  "NetBirdIcon.tsx alt text",
);

// ---------------------------------------------------------------------------
// 5. AGPLv3 §13 Corresponding Source offer, on every page
// ---------------------------------------------------------------------------
const noticeRel = "src/components/MangoComplianceNotice.tsx";
write(
  noticeRel,
  `import * as React from "react";

export const MANGO_SOURCE_FILE = "mango-dashboard-source.tar.gz";
export const MANGO_SOURCE_URL = \`/downloads/\${MANGO_SOURCE_FILE}\`;

/**
 * AGPLv3 Sections 5d & 13: every user who interacts with this build over a
 * network must be offered its Corresponding Source. This is that offer — one
 * unobtrusive fixed link, present on every route, that downloads the patched
 * source tree (LICENSE + MANGO-MODIFICATIONS.md + the brand script included).
 *
 * NetBird GmbH's copyright notice lives in that tarball and in the footer text
 * below; the upstream project is credited, not hidden.
 */
const MangoComplianceNotice = () => {
  return (
    <div
      data-mango-agpl-notice
      className={
        "pointer-events-none fixed bottom-0 left-0 right-0 z-40 flex justify-end px-2 pb-1 print:hidden"
      }
    >
      <a
        href={MANGO_SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
        title={
          "AGPLv3 Section 13: download the Corresponding Source of this build of the " +
          "NetBird dashboard (MANGO VPN modifications included)."
        }
        className={
          "pointer-events-auto max-w-full truncate rounded-md border border-nb-gray-800 bg-nb-gray-925/80 px-2 py-0.5 text-[10px] leading-4 text-nb-gray-500 no-underline backdrop-blur-sm transition-colors hover:border-netbird-600 hover:text-netbird-300 focus-visible:text-netbird-300"
        }
      >
        MANGO VPN Admin • Powered by NetBird OSS (AGPLv3 Source)
      </a>
    </div>
  );
};

export default MangoComplianceNotice;
`,
);
log(`${noticeRel} created`);

replaceOnce(
  "src/layouts/AppLayout.tsx",
  'import { useSignupSource } from "@/hooks/useSignupSource";',
  `import { useSignupSource } from "@/hooks/useSignupSource";
import MangoComplianceNotice from "@/components/MangoComplianceNotice";`,
  "AppLayout.tsx import",
);
replaceOnce(
  "src/layouts/AppLayout.tsx",
  "            <NavigationEvents />\\n            <DisableDarkReader />",
  `            <NavigationEvents />
            <DisableDarkReader />
            {/* AGPLv3 Section 13: Corresponding Source offer, every route. */}
            <MangoComplianceNotice />`,
  "AppLayout.tsx mount",
);
log("AppLayout.tsx mounts the AGPL source notice");

// ---------------------------------------------------------------------------
// 6. nginx: serve the Corresponding Source tarball
// ---------------------------------------------------------------------------
const confRel = "docker/default.conf";
const confAnchor = "    location / {\n      try_files $uri $uri.html $uri/ =404;";
const sourceLocations = `    # AGPLv3 Section 13: Corresponding Source of this build. Both the
    # canonical name and /downloads/<file> (what the footer link uses) resolve
    # to the tarball baked in at /usr/share/nginx/html by the Dockerfile.
    location = /downloads/mango-dashboard-source.tar.gz {
        alias /usr/share/nginx/html/mango-dashboard-source.tar.gz;
        default_type application/gzip;
        add_header Content-Disposition "attachment; filename=\\"mango-dashboard-source.tar.gz\\"" always;
        add_header Cache-Control "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0" always;
        add_header X-Content-Type-Options "nosniff" always;
    }

    location = /mango-dashboard-source.tar.gz {
        root /usr/share/nginx/html;
        default_type application/gzip;
        add_header Content-Disposition "attachment; filename=\\"mango-dashboard-source.tar.gz\\"" always;
        add_header Cache-Control "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0" always;
        add_header X-Content-Type-Options "nosniff" always;
    }

`;
const conf = read(confRel);
if (!conf.includes(confAnchor)) {
  fail("docker/default.conf: could not find the `location /` block to anchor the source route");
}
write(confRel, conf.replace(confAnchor, `${sourceLocations}${confAnchor}`));
if (!read(confRel).includes("location = /downloads/mango-dashboard-source.tar.gz")) {
  fail("docker/default.conf: failed to inject the source-download locations");
}
log("docker/default.conf serves /mango-dashboard-source.tar.gz (+/downloads/)");

// ---------------------------------------------------------------------------
// 6b. header theme switcher (Light / Dark / System) — mounted in Header.tsx
// ---------------------------------------------------------------------------
const themeToggleRel = "src/components/MangoThemeToggle.tsx";
write(
  themeToggleRel,
  `"use client";

import { cn } from "@utils/helpers";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { type Theme, useTheme } from "@/contexts/ThemeProvider";

const OPTIONS: {
  value: Theme;
  label: string;
  icon: typeof SunIcon;
}[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
];

/**
 * Compact one-click Light / Dark / System switcher for the header bar.
 * Each button carries aria-label "<Label> theme" and aria-pressed; the MANGO
 * theme stylesheet (theme/theme.css) keys its active state on exactly those.
 */
export default function MangoThemeToggle() {
  const { theme, setTheme } = useTheme();

  return (
    <div
      role={"group"}
      aria-label={"Theme"}
      className={
        "flex items-center gap-0.5 rounded-md border border-nb-gray-800 bg-nb-gray-930 p-0.5"
      }
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type={"button"}
          title={\`\${label} theme\`}
          aria-label={\`\${label} theme\`}
          aria-pressed={theme === value}
          onClick={() => setTheme(value)}
          className={cn(
            "p-1.5 rounded transition-colors",
            theme === value
              ? "bg-nb-gray-800 text-nb-gray-100"
              : "text-nb-gray-400 hover:text-nb-gray-100",
          )}
        >
          <Icon size={14} />
        </button>
      ))}
    </div>
  );
}
`,
);
log(`${themeToggleRel} created`);

replaceOnce(
  "src/layouts/Header.tsx",
  'import HelpAndSupportButton from "@components/ui/HelpAndSupportButton";',
  `import HelpAndSupportButton from "@components/ui/HelpAndSupportButton";
import MangoThemeToggle from "@components/MangoThemeToggle";`,
  "Header.tsx import",
);
replaceOnce(
  "src/layouts/Header.tsx",
  "<HelpAndSupportButton />",
  `<HelpAndSupportButton />
            <MangoThemeToggle />`,
  "Header.tsx mount",
);

// The profile trigger's "New: Light Mode" badge is an upstream launch promo;
// the theme switcher above replaces it. Drop the Badge import only when the
// trigger was its last user.
const udRel = "src/components/ui/UserDropdown.tsx";
replaceOnce(
  udRel,
  '\\n\\s*<Badge variant=\\{"blueDark"\\}>New: Light Mode</Badge>',
  "",
  "UserDropdown trigger badge",
);
replaceOnce(
  udRel,
  'aria-label=\\{"New: Light Mode - profile and theme settings"\\}',
  'aria-label={"Profile and account settings"}',
  "UserDropdown aria-label",
);
if (!/\bBadge\b/.test(read(udRel).replace('import Badge from "@components/Badge";\n', ""))) {
  replaceOnce(
    udRel,
    'import Badge from "@components/Badge";\\n',
    "",
    "UserDropdown Badge import",
  );
  log("UserDropdown.tsx: unused Badge import removed");
}
log("Header.tsx mounts MangoThemeToggle; UserDropdown.tsx promo badge removed");

// ---------------------------------------------------------------------------
// 6c. empty-state headings ("Get Started with NetBird" -> "Get Started with MANGO VPN")
// ---------------------------------------------------------------------------
replaceOnce(
  "src/components/NoPeersGettingStarted.tsx",
  'title=\\{"Get Started with NetBird"\\}',
  'title={"Get Started with MANGO VPN"}',
  "NoPeersGettingStarted.tsx title",
);
replaceOnce(
  "src/modules/activity/ActivityTable.tsx",
  'title=\\{"Get Started with NetBird"\\}',
  'title={"Get Started with MANGO VPN"}',
  "ActivityTable.tsx title",
);
replaceOnce(
  "src/app/(dashboard)/peers/Peers.stories.tsx",
  'await text\\("Get Started with NetBird"\\);',
  'await text("Get Started with MANGO VPN");',
  "Peers.stories.tsx empty-state assertion",
);
log('empty-state headings -> "Get Started with MANGO VPN"');

// ---------------------------------------------------------------------------
// 7. modification notice (ships in the tarball and on the web root)
// ---------------------------------------------------------------------------
const changed = [...new Set([...modified, ...created])].sort();
const notice = `# MANGO VPN Admin — modifications to the NetBird dashboard

This build is a **modified** version of the NetBird dashboard.

- Upstream project: https://github.com/netbirdio/dashboard
- Upstream tag: \`${upstreamTag}\`
- Upstream commit: \`${upstreamCommit}\`
- Modifications applied by: MANGO (Mango Consultant)
- Skin script: \`mango-brand/apply-mango-skin.sh\` +
  \`mango-brand/apply-mango-skin.mjs\` (included in this source tree)
- Licence of the upstream work and of these modifications: **GNU Affero General
  Public License, version 3** — see \`LICENSE\`.

## AGPLv3 Sections 5d & 13 — Corresponding Source

The dashboard is served over a network, so its Corresponding Source must be
offered to every user who interacts with it. That offer is the link at the
bottom-right of every page:

    MANGO VPN Admin • Powered by NetBird OSS (AGPLv3 Source)

It points at \`/downloads/mango-dashboard-source.tar.gz\`, which is this tarball
(also reachable as \`/mango-dashboard-source.tar.gz\`). It contains the complete
patched source tree, this notice, and the upstream \`LICENSE\`.

## What was changed

Only presentation and the source-offer wiring; no NetBird protocol, API,
authentication or policy logic was touched.

${changed.map((f) => `- \`${f}\``).join("\n")}

## Brand palette

| Token | Hex | Use |
| --- | --- | --- |
| Leaf light | \`${RAMP[400]}\` | logo highlight, accents |
| Leaf primary | \`${RAMP[500]}\` | primary actions, links, focus |
| Leaf deep | \`${RAMP[600]}\` | hover, active, pressed |
| Charcoal | \`${CHARCOAL}\` | light-mode wordmark, text on green |
| Tech teal | \`${TEAL}\` | secondary accent |

The Tailwind \`netbird-*\` colour ramp (\`src/app/globals.css\`, \`@theme\`) is
remapped to this palette so every existing \`text-netbird-500\` /
\`bg-netbird-*\` utility resolves to Mango green.

## Attribution

NetBird® is a trademark of NetBird GmbH. This build is produced by MANGO and is
**not** affiliated with, sponsored by, or endorsed by NetBird GmbH. Upstream
copyright notices and the AGPLv3 licence text are preserved verbatim.
`;
write("MANGO-MODIFICATIONS.md", notice);
log("MANGO-MODIFICATIONS.md written");

// ---------------------------------------------------------------------------
// 8. verify the result
// ---------------------------------------------------------------------------
expectContains("src/utils/meta.ts", title, "verify title");
expectContains("src/app/globals.css", PRIMARY, "verify primary colour");
expectContains("src/app/globals.css", RAMP[400], "verify light leaf colour");
expectContains("src/app/globals.css", RAMP[600], "verify deep colour");
expectContains(noticeRel, "AGPLv3 Source", "verify notice");
expectContains("src/layouts/AppLayout.tsx", "<MangoComplianceNotice />", "verify mount");
expectContains(confRel, "mango-dashboard-source.tar.gz", "verify nginx");
expectContains("src/layouts/Header.tsx", "<MangoThemeToggle />", "verify theme toggle mount");
expectContains(themeToggleRel, "export default function MangoThemeToggle", "verify theme toggle component");
if (read(udRel).includes("New: Light Mode")) {
  fail("verify: upstream 'New: Light Mode' promo survived in UserDropdown.tsx");
}
expectContains(
  "src/components/NoPeersGettingStarted.tsx",
  "Get Started with MANGO VPN",
  "verify NoPeersGettingStarted title",
);
expectContains(
  "src/modules/activity/ActivityTable.tsx",
  "Get Started with MANGO VPN",
  "verify ActivityTable title",
);
expectContains(
  "src/app/(dashboard)/peers/Peers.stories.tsx",
  "Get Started with MANGO VPN",
  "verify Peers.stories text",
);
if (read("src/components/NoPeersGettingStarted.tsx").includes("Get Started with NetBird")) {
  fail("verify: 'Get Started with NetBird' survived in NoPeersGettingStarted.tsx");
}
if (read("src/modules/activity/ActivityTable.tsx").includes("Get Started with NetBird")) {
  fail("verify: 'Get Started with NetBird' survived in ActivityTable.tsx");
}
statSync(join(target, themeToggleRel));

const css = read("src/app/globals.css");
if (css.includes("#f68330")) fail("verify: NetBird orange #f68330 survived in globals.css");
if (read("src/utils/helpers.ts").includes("#f68330")) {
  fail("verify: NetBird orange survived in helpers.ts");
}
for (const asset of [
  "src/assets/netbird.svg",
  "src/assets/netbird-full.svg",
  "src/assets/netbird-full-light.svg",
  "src/app/favicon.ico",
  "src/app/apple-icon.png",
]) {
  const size = statSync(join(target, asset)).size;
  if (size < 200) fail(`verify: ${asset} looks empty (${size} bytes)`);
}

console.log(`  ${changed.length} files changed, ${created.length} created`);
console.log(`apply-mango-skin.mjs: OK (${basename(target)}) — ${SKIN_MARKER}`);