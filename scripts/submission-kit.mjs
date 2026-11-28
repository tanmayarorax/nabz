// Builds docs/submission-kit.html: one screen per dashboard form, every field pre-filled from
// docs/ROUND1.md and docs/ROUND2.md (the ```text blocks), with word counts and copy buttons.
// usage: node scripts/submission-kit.mjs
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../docs/${f}`, import.meta.url), 'utf8');
/** Each "## heading" followed by a ```text block -> {heading, text}. */
const blocks = (md) => [...md.matchAll(/^## (.+)\n[\s\S]*?```text\n([\s\S]*?)```/gm)].map((m) => ({ heading: m[1].trim(), text: m[2].trim() }));
const words = (t) => t.split(/\s+/).filter(Boolean).length;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const r1 = blocks(read('ROUND1.md'));
const r2 = blocks(read('ROUND2.md'));
const pick = (list, re) => { const b = list.find((x) => re.test(x.heading)); if (!b) throw new Error(`missing block ${re}`); return b.text; };

const screens = [
  { id: 'idea', tab: 'R1 · 1 Idea', title: 'Activity 1 · Idea', note: 'Unlocks first. 0 points, must pass the quality check.',
    fields: [{ label: 'Idea', text: pick(r1, /Activity 1/), limit: 500 }] },
  { id: 'prompt', tab: 'R1 · 2 Prompt', title: 'Activity 2 · Prompt', note: 'Unlocks after Idea. 50 points. An accepted Prompt is final.',
    fields: [{ label: 'Prompt', text: pick(r1, /Activity 2/), limit: 1000 }] },
  { id: 'impact', tab: 'R1 · 3 Impact', title: 'Activity 3 · Impact', note: 'Unlocks after Prompt. 25 points.',
    fields: [{ label: 'Impact', text: pick(r1, /Activity 3/), limit: 1000 }] },
  { id: 'r2', tab: 'Round 2', title: 'Round 2 · the build (27–29 Nov)', note: 'Opens 27 Nov. 90% of the final score.',
    fields: [
      { label: 'Basis (extend R1 or new)', text: pick(r2, /^basis/) },
      { label: 'The pain point being solved', text: pick(r2, /^r2Pain/) },
      { label: "Your solution's impact in India", text: pick(r2, /^r2Impact/) },
      { label: '3-minute recording link', text: pick(r2, /^r2Video/) },
      { label: 'GitHub project link', text: pick(r2, /^r2Repo/) },
      { label: 'How you used Wispr Flow to build', text: pick(r2, /^r2Wispr/) },
    ] },
];

const field = (f, i) => {
  const n = words(f.text);
  const blocked = /REPO_URL|OWNER TO CONFIRM/.test(f.text);
  const over = f.limit && n > f.limit;
  const badge = blocked ? '<b class="warn">needs the repo link</b>' : over ? `<b class="warn">${n} / ${f.limit} words: over</b>` : n < 5 ? '' : `<b class="ok">${n}${f.limit ? ` / ${f.limit}` : ''} words</b>`;
  return `<div class="field"><div class="row"><label for="f${i}">${esc(f.label)}</label>${badge}<button data-copy="f${i}">Copy</button></div>
<textarea id="f${i}" readonly rows="${Math.min(22, Math.max(1, Math.ceil(f.text.length / 95) + f.text.split('\n').length - 1))}">${esc(f.text)}</textarea></div>`;
};

let k = 0;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nabz · submission kit</title><style>
:root{--paper:#FAF6EF;--ink:#1C1A17;--pulse:#0F5257;--mari:#E8A33D;--red:#C8102E;--ok:#0F5257}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
header{padding:20px 24px 0;max-width:980px;margin:auto}h1{margin:0;font:600 28px/1.2 Georgia,serif}header p{margin:6px 0 0;color:#5c574f}
nav{display:flex;gap:8px;flex-wrap:wrap;max-width:980px;margin:16px auto 0;padding:0 24px}
nav button{border:1.5px solid var(--ink);background:none;border-radius:999px;padding:8px 16px;font:inherit;cursor:pointer}
nav button[aria-selected=true]{background:var(--pulse);border-color:var(--pulse);color:#fff}
main{max-width:980px;margin:auto;padding:16px 24px 48px}section{display:none}section.on{display:block}
h2{font:600 22px Georgia,serif;margin:12px 0 2px}.note{margin:0 0 16px;color:#5c574f}
.field{background:#fff;border:1px solid #e4ddd0;border-radius:14px;padding:14px;margin:0 0 14px}
.row{display:flex;align-items:center;gap:12px;margin-bottom:8px}label{font-weight:600;flex:1}
b.ok{color:var(--ok);font-size:14px}b.warn{color:var(--red);font-size:14px}
.row button{border:0;background:var(--ink);color:#fff;border-radius:8px;padding:6px 14px;font:inherit;cursor:pointer}
.row button.done{background:var(--pulse)}textarea{width:100%;border:1px solid #e4ddd0;border-radius:10px;padding:10px;font-family:inherit;font-size:15px;line-height:1.55;resize:vertical;background:#fdfbf7}
@media (max-width:600px){.row{flex-wrap:wrap}label{flex-basis:100%}}
</style></head><body>
<header><h1>Nabz · submission kit</h1><p>India Runs on Voice · Himani's team. Every dashboard form, filled. Copy each field into the matching box, in order.</p></header>
<nav role="tablist">${screens.map((s, i) => `<button role="tab" aria-selected="${i === 0}" data-s="${s.id}">${esc(s.tab)}</button>`).join('')}</nav>
<main>${screens.map((s, i) => `<section id="${s.id}" class="${i === 0 ? 'on' : ''}"><h2>${esc(s.title)}</h2><p class="note">${esc(s.note)}</p>${s.fields.map((f) => field(f, k++)).join('')}</section>`).join('')}</main>
<script>
document.querySelectorAll('nav button').forEach((b)=>b.onclick=()=>{document.querySelectorAll('nav button').forEach((x)=>x.setAttribute('aria-selected',x===b));document.querySelectorAll('section').forEach((s)=>s.classList.toggle('on',s.id===b.dataset.s));});
document.querySelectorAll('[data-copy]').forEach((b)=>b.onclick=async()=>{await navigator.clipboard.writeText(document.getElementById(b.dataset.copy).value);b.textContent='Copied';b.classList.add('done');setTimeout(()=>{b.textContent='Copy';b.classList.remove('done')},1500);});
</script></body></html>`;

fs.writeFileSync(new URL('../docs/submission-kit.html', import.meta.url), html);
console.log(screens.map((s) => `${s.tab}: ${s.fields.map((f) => `${f.label.slice(0, 18)}=${words(f.text)}w`).join(', ')}`).join('\n'));
