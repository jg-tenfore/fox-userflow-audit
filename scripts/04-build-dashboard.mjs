/**
 * 04-build-dashboard.mjs — Self-contained interactive journey map, styled after the
 * Understand-Anything demo: warm near-black, tan/gold accent, serif headings + Inter,
 * and RICH CARD NODES (category micro-label, status tag, serif title, description,
 * control count, colored left border) instead of plain dots.
 *
 * Reads output/journey-graph.json → writes output/dashboard/index.html (graph inlined,
 * Cytoscape + node-html-label from CDN). Color by Status or Flow; click a card for
 * screenshot/excerpt/issues; search highlights; Audit tab lists findings. No build/server.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const graph = JSON.parse(readFileSync(resolve(root, 'output/journey-graph.json'), 'utf8'));

// Build modes:
//   default   → output/dashboard/index.html, screenshots via ../raw (local server)
//   INLINE=1  → output/dashboard/artifact.html, screenshots embedded as base64 (Claude artifact)
//   SITE=1    → docs/index.html, full-res screenshots referenced as screenshots/<id>.png (GitHub Pages)
const INLINE = process.env.INLINE === '1';
const SITE = process.env.SITE === '1';
const OUT_DIR = SITE ? resolve(root, 'docs') : resolve(root, 'output/dashboard');
mkdirSync(OUT_DIR, { recursive: true });
const OUT = resolve(OUT_DIR, INLINE ? 'artifact.html' : 'index.html');
const shotBase = INLINE ? '' : (SITE ? '' : '../raw/');
if (INLINE) {
  let n = 0;
  for (const id in graph.nodes) {
    const thumb = resolve(root, 'output/raw/thumbs/' + id + '.jpg');
    if (existsSync(thumb)) { graph.nodes[id].screenshot = 'data:image/jpeg;base64,' + readFileSync(thumb).toString('base64'); n++; }
    else graph.nodes[id].screenshot = null;
  }
  console.log(`  inlining ${n} screenshot thumbnails…`);
}

// JS libraries: inlined (offline, CSP-proof) for the artifact, CDN for the normal dashboard.
const VENDOR = ['cytoscape.min.js', 'dagre.min.js', 'cytoscape-dagre.js', 'cytoscape-node-html-label.min.js'];
const CDN = {
  'cytoscape.min.js': 'https://cdn.jsdelivr.net/npm/cytoscape@3.30.2/dist/cytoscape.min.js',
  'dagre.min.js': 'https://cdn.jsdelivr.net/npm/dagre@0.8.5/dist/dagre.min.js',
  'cytoscape-dagre.js': 'https://cdn.jsdelivr.net/npm/cytoscape-dagre@2.5.0/cytoscape-dagre.js',
  'cytoscape-node-html-label.min.js': 'https://cdn.jsdelivr.net/npm/cytoscape-node-html-label@1.2.2/dist/cytoscape-node-html-label.min.js',
};
const headScripts = INLINE
  ? VENDOR.map((f) => '<script>\n' + readFileSync(resolve(root, 'vendor/' + f), 'utf8').replace(/<\/script>/gi, '<\\/script>') + '\n</script>').join('\n')
  : VENDOR.map((f) => `<script src="${CDN[f]}"></script>`).join('\n');

const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>User Journey · Mount Hood</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Spectral:ital,wght@0,500;0,600;1,400&display=swap" rel="stylesheet">
${headScripts}
<style>
  :root{
    --bg:#0a0a0a; --panel:#161514; --panel2:#1a1918; --line:#2b2826; --line2:#3a342e;
    --text:#f5f0eb; --muted:#9a9088; --faint:#6b5f53;
    --accent:#d4a574; --accent-dim:rgba(212,165,116,.14); --accent-line:rgba(212,165,116,.4);
    --ok:#5a9e6f; --warn:#d4a574; --error:#c96f6f; --dead:#b07a8a;
    --serif:'Spectral',Georgia,serif; --sans:'Inter',system-ui,sans-serif;
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 var(--sans);-webkit-font-smoothing:antialiased}
  header{display:flex;align-items:center;gap:20px;padding:14px 22px;border-bottom:1px solid var(--line);background:linear-gradient(180deg,#121110,#0d0c0b)}
  .brand{display:flex;flex-direction:column;gap:2px;white-space:nowrap}
  .brand .t{font:600 15px var(--serif);letter-spacing:.02em}
  .brand .s{font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:var(--faint)}
  .search{flex:1;max-width:520px;position:relative}
  .search input{width:100%;background:var(--bg);border:1px solid var(--line);border-radius:7px;color:var(--text);padding:9px 12px 9px 32px;font:13px var(--sans);outline:none}
  .search input:focus{border-color:var(--accent-line)}
  .search::before{content:'⌕';position:absolute;left:11px;top:7px;color:var(--faint);font-size:15px}
  .toggle{display:flex;border:1px solid var(--line);border-radius:7px;overflow:hidden}
  .toggle button{background:transparent;border:0;color:var(--muted);padding:7px 12px;font:11px var(--sans);letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
  .toggle button.on{background:var(--accent-dim);color:var(--accent)}
  .stats{display:flex;gap:18px;margin-left:auto}
  .stat{text-align:right;line-height:1.1}
  .stat b{font:600 18px var(--serif);display:block}
  .stat span{font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--faint)}
  .stat.err b{color:var(--error)} .stat.warn b{color:var(--warn)}
  #wrap{display:flex;height:calc(100vh - 61px);position:relative}
  #cy{flex:1;background:radial-gradient(1200px 600px at 30% -5%, #14110d 0%, #0a0a0a 62%)}
  /* card node */
  .gnode{width:248px;background:linear-gradient(180deg,#1b1a18,#161514);border:1px solid var(--line);border-left:3px solid var(--faint);
    border-radius:12px;padding:13px 15px;pointer-events:none;box-shadow:0 8px 26px rgba(0,0,0,.45);font-family:var(--sans)}
  .gnode .gn-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:7px}
  .gn-layer{font-size:9.5px;letter-spacing:.14em;text-transform:uppercase;font-weight:600}
  .gn-tag{font:10px 'Inter';letter-spacing:.04em}
  .gn-title{font:600 17px/1.2 var(--serif);color:var(--text);margin-bottom:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .gn-desc{font-size:11.5px;line-height:1.4;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:32px}
  .gn-foot{margin-top:9px;font-size:11px;color:var(--faint)}
  .gnode.sel{border-color:var(--accent-line);box-shadow:0 0 0 1px var(--accent-line),0 10px 30px rgba(0,0,0,.5)}
  .gnode.hit{border-color:var(--accent)}
  .gnode.dim{opacity:.16}
  /* zoom controls */
  .zoom{position:absolute;left:16px;bottom:16px;display:flex;flex-direction:column;gap:6px}
  .zoom button{width:34px;height:34px;background:var(--panel);border:1px solid var(--line);color:var(--muted);border-radius:8px;cursor:pointer;font-size:16px;display:flex;align-items:center;justify-content:center}
  .zoom button:hover{color:var(--text);border-color:var(--line2)}
  /* canvas legend (mode-aware) */
  #cyLegend{position:absolute;left:16px;top:16px;background:rgba(20,18,16,.9);border:1px solid var(--line);border-radius:10px;padding:11px 13px;max-width:230px;z-index:5;box-shadow:0 8px 24px rgba(0,0,0,.4)}
  #cyLegend .lg-title{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
  #cyLegend .lg-title b{color:var(--accent)}
  #cyLegend .lg-sub{font-size:10.5px;color:var(--faint);margin:1px 0 9px}
  #cyLegend .lg-row{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text);margin:4px 0}
  #cyLegend .lg-row .sw{width:9px;height:9px;border-radius:50%;flex:none}
  /* side */
  #side{width:404px;border-left:1px solid var(--line);background:var(--panel);display:flex;flex-direction:column}
  .tabs{display:flex;gap:18px;border-bottom:1px solid var(--line);padding:0 16px}
  .tab{padding:13px 2px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
  .tab.active{color:var(--accent);border-color:var(--accent)}
  .side-body{padding:16px;overflow-y:auto;flex:1}
  .group-label{margin:0 0 8px;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--faint)}
  .chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px}
  .chip{display:flex;align-items:center;gap:6px;font-size:11.5px;padding:4px 10px;border:1px solid var(--line);border-radius:999px;color:var(--muted);cursor:pointer}
  .chip.on{color:var(--text);border-color:var(--accent-line);background:var(--accent-dim)}
  .chip .sw{width:8px;height:8px;border-radius:50%}
  .legend{display:flex;gap:14px;flex-wrap:wrap;font-size:11px;color:var(--muted)}
  .legend .sw{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:middle}
  .card{border:1px solid var(--line);border-radius:10px;padding:14px;margin-bottom:12px;background:var(--panel2)}
  .card .cat{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent)}
  .card h3{margin:6px 0 4px;font:600 17px/1.25 var(--serif);word-break:break-word}
  .url{font-size:11px;color:var(--faint);word-break:break-all}
  .meta{font-size:12px;color:var(--muted);margin:8px 0}
  .meta b{color:var(--text);font-weight:500}
  .excerpt{font:italic 13px/1.5 var(--serif);color:#cdc6bd;border-left:2px solid var(--line2);padding-left:10px;margin:10px 0}
  .pill{display:inline-block;font-size:9.5px;letter-spacing:.06em;text-transform:uppercase;padding:2px 8px;border-radius:999px;margin:2px 4px 2px 0}
  .pill.high{background:rgba(201,111,111,.16);color:#e3a0a0}.pill.medium{background:rgba(212,165,116,.16);color:var(--accent)}.pill.low{background:rgba(154,144,136,.14);color:var(--muted)}
  img.shot{width:100%;border:1px solid var(--line);border-radius:8px;margin-top:10px}
  .issue{padding:10px 12px;border-left:2px solid var(--line2);margin-bottom:7px;background:var(--panel2);border-radius:0 8px 8px 0;cursor:pointer}
  .issue:hover{background:#161412}
  .issue.high{border-color:var(--error)}.issue.medium{border-color:var(--warn)}.issue.low{border-color:var(--faint)}
  .issue .k{font-size:13px;font-weight:500}.issue .d{font-size:11.5px;color:var(--muted);word-break:break-word;margin-top:2px}
  .empty{color:var(--faint);font:italic 13px var(--serif)}
  h4.sec{margin:16px 0 8px;font:600 12px var(--sans);letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
  ::-webkit-scrollbar{width:9px}::-webkit-scrollbar-thumb{background:#262320;border-radius:9px}
</style></head>
<body>
<header>
  <div class="brand"><span class="t">Mount Hood · User Journey</span><span class="s">Tenfore audit · click-mapped states</span></div>
  <div class="search"><input id="q" placeholder="Search states, flows, content…"></div>
  <div class="toggle" id="colorBy"><button data-mode="status" class="on">By status</button><button data-mode="flow">By flow</button></div>
  <div class="stats" id="stats"></div>
</header>
<div id="wrap">
  <div id="cy"></div>
  <div id="cyLegend"></div>
  <div class="zoom"><button id="zin">+</button><button id="zout">−</button><button id="zfit">⤢</button></div>
  <div id="side">
    <div class="tabs">
      <div class="tab active" data-tab="detail">Selection</div>
      <div class="tab" data-tab="issues">Audit · <span id="issn"></span></div>
      <div class="tab" data-tab="filters">Filters</div>
    </div>
    <div class="side-body">
      <div id="detail"></div>
      <div id="issues" style="display:none"></div>
      <div id="filters" style="display:none"></div>
    </div>
  </div>
</div>
<script>
const DATA = ${JSON.stringify(graph)};
const SHOT_BASE = ${JSON.stringify(shotBase)};
const SHOT=(s)=>!s?null:(s.startsWith('data:')?s:SHOT_BASE+s);
const STATUS={ok:'#5a9e6f',warn:'#d4a574',error:'#c96f6f',deadend:'#b07a8a'};
const STATUS_WORD={ok:'ok',warn:'review',error:'broken',deadend:'dead end'};
const FLOW_PALETTE=['#d4a574','#4a7c9b','#5a9e6f','#b07a8a','#c08a5a','#5b9aa0','#8a7ab0','#9a9088'];
const esc=(s)=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const flowKeys=Object.keys(DATA.flows).sort();
const FLOW_COLOR={}; flowKeys.forEach((f,i)=>FLOW_COLOR[f]=FLOW_PALETTE[i%FLOW_PALETTE.length]);
const labelFor=(n)=>{const seg=(n.url||'').split('›').pop().trim();return (seg&&seg!=='Home'?seg:(n.title||'Home'));};
// High-level context line: strip recurring chrome (nav header + footer address),
// collapse whitespace, fall back to a flow label.
const cleanDesc=(n)=>{let b=n.bodySample||'';
  b=b.replace(/^.*?Melrose,\\s*MA\\s*/i,'');                       // leading nav + course header
  b=b.replace(/Back to [A-Z][a-z ]+/,'');                         // breadcrumb
  b=b.replace(/Mount Hood Golf Course\\s*\\d+\\s*Slayton[\\s\\S]*$/i,''); // trailing footer block
  b=b.replace(/\\s+/g,' ').trim();
  if(!b) b=n.flow+' screen';
  return b.slice(0,140);};

// stats
const st=DATA.stats;
document.getElementById('stats').innerHTML=[['states',st.pages,''],['flows',st.flows,''],['paths',st.edges,''],['errors',st.errorPages,'err'],['issues',st.issues,st.high?'err':'warn']]
  .map(([k,v,c])=>'<div class="stat '+c+'"><b>'+v+'</b><span>'+k+'</span></div>').join('');
document.getElementById('issn').textContent=st.issues;

// elements
let colorMode='status';
const accentOf=(n)=>colorMode==='status'?(STATUS[n.status]||'#888'):(FLOW_COLOR[n.flow]||'#888');
const els=[];
for(const id in DATA.nodes){const n=DATA.nodes[id];
  els.push({data:{id,title:labelFor(n),flow:n.flow,status:n.status,desc:cleanDesc(n),
    foot:((n.interactiveCounts&&n.interactiveCounts.buttons||0)+(n.interactiveCounts&&n.interactiveCounts.links||0))+' controls'+(n.issueCount?' · '+n.issueCount+' issue'+(n.issueCount>1?'s':''):'')}});}
for(const e of DATA.edges){if(DATA.nodes[e.from]&&DATA.nodes[e.to])els.push({data:{source:e.from,target:e.to,label:(e.label||'').slice(0,20),broken:e.broken}});}

if(typeof cytoscapeNodeHtmlLabel==='function')cytoscapeNodeHtmlLabel(cytoscape);
if(window.cytoscapeDagre)cytoscape.use(window.cytoscapeDagre);
const cy=cytoscape({
  container:document.getElementById('cy'),
  elements:els,
  style:[
    {selector:'node',style:{'shape':'roundrectangle','width':248,'height':118,'background-opacity':0,'border-width':0,'label':''}},
    {selector:'edge',style:{'width':1.4,'line-color':'#4a443d','target-arrow-color':'#5a534a','target-arrow-shape':'triangle','curve-style':'taxi','taxi-direction':'rightward','taxi-turn':40,'arrow-scale':.8,
      'label':'data(label)','font-family':'Inter','font-size':'8px','color':'#9a9088','text-background-color':'#0a0a0a','text-background-opacity':.85,'text-background-padding':'3px','text-background-shape':'roundrectangle'}},
    {selector:'edge[?broken]',style:{'line-color':'#c96f6f','line-style':'dashed','target-arrow-color':'#c96f6f'}},
    {selector:'edge.on-path',style:{'line-color':'#d4a574','target-arrow-color':'#d4a574','width':2.4,'color':'#e7d3b6','z-index':9}},
    {selector:'edge.faded',style:{'opacity':.08}},
  ],
  layout:{name:'dagre',rankDir:'LR',nodeSep:26,edgeSep:12,rankSep:120,padding:50},
  wheelSensitivity:.2,minZoom:.15,maxZoom:2.5,
});
cy.nodeHtmlLabel([{
  query:'node',halign:'center',valign:'center',halignBox:'center',valignBox:'center',
  tpl:(d)=>{const acc=accentOf(DATA.nodes[d.id]);const sc=STATUS[d.status];
    return '<div class="gnode" data-id="'+d.id+'" style="border-left-color:'+acc+'">'
      +'<div class="gn-top"><span class="gn-layer" style="color:'+acc+'">'+esc(d.flow)+'</span><span class="gn-tag" style="color:'+sc+'">'+STATUS_WORD[d.status]+'</span></div>'
      +'<div class="gn-title">'+esc(d.title)+'</div>'
      +'<div class="gn-desc">'+esc(d.desc)+'…</div>'
      +'<div class="gn-foot">'+esc(d.foot)+'</div></div>';}
}]);
const fit=()=>cy.fit(null,50); fit();

// Repaint card accents directly (the HTML labels are rendered once, so a color-mode
// change won't re-run the template — we update the DOM in place instead).
function updateCardColors(){document.querySelectorAll('.gnode').forEach(el=>{const n=DATA.nodes[el.getAttribute('data-id')];if(!n)return;
  const acc=accentOf(n); el.style.borderLeftColor=acc; const lay=el.querySelector('.gn-layer'); if(lay)lay.style.color=acc;});}
// Mode-aware canvas legend: explains what the card colors currently mean.
function renderLegend(){const lg=document.getElementById('cyLegend');
  if(colorMode==='status'){
    lg.innerHTML='<div class="lg-title">Card color · <b>Status</b></div><div class="lg-sub">health of each screen</div>'
      +Object.entries(STATUS_WORD).map(([k,lab])=>'<div class="lg-row"><span class="sw" style="background:'+STATUS[k]+'"></span>'+lab+'</div>').join('');
  }else{
    lg.innerHTML='<div class="lg-title">Card color · <b>Flow</b></div><div class="lg-sub">which journey area</div>'
      +flowKeys.map(f=>'<div class="lg-row"><span class="sw" style="background:'+FLOW_COLOR[f]+'"></span>'+esc(f)+' · '+DATA.flows[f].pages.length+'</div>').join('');
  }}

// selection + detail + path highlight
const detailEl=document.getElementById('detail');
let selId=null, pathSet=null;
function applyDim(){document.querySelectorAll('.gnode').forEach(el=>{const id=el.getAttribute('data-id');const n=DATA.nodes[id];
  let dim=false;
  if(pathSet) dim=!pathSet.has(id);
  else if(activeFlows.size>0 && activeFlows.size<flowKeys.length) dim=!activeFlows.has(n.flow);
  el.classList.toggle('dim',dim); el.classList.toggle('sel',id===selId);});}
function highlightPath(id){const node=cy.getElementById(id);
  const eles=node.predecessors().union(node.successors()).union(node); // path to here + where it leads
  pathSet=new Set(eles.nodes().map(n=>n.id())); pathSet.add(id);
  cy.edges().forEach(e=>{e.removeClass('faded on-path');e.addClass(eles.contains(e)?'on-path':'faded');});
  applyDim();}
function clearHighlight(){selId=null;pathSet=null;cy.edges().removeClass('faded on-path');applyDim();
  detailEl.innerHTML='<div class="empty">Select a card to trace its path, or open Audit / Filters.</div>';}
function markCards(){applyDim();}
function showNode(id){selId=id;const n=DATA.nodes[id];const mine=DATA.issues.filter(i=>i.nodeId===id);
  detailEl.innerHTML='<div class="card"><div class="cat">'+esc(n.flow)+'</div><h3>'+esc(labelFor(n))+'</h3>'
    +'<div class="url">'+esc(n.url)+'</div>'
    +'<div class="meta">depth <b>'+n.depth+'</b> · status <b>'+esc(n.status)+'</b></div>'
    +'<div class="meta">links <b>'+(n.interactiveCounts.links||0)+'</b> · buttons <b>'+(n.interactiveCounts.buttons||0)+'</b> · forms <b>'+(n.interactiveCounts.forms||0)+'</b></div>'
    +(n.guardedButtons&&n.guardedButtons.length?'<div class="meta">🛑 guarded (not clicked): '+n.guardedButtons.map(esc).join(', ')+'</div>':'')
    +(n.bodySample?'<div class="excerpt">“'+esc(n.bodySample.slice(0,240))+'…”</div>':'')
    +(n.screenshot?'<img class="shot" loading="lazy" src="'+SHOT(n.screenshot)+'" onerror="this.style.display=\\'none\\'">':'')
    +'</div><h4 class="sec">Issues · '+mine.length+'</h4>'
    +(mine.length?mine.map(issueHtml).join(''):'<div class="empty">No issues on this state.</div>');
  highlightPath(id);}
function issueHtml(i){return '<div class="issue '+i.severity+'" data-node="'+i.nodeId+'"><div class="k"><span class="pill '+i.severity+'">'+i.severity+'</span>'+esc(i.kind)+'</div><div class="d">'+esc(i.detail||'')+'</div></div>';}
detailEl.innerHTML='<div class="empty">Select a card to trace its path, or open Audit / Filters.</div>';
cy.on('tap','node',(e)=>{switchTab('detail');showNode(e.target.id());});
cy.on('tap',(e)=>{if(e.target===cy)clearHighlight();});
cy.on('pan zoom',applyDim);

// color toggle
document.getElementById('colorBy').addEventListener('click',(e)=>{const b=e.target.closest('button');if(!b)return;
  colorMode=b.dataset.mode;document.querySelectorAll('#colorBy button').forEach(x=>x.classList.toggle('on',x===b));
  updateCardColors();renderLegend();renderFilters();});
renderLegend();

// zoom
document.getElementById('zin').onclick=()=>cy.zoom(cy.zoom()*1.25);
document.getElementById('zout').onclick=()=>cy.zoom(cy.zoom()/1.25);
document.getElementById('zfit').onclick=fit;

// issues tab
document.getElementById('issues').innerHTML=DATA.issues.length?DATA.issues.map(issueHtml).join(''):'<div class="empty">No issues found.</div>';
document.getElementById('issues').addEventListener('click',(e)=>{const el=e.target.closest('.issue');if(!el)return;
  const id=el.getAttribute('data-node');cy.animate({center:{eles:cy.getElementById(id)},zoom:1.1},{duration:300});switchTab('detail');showNode(id);});

// filters tab
const filtersEl=document.getElementById('filters');
const activeFlows=new Set(flowKeys);
function renderFilters(){filtersEl.innerHTML='<p class="group-label">Legend · status</p>'
  +'<div class="legend">'+Object.entries(STATUS).map(([k,c])=>'<span><span class="sw" style="background:'+c+'"></span>'+k+'</span>').join('')+'</div>'
  +'<p class="group-label" style="margin-top:18px">Flows · click to filter</p><div class="chips">'
  +flowKeys.map(f=>'<span class="chip '+(activeFlows.has(f)?'on':'')+'" data-flow="'+esc(f)+'"><span class="sw" style="background:'+FLOW_COLOR[f]+'"></span>'+esc(f)+' · '+DATA.flows[f].pages.length+'</span>').join('')+'</div>';}
renderFilters();
filtersEl.addEventListener('click',(e)=>{const c=e.target.closest('.chip');if(!c)return;const f=c.getAttribute('data-flow');
  activeFlows.has(f)?activeFlows.delete(f):activeFlows.add(f);
  pathSet=null;selId=null;cy.edges().removeClass('faded on-path');applyDim();renderFilters();});

// tabs
function switchTab(t){document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.dataset.tab===t));
  ['detail','issues','filters'].forEach(id=>document.getElementById(id).style.display=id===t?'':'none');}
document.querySelectorAll('.tab').forEach(x=>x.addEventListener('click',()=>switchTab(x.dataset.tab)));

// search
document.getElementById('q').addEventListener('input',(e)=>{const q=e.target.value.trim().toLowerCase();
  document.querySelectorAll('.gnode').forEach(el=>{const n=DATA.nodes[el.getAttribute('data-id')];
    const hay=(labelFor(n)+' '+n.url+' '+n.flow+' '+(n.bodySample||'')).toLowerCase();
    el.classList.toggle('hit',!!q&&hay.includes(q));});});
</script>
</body></html>`;

writeFileSync(OUT, html);
console.log(`\n✓ Dashboard (card nodes, Understand-Anything style) → ${OUT}`);
console.log(`  Open it:  npm run open\n`);
