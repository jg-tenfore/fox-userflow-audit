/**
 * 02-crawl.mjs — Click-driven state-machine explorer for the Mount Hood SPA.
 *
 * The product is a SINGLE-URL Nuxt SPA: the address bar never changes, nav clicks
 * swap content in place. So we can't follow links — we drive the UI. From the home
 * state we visit each top-nav section, then within each section we click safe
 * sub-controls (date picker, players, filters, account menu, etc.) to reveal
 * sub-states. States are identified by a content SIGNATURE (heading + control set),
 * not URL. To revisit a state cleanly we reload the base and replay the click path.
 *
 * Per state we capture: a full-page screenshot, title/H1, console errors, uncaught JS
 * exceptions, failed/4xx/5xx network responses (API failures flagged), interactive
 * inventory, and a synthetic path label ("Home › Tee Times › Date picker").
 *
 * SAFETY (observe-only, production): an interstitial modal is auto-dismissed; controls
 * whose label matches neverClickPatterns (Book/Pay/Confirm/Reserve/Delete/Sign-out…)
 * are RECORDED as guarded but never clicked; forms are never submitted. Headed +
 * slow-motion + human-like throttle so it reuses your trusted session politely.
 *
 * Resumable-ish: nodes are saved incrementally to output/raw/nodes.json.
 */
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const cfg = JSON.parse(readFileSync(resolve(root, 'config/crawl.config.json'), 'utf8'));

const RAW = resolve(root, 'output/raw');
const SHOTS = resolve(RAW, 'screenshots');
const NODES_FILE = resolve(RAW, 'nodes.json');
const profileDir = resolve(root, 'auth/profile');
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = () => cfg.throttle.minMs + Math.random() * (cfg.throttle.maxMs - cfg.throttle.minMs);
const rxAny = (p) => new RegExp(p.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
const NEVER = rxAny(cfg.neverClickPatterns);
const IGNORE_CONSOLE = cfg.ignoreConsolePatterns?.length ? rxAny(cfg.ignoreConsolePatterns) : null;
const norm = (s) => (s || '').trim().replace(/\s+/g, ' ');
const hash = (s) => 'p_' + createHash('sha1').update(s).digest('hex').slice(0, 16);

if (!existsSync(profileDir)) {
  console.error('✗ No session profile found. Run `npm run login` first.');
  process.exit(1);
}

// ---- per-state error buckets (attached once, cleared per action) ---------
const bucket = { console: [], page: [], net: [] };
const resetBucket = () => { bucket.console = []; bucket.page = []; bucket.net = []; };

const context = await chromium.launchPersistentContext(profileDir, {
  headless: !cfg.headed,
  slowMo: cfg.slowMoMs || 0,
  viewport: { width: 1440, height: 1000 },
});
const page = context.pages()[0] || (await context.newPage());

page.on('console', (m) => {
  if (m.type() !== 'error' && m.type() !== 'warning') return;
  const t = m.text();
  if (IGNORE_CONSOLE && IGNORE_CONSOLE.test(t)) return;
  bucket.console.push({ type: m.type(), text: t.slice(0, 400) });
});
page.on('pageerror', (e) => bucket.page.push(String(e).slice(0, 400)));
page.on('response', (r) => {
  const s = r.status();
  if (s >= 400) bucket.net.push({ url: r.url().slice(0, 280), status: s, isApi: cfg.apiHosts?.some((h) => r.url().includes(h)) || false });
});
page.on('requestfailed', (req) => {
  const u = req.url();
  // recaptcha aborts are expected noise; skip them
  if (/recaptcha|gstatic|google\.com\/recaptcha/.test(u)) return;
  bucket.net.push({ url: u.slice(0, 280), status: 'failed', error: req.failure()?.errorText });
});

// ---- helpers -------------------------------------------------------------
async function dismissModals() {
  for (const t of cfg.dismissModalTexts) {
    const b = page.locator(`button:has-text("${t}"), [role="button"]:has-text("${t}")`).first();
    if (await b.isVisible().catch(() => false)) {
      await b.click({ timeout: 2500 }).catch(() => {});
      await sleep(500);
    }
  }
}

async function settle() {
  // Cap the idle wait — analytics/reCAPTCHA keep connections open, so 'networkidle'
  // can otherwise stall for the full nav timeout on every state.
  await page.waitForLoadState('networkidle', { timeout: cfg.idleTimeoutMs || 3500 }).catch(() => {});
  await sleep(cfg.settleMs);
}

// Capture the rendered state: signature + inventory + clickable candidates.
async function inspect() {
  return page.evaluate(() => {
    const norm = (s) => (s || '').trim().replace(/\s+/g, ' ');
    const vw = window.innerWidth, vh = window.innerHeight;
    const isClickable = (el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'a' || tag === 'button') return true;
      const role = el.getAttribute('role');
      if (['button', 'tab', 'menuitem', 'link', 'option', 'switch'].includes(role)) return true;
      // div/span styled as interactive (pointer cursor) — keep only the OUTERMOST
      // such element (skip nested pointer children so a card counts once, not per span).
      if (getComputedStyle(el).cursor === 'pointer') {
        let p = el.parentElement;
        while (p) { if (getComputedStyle(p).cursor === 'pointer') return false; p = p.parentElement; }
        const t = norm(el.innerText);
        if (t && t.length <= 60 && el.querySelectorAll('a,button,[role="button"]').length === 0) return true;
      }
      return false;
    };
    const seen = new Set();
    const clickables = [...document.querySelectorAll('*')]
      .filter(isClickable)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { el, r, text: norm(el.innerText || el.getAttribute('aria-label') || el.title), tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '' };
      })
      .filter((c) => c.r.width > 0 && c.r.height > 0 && c.r.top < vh * 4 && getComputedStyle(c.el).visibility !== 'hidden')
      .filter((c) => { const k = c.text + '@' + Math.round(c.r.x) + ',' + Math.round(c.r.y); if (seen.has(k)) return false; seen.add(k); return true; })
      .map((c, i) => ({
        i,
        text: c.text,
        tag: c.tag,
        role: c.role,
        box: { x: Math.round(c.r.x + c.r.width / 2), y: Math.round(c.r.y + c.r.height / 2) },
        topRight: c.r.x + c.r.width > vw * 0.72 && c.r.y < 160,
      }))
      .filter((c) => c.text || c.topRight); // keep labelled controls + the icon-only top-right (account)
    const h1 = norm(document.querySelector('h1')?.innerText);
    const h2 = [...document.querySelectorAll('h2, h3')].map((h) => norm(h.innerText)).filter(Boolean).slice(0, 6);
    const bodyText = norm(document.body?.innerText).slice(0, 3000);
    const counts = {
      links: document.querySelectorAll('a').length,
      buttons: document.querySelectorAll('button, [role="button"]').length,
      forms: document.querySelectorAll('form').length,
      inputs: document.querySelectorAll('input, select, textarea').length,
    };
    const forms = [...document.querySelectorAll('form')].map((f) => ({
      inputs: [...f.querySelectorAll('input, select, textarea')].map((i) => ({
        name: i.getAttribute('name'), type: i.getAttribute('type') || i.tagName.toLowerCase(), required: i.hasAttribute('required'),
      })),
    }));
    return { h1, h2, bodyText, counts, forms, clickables };
  });
}

// Stable signature: heading + the SET of control labels (order/data-independent).
function signatureOf(info) {
  const labels = [...new Set(info.clickables.map((c) => c.text).filter(Boolean))].sort();
  return hash(JSON.stringify({ h1: info.h1, h2: info.h2.slice(0, 3), labels }));
}

const EMPTY_INFO = { h1: '', h2: [], bodyText: '', counts: {}, forms: [], clickables: [] };
// Resilient inspect: a click can trigger a navigation that destroys the execution
// context mid-evaluate (esp. OAuth provider redirects). Wait for the page to re-settle
// and retry once; fall back to an empty snapshot rather than crashing the whole run.
async function inspectSafe() {
  try { return await inspect(); }
  catch {
    await page.waitForLoadState('domcontentloaded', { timeout: cfg.idleTimeoutMs || 3500 }).catch(() => {});
    await sleep(600);
    try { return await inspect(); } catch { return { ...EMPTY_INFO }; }
  }
}

const nodes = {};
const edges = [];
let stateCount = 0;
const save = () => writeFileSync(NODES_FILE, JSON.stringify({ nodes, edges }, null, 2));

async function recordState(pathLabels) {
  const info = await inspectSafe();
  const sig = signatureOf(info);
  const pathStr = pathLabels.length ? 'Home › ' + pathLabels.join(' › ') : 'Home';

  if (!nodes[sig]) {
    stateCount++;
    const guarded = info.clickables.filter((c) => NEVER.test(c.text)).map((c) => c.text);
    const node = {
      id: sig,
      url: pathStr,                       // synthetic readable path (URL never changes here)
      finalUrl: page.url(),
      title: info.h1 || pathLabels[pathLabels.length - 1] || 'Home',
      h1: info.h1,
      depth: pathLabels.length,
      edges: [],
      guardedButtons: [...new Set(guarded)],
      interactiveCounts: info.counts,
      forms: info.forms,
      external: [],
      consoleErrors: [...bucket.console],
      pageErrors: [...bucket.page],
      netErrors: [...bucket.net],
      bodySample: info.bodyText.slice(0, 600),
    };
    await page.screenshot({ path: resolve(SHOTS, `${sig}.png`), fullPage: true }).catch(() => {});
    node.screenshot = `screenshots/${sig}.png`;
    nodes[sig] = node;
    save();
    const flags = [node.pageErrors.length && `${node.pageErrors.length}js-err`, node.netErrors.some((e) => e.isApi) && 'API-FAIL'].filter(Boolean).join(' ');
    console.log(`  [state ${stateCount}] ${pathStr}  (${info.h1 || '—'}) ${flags ? '⚠ ' + flags : ''}`);
  }
  return { sig, info };
}

function addEdge(fromSig, toSig, label) {
  if (!fromSig || !toSig || fromSig === toSig) return;
  if (edges.some((e) => e.from === fromSig && e.to === toSig && e.label === label)) return;
  edges.push({ from: fromSig, to: toSig, label });
  if (nodes[fromSig] && !nodes[fromSig].edges.some((e) => e.to === toSig)) nodes[fromSig].edges.push({ to: toSig, text: label });
}

// Go to base and replay a click-path of labels to reach a state cleanly.
async function reachPath(labels) {
  await page.goto(cfg.startUrl, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs }).catch(() => {});
  await settle();
  await dismissModals();
  for (const label of labels) {
    const ok = await clickByLabel(label);
    if (!ok) return false;
    await settle();
  }
  return true;
}

async function clickByLabel(label) {
  // Prefer an exact, visible match; fall back to contains / any-element text.
  const esc = label.replace(/"/g, '\\"');
  const candidates = [
    page.getByRole('link', { name: label, exact: true }),
    page.getByRole('button', { name: label, exact: true }),
    page.locator(`text="${esc}"`),
    page.locator(`a:has-text("${esc}"), button:has-text("${esc}"), [role="button"]:has-text("${esc}")`),
  ];
  for (const loc of candidates) {
    const el = loc.first();
    if (await el.isVisible().catch(() => false)) {
      const ok = await el.click({ timeout: cfg.actionTimeoutMs }).then(() => true).catch(() => false);
      if (ok) return true;
    }
  }
  return false;
}

async function clickByBox(box) {
  if (!box) return false;
  return page.mouse.click(box.x, box.y).then(() => true).catch(() => false);
}

// Click a captured candidate: position first (robust for div cards / pickers),
// label as fallback.
async function clickCandidate(c) {
  if (c.box && (await clickByBox(c.box))) return true;
  return clickByLabel(c.text);
}

// ---- crawl ---------------------------------------------------------------
console.log(`\n→ Click-driven crawl of ${cfg.startUrl}\n  cap: ${cfg.maxStates} states · ${cfg.maxSubPerSection} sub-clicks/section · observe-only\n`);

resetBucket();
await page.goto(cfg.startUrl, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs }).catch(() => {});
await settle();
const hadModal = await (async () => {
  for (const t of cfg.dismissModalTexts) {
    if (await page.locator(`button:has-text("${t}")`).first().isVisible().catch(() => false)) return t;
  }
  return null;
})();
if (hadModal) console.log(`  ⚠ interstitial modal present on load (dismiss: "${hadModal}") — recorded as friction`);
await dismissModals();

const home = await recordState([]);
if (hadModal && nodes[home.sig]) nodes[home.sig].interstitialModal = hadModal;

// Top nav bar lives in the top strip (≈66px tall). Sections = labelled links there.
const NAV_Y = 72;
const navItems = [...new Map(
  home.info.clickables.filter((c) => c.box.y < NAV_Y && c.text && !NEVER.test(c.text)).map((c) => [c.text, c])
).values()];
// Persistent chrome we must NOT re-explore as section content = the nav labels.
const chromeLabels = new Set(navItems.map((c) => c.text));
// Account = the icon-only control in the top-right strip.
const accountBox = home.info.clickables.find((c) => c.topRight && !c.text && c.box.y < NAV_Y)?.box;
console.log(`  nav sections: ${navItems.map((n) => n.text).join(', ') || '(none)'}${accountBox ? '  (+account icon)' : ''}\n`);

// Explore the CONTENT controls of an already-recorded state (below the nav bar,
// labelled, non-guarded, not persistent chrome). Re-enters cleanly via path replay.
async function exploreContent(pathLabels, fromSig, info) {
  // Visible content controls below the nav, within the viewport (≤950px).
  const subs = [...new Map(
    info.clickables
      .filter((c) => c.box.y >= NAV_Y && c.box.y <= 950 && c.text && !NEVER.test(c.text) && !chromeLabels.has(c.text))
      .map((c) => [c.text, c])
  ).values()].slice(0, cfg.maxSubPerSection);
  for (const sub of subs) {
    if (stateCount >= cfg.maxStates) break;
    try {
      if (!(await reachPath(pathLabels))) continue;     // clean re-entry to this state
      resetBucket();
      if (!(await clickCandidate(sub))) continue;
      await settle();
      const child = await recordState([...pathLabels, sub.text]);
      addEdge(fromSig, child.sig, sub.text);
    } catch (e) { console.log(`  · skipped "${sub.text}" (${String(e).slice(0, 50)})`); }
    await sleep(jitter());
  }
}

// Home is the Tee Times funnel — explore its content (date, players, slots → booking).
await exploreContent([], home.sig, home.info);

for (const nav of navItems) {
  if (stateCount >= cfg.maxStates) break;
  try {
    if (!(await reachPath([]))) continue;
    resetBucket();
    if (!(await clickByLabel(nav.text))) { console.log(`  · could not open "${nav.text}"`); continue; }
    await settle();
    const section = await recordState([nav.text]);
    addEdge(home.sig, section.sig, nav.text);
    await exploreContent([nav.text], section.sig, section.info);
  } catch (e) { console.log(`  · section "${nav.text}" errored (${String(e).slice(0, 50)})`); }
  await sleep(jitter());
}

// Account / profile area (logged-in): open the icon-only top-right control, explore once.
if (accountBox && stateCount < cfg.maxStates) {
  if (await reachPath([])) {
    resetBucket();
    if (await clickByBox(accountBox)) {
      await settle();
      const accState = await recordState(['Account']);
      addEdge(home.sig, accState.sig, 'Account');
      const accSubs = [...new Map(accState.info.clickables.filter((c) => c.text && !NEVER.test(c.text) && !chromeLabels.has(c.text)).map((c) => [c.text, c])).values()].slice(0, cfg.maxSubPerSection);
      for (const s of accSubs) {
        if (stateCount >= cfg.maxStates) break;
        try {
          if (!(await reachPath([]))) continue;
          resetBucket();
          await clickByBox(accountBox);
          await settle();
          if (!(await clickByLabel(s.text))) continue;
          await settle();
          const cs = await recordState(['Account', s.text]);
          addEdge(accState.sig, cs.sig, s.text);
        } catch (e) { console.log(`  · skipped account "${s.text}" (${String(e).slice(0, 50)})`); }
        await sleep(jitter());
      }
    }
  }
}

await context.close();
save();
console.log(`\n✓ Crawl done. ${Object.keys(nodes).length} states, ${edges.length} transitions → ${NODES_FILE}`);
console.log('  Next: npm run analyze\n');
process.exit(0);
