/**
 * 03-analyze.mjs — Turn the raw crawl into a journey graph + an audit report.
 *
 * Reads output/raw/nodes.json and produces output/journey-graph.json:
 *   - nodes  : pages/states, each tagged with a flow (scenario), a status, and issues
 *   - edges  : in-app transitions (and broken edges to pages that errored/404'd)
 *   - issues : a flat, sortable audit list (dead ends, JS errors, API failures, etc.)
 *   - flows  : the discovered user scenarios with their pages grouped
 *   - stats  : headline numbers for the dashboard
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const raw = JSON.parse(readFileSync(resolve(root, 'output/raw/nodes.json'), 'utf8'));
const nodes = raw.nodes || raw;          // supports {nodes,edges} or legacy flat map
const OUT = resolve(root, 'output/journey-graph.json');

const BLOCKED_RX = /no online bookings|no (tee times|results|items|events|availability)|not available|call the pro shop|coming soon|nothing (here|to show)|currently unavailable|sold out|0 results/i;

// ---- Scenario / flow classification --------------------------------------
// Classify on the LAST path segment (the action that produced the state) plus
// title/H1 — NOT the whole synthetic path (every path starts with "Home").
function classify(node) {
  const seg = (node.url.split('›').pop() || '').trim();
  const hay = `${seg} ${node.title || ''} ${node.h1 || ''}`.toLowerCase();
  if (/sign ?in|sign ?up|log ?in|password|create account|id\.me|with apple|with google/.test(hay)) return 'Auth';
  if (seg === 'Home' || /tee time|players|holes|transportation|reserve|book this|\d{1,2}:\d{2}\s?(am|pm)|date jun|jun \d/.test(hay)) return 'Booking / Tee Times';
  if (/checkout|payment|\bpay\b|cart|billing|place order/.test(hay)) return 'Checkout / Payment';
  if (/shop|gift|simulator|\bsim\b|\bpak\b|merch|store/.test(hay)) return 'Pro Shop / Store';
  if (/event|league|tournament|outing/.test(hay)) return 'Events / Leagues';
  if (/calendar/.test(hay)) return 'Calendar';
  if (/clinic|lesson|coach|instructor/.test(hay)) return 'Clinics / Lessons';
  if (/account|profile|settings|booking|wallet|history/.test(hay)) return 'Account';
  if (/about|contact|faq|policy|terms|privacy/.test(hay)) return 'Marketing / Info';
  return 'Other';
}

// ---- Build graph + issues ----------------------------------------------
const idSet = new Set(Object.keys(nodes));
const issues = [];
const addIssue = (severity, kind, nodeId, detail) => issues.push({ severity, kind, nodeId, detail });

const outNodes = {};
const edges = [];
const edgeKey = new Set();

for (const id of Object.keys(nodes)) {
  const n = nodes[id];
  const flow = classify(n);
  let status = 'ok';

  const blob = `${n.title || ''} ${n.h1 || ''} ${n.bodySample || ''}`.toLowerCase();
  if (n.crawlError) { status = 'error'; addIssue('high', 'crawl-crash', id, n.crawlError); }
  if (/page not found|404|500|something went wrong|an error occurred/.test(blob)) { status = 'error'; addIssue('high', 'error-page', id, `Looks like an error/not-found state: ${n.title}`); }
  if (n.httpStatus && n.httpStatus >= 400) { status = 'error'; addIssue('high', 'http-error', id, `HTTP ${n.httpStatus}`); }

  for (const e of (n.netErrors || [])) {
    const u = e.url || '';
    if (e.isApi) { status = status === 'ok' ? 'warn' : status; addIssue('high', 'api-failure', id, `${e.status} ${u}`); continue; }
    // Broken first-party asset (e.g. payment.css 404→served as HTML). Payment/checkout assets are high.
    if (/tenfore\.golf/.test(u) && (/\.(css|js|png|svg|woff2?|json)(\?|$)/i.test(u) || /payment|checkout/i.test(u))) {
      const high = /payment|checkout/i.test(u);
      addIssue(high ? 'high' : 'medium', 'broken-asset', id, `Asset failed to load: ${u} (${e.status})`);
      status = high ? 'error' : (status === 'ok' ? 'warn' : status);
      continue;
    }
    addIssue('low', 'network-error', id, `Failed request: ${u}`);
  }

  if ((n.pageErrors || []).length) { status = status === 'ok' ? 'warn' : status; n.pageErrors.forEach((e) => addIssue('medium', 'js-exception', id, e)); }
  if ((n.consoleErrors || []).filter((c) => c.type === 'error').length) {
    if (status === 'ok') status = 'warn';
    addIssue('low', 'console-error', id, `${n.consoleErrors.length} console message(s)`);
  }

  const realEdges = (n.edges || []).filter((e) => e.to !== id); // ignore self-links
  // In this single-URL SPA the nav bar is always present, so out-degree 0 is NOT a
  // real dead end. A real dead end is a BLOCKED FUNNEL — a state telling the user
  // their intent can't be completed online.
  if (BLOCKED_RX.test(blob)) { if (status === 'ok') status = 'deadend'; addIssue('medium', 'blocked-funnel', id, `User intent blocked here: "${(n.bodySample || '').match(BLOCKED_RX)?.[0] || 'no path forward'}"`); }

  if (/sign in to continue|signing in is required|create an account to book|sign in or create/i.test(n.bodySample || '')) {
    addIssue('low', 'auth-wall', id, 'Action gated behind sign-in (login required to proceed)');
  }
  if (n.interstitialModal) addIssue('medium', 'interstitial-modal', id, `Blocking modal on entry (dismiss: "${n.interstitialModal}")`);
  if ((n.loadMs || 0) > 6000) addIssue('low', 'slow-load', id, `${n.loadMs}ms to settle`);
  if (!n.title) addIssue('low', 'missing-title', id, 'State has no heading/title');

  outNodes[id] = {
    id, flow, status,
    url: n.url, finalUrl: n.finalUrl, title: n.title || '(untitled)', h1: n.h1,
    depth: n.depth, loadMs: n.loadMs, httpStatus: n.httpStatus,
    screenshot: n.screenshot || null,
    interactiveCounts: n.interactiveCounts || {},
    forms: n.forms || [],
    guardedButtons: n.guardedButtons || [],
    guardedLinks: (n.guarded || []).map((g) => g.text).filter(Boolean),
    externalCount: (n.external || []).length,
    bodySample: (n.bodySample || '').slice(0, 500),
    issueCount: 0,
  };

  for (const e of realEdges) {
    const k = `${id}->${e.to}`;
    if (edgeKey.has(k)) continue;
    edgeKey.add(k);
    const targetMissing = !idSet.has(e.to);
    edges.push({ from: id, to: e.to, label: e.text || '', broken: targetMissing });
    if (targetMissing) addIssue('medium', 'unreachable-link', id, `Links to "${e.text}" (${e.url}) but it was never reached`);
  }
}

// Orphans (in-app pages nothing links to, except the start page)
const linkedTo = new Set(edges.map((e) => e.to));
for (const id of Object.keys(outNodes)) {
  if (outNodes[id].depth > 0 && !linkedTo.has(id)) addIssue('low', 'orphan', id, 'No discovered page links here');
}

// Roll issue counts onto nodes
for (const it of issues) if (outNodes[it.nodeId]) outNodes[it.nodeId].issueCount++;

// ---- Flows + stats ------------------------------------------------------
const flows = {};
for (const id of Object.keys(outNodes)) {
  const f = outNodes[id].flow;
  (flows[f] ||= { flow: f, pages: [], issueCount: 0 });
  flows[f].pages.push(id);
}
for (const it of issues) {
  const f = outNodes[it.nodeId]?.flow;
  if (f && flows[f]) flows[f].issueCount++;
}

const sevRank = { high: 0, medium: 1, low: 2 };
issues.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

const stats = {
  pages: Object.keys(outNodes).length,
  edges: edges.length,
  flows: Object.keys(flows).length,
  issues: issues.length,
  high: issues.filter((i) => i.severity === 'high').length,
  medium: issues.filter((i) => i.severity === 'medium').length,
  low: issues.filter((i) => i.severity === 'low').length,
  deadEnds: Object.values(outNodes).filter((n) => n.status === 'deadend').length,
  errorPages: Object.values(outNodes).filter((n) => n.status === 'error').length,
};

writeFileSync(OUT, JSON.stringify({ generatedAt: null, stats, flows, nodes: outNodes, edges, issues }, null, 2));
console.log(`\n✓ Analysis complete → ${OUT}`);
console.table(stats);
console.log('  Next: npm run dashboard\n');
