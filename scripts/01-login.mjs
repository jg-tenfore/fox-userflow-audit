/**
 * 01-login.mjs — One-time manual login into a persistent browser profile.
 *
 * Launches a real (headed, slow-motion) Chromium with a persistent profile at
 * auth/profile/. YOU sign in fully — IMPORTANT: finish the sign-in INTO the Mount
 * Hood app (complete ID.me / Apple / Google AND land back on Mount Hood showing your
 * account), not just the Google account chooser. The profile saves to disk live.
 *
 * A heartbeat prints whether a signed-in signal is detected. When you're done,
 * just CLOSE THE BROWSER TAB/WINDOW — we detect that (pages → 0) and save & exit.
 * Your password is never seen or stored by this script.
 */
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const cfg = JSON.parse(readFileSync(resolve(root, 'config/crawl.config.json'), 'utf8'));
const profileDir = resolve(root, 'auth/profile');
const statePath = resolve(root, 'auth/storageState.json');
mkdirSync(profileDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const context = await chromium.launchPersistentContext(profileDir, {
  headless: false,
  slowMo: cfg.slowMoMs || 0,
  viewport: { width: 1440, height: 900 },
});
const page = context.pages()[0] || (await context.newPage());

console.log(`\n→ Opening ${cfg.startUrl}`);
await page.goto(cfg.startUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});

console.log(`
────────────────────────────────────────────────────────────
  SIGN IN to the Mount Hood app in the browser window.

  1. Click the person icon (top-right) → Sign in.
  2. Complete the provider flow (ID.me / Apple / Google) AND
     finish until you're back on Mount Hood, signed in.
  3. Tip: click a tee time — if it NO LONGER says
     "Sign in to continue", you're authenticated.

  Watch the heartbeat below. When done, CLOSE THE WINDOW.
────────────────────────────────────────────────────────────
`);

// Baseline localStorage keys so we can spot a new auth token appearing.
const baseLS = await page.evaluate(() => Object.keys(localStorage)).catch(() => []);
const AUTH_KEY = /token|auth|jwt|session|access|user|account|member|login/i;
const NOISE_KEY = /idme_state|idme_return|ph_phc|iconify|nuxt-color|grecaptcha|foregroundColor/i;

async function signedInSignal() {
  try {
    const ls = await page.evaluate(() => Object.keys(localStorage));
    const newAuthKey = ls.find((k) => !baseLS.includes(k) && AUTH_KEY.test(k) && !NOISE_KEY.test(k));
    const text = (await page.evaluate(() => document.body.innerText || '')).toLowerCase();
    const hasSignOut = /sign out|log out/.test(text);
    const cookies = await context.cookies();
    const appCookie = cookies.find((c) => /tenfore\.golf/.test(c.domain) && /token|sess|auth|sid|jwt/i.test(c.name) && !/^__cf|cf_clearance|grecaptcha/i.test(c.name));
    return { yes: !!(newAuthKey || hasSignOut || appCookie), why: newAuthKey || (hasSignOut && 'sign-out link') || appCookie?.name || '' };
  } catch { return { yes: false, why: '' }; }
}

// Wait until the user closes the window (pages → 0). Heartbeat meanwhile.
let ticks = 0;
while (context.pages().length > 0) {
  await sleep(2500);
  ticks++;
  if (ticks % 2 === 0) {
    const s = await signedInSignal();
    process.stdout.write(`\r  [waiting ${ticks * 2.5 | 0}s] signed-in signal: ${s.yes ? '✓ YES (' + s.why + ')' : '… not yet'}   (close the window when done)     `);
  }
}

console.log('\n\n→ Window closed. Saving session…');
try { await context.storageState({ path: statePath }); } catch {}
console.log(`✓ Session saved to auth/profile/ (+ ${statePath})`);
console.log('  I will now verify the session is authenticated.\n');
await context.close().catch(() => {});
process.exit(0);
