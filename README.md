# Mount Hood — User Journey Audit

Playwright-driven crawl of **`https://fox.tenfore.golf/mounthood/`** that documents the
product's user journey, surfaces edge cases / dead ends / bugs, and renders an
interactive **HTML journey map**.

## 🌐 Live dashboard
Published via GitHub Pages from [`docs/`](docs/): **https://jg-tenfore.github.io/fox-userflow-audit/**
(full-resolution screenshots). A fully self-contained single-file version is also at
[`docs/artifact.html`](docs/artifact.html).

Rebuild the site after a fresh crawl with: `npm run audit && npm run site` (then copy
`output/raw/screenshots/*` → `docs/screenshots/`).

## What the target is (recon)
- **Nuxt 3 SPA** (Vue), client-rendered — only a real browser sees the journey.
- Backend API: `https://swan.tenfore.golf/api` (API 4xx/5xx = our richest bug signal).
- Auth: Google + Apple Sign-In (and email/password) → the product is behind a login.
- Payments: CardConnect/Bolt + Clover → a real checkout/charge flow exists.
- **reCAPTCHA v2 + v3** present → bot detection actively fights headless crawlers.
- PostHog analytics installed (a second, complementary funnel data source if wanted).

## Decisions in force
| Decision | Choice |
|---|---|
| Visualization | Self-contained interactive **HTML dashboard** (this folder, no external auth) |
| Login | **One-time manual login** by you → session persisted, reused for crawling |
| Environment | **Production** (`fox.tenfore.golf/mounthood`) |
| Action policy | **Observe-only** — explore everything, never submit a booking or charge a card |

### Safety guardrails (because we're on production)
- Headed browser reusing **your** logged-in session → looks human, not headless.
- Single-threaded with human-like throttling (avoids reCAPTCHA / rate-limit trips).
- A **blocklist** (`neverClickPatterns` in `config/crawl.config.json`) prevents the
  crawler from ever clicking Pay / Checkout / Confirm / Book / Reserve / Delete /
  Sign-out controls. Form submission is disabled. Such controls are *recorded* as
  "guarded" edges so the map still shows where they lead, without triggering them.

## Setup (once)
```bash
npm install            # installs playwright
npm run browsers       # installs the Chromium binary
```

## Run the audit
```bash
npm run login          # 1. opens a browser — YOU log in, press ENTER to save session
npm run crawl          # 2. walks the product (resumable; re-run to continue past the cap)
npm run analyze        # 3. builds the journey graph + audit report
npm run dashboard      # 4. renders output/dashboard/index.html
npm run open           # opens the dashboard

# steps 2–4 in one go after login:
npm run audit && npm run open
```

## Layout
```
config/crawl.config.json   scope, caps, throttle, guardrails  ← tune this
auth/storageState.json     your saved session (gitignored, never committed)
scripts/01-login.mjs       manual login → persist session
scripts/02-crawl.mjs       guarded BFS crawl + capture
scripts/03-analyze.mjs     raw capture → journey-graph.json + audit
scripts/04-build-dashboard.mjs   journey-graph.json → interactive HTML
output/raw/                per-page json + screenshots (gitignored)
output/journey-graph.json  nodes + edges + flows + issues
output/dashboard/index.html the interactive map
```

## What gets captured per page
URL, title/H1, full-page screenshot, console errors, uncaught JS exceptions,
failed/4xx/5xx network responses (API failures flagged hard), interactive-element
inventory (links/buttons/forms/fields), load timing, and detected SPA error pages.

## Issue taxonomy (audit)
`crawl-crash`, `error-page`, `http-error`, `api-failure`, `js-exception`,
`console-error`, `dead-end`, `unreachable-link`, `orphan`, `slow-load`,
`missing-title`, `network-error` — each tagged high / medium / low.

## Tuning knobs (`config/crawl.config.json`)
- `maxPages` / `maxDepth` — how far to go (start small, raise once it looks right).
- `pathPrefix` — keeps the crawl under `/mounthood`. Widen to map sibling tenants.
- `throttle` — pacing; raise if you see reCAPTCHA challenges.
- `probeForms` — **off** by default; turn on later to test form validation (submit
  still blocked) once you've reviewed the first read-only pass.

## Known limits (v1)
- Route discovery is `goto`-based, so pure client-side states reachable only by
  clicking a button/opening a modal aren't auto-expanded yet (phase 2: safe-click
  exploration). Guarded controls are inventoried but not followed.
- reCAPTCHA may still challenge mid-crawl; if so, the headed window lets you solve
  it, and the crawl continues.
