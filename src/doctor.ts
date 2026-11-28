/// <reference types="vite/client" />
// ^ CSS side-effect imports need Vite's types; tsconfig "types" lists only node (lead: add "vite/client" there).
// Doctor view (#d=<payload>) and the doctor's queue (#doctor).
// Built for a doctor with 80 patients a day: the one-liner and the flags first, the month in two charts, then the
// patient's own words. Everything in the payload is patient-controlled, so every string goes through esc().
// Pure HTML builders are exported for tests; renderDoctor / renderDoctorQueue add the DOM behaviour.
import './tokens.css';
import './doctor.css';
import type { Checkin, Lang, Profile, Stats, Sugar, TrendFlag } from './types.js';
import { decodeHandoff } from './handoff.js';
import { stats, ymd } from './history.js';
import { doctorSummary, oneLiner } from './summary.js';
import { stripFillers } from './symptoms.js';
import { toFhirBundle } from './fhir.js';
import { sugarAbove, sugarBelow } from './flags.js';

// ---------- small pure helpers ----------

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const toDate = (iso: string): Date => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const isoOf = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fmtDay = (iso: string): string => { const d = toDate(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const fmtLong = (iso: string): string => { const d = toDate(iso); return `${WEEKDAYS[d.getDay()]} ${fmtDay(iso)}`; };
const fmtRange = (a: string, b: string): string => `${fmtDay(a)} – ${fmtDay(b)} ${toDate(b).getFullYear()}`;

const LANG_EN: Record<Lang, string> = { ta: 'Tamil', hi: 'Hindi', en: 'English', bn: 'Bengali', te: 'Telugu', kn: 'Kannada', mr: 'Marathi' };
const SUGAR_KIND: Record<string, string> = { fasting: 'Fasting', post_meal: 'After-food', random: 'Random' };
/** "above 400" as she said it: a bound shows as >400, never as a plain 400. */
const sugarText = (s: Sugar): string => `${s.cmp === 'above' ? '>' : s.cmp === 'below' ? '<' : ''}${s.mgdl}`;

/** Wraps each removed filler (in order, whole words) in <s class="filler">; everything else is escaped. */
export function strikeFillers(raw: string, removed: string[]): string {
  const low = raw.toLowerCase();
  const isWord = (ch: string | undefined): boolean => !!ch && /[\p{L}\p{M}\p{N}]/u.test(ch);
  let out = '';
  let pos = 0;
  for (const f of removed) {
    const needle = f.toLowerCase().trim();
    if (!needle) continue;
    let at = low.indexOf(needle, pos);
    while (at !== -1 && (isWord(raw[at - 1]) || isWord(raw[at + needle.length]))) at = low.indexOf(needle, at + 1);
    if (at === -1) continue;
    out += esc(raw.slice(pos, at)) + `<s class="filler">${esc(raw.slice(at, at + needle.length))}</s>`;
    pos = at + needle.length;
  }
  return out + esc(raw.slice(pos));
}

const medName = (p: Profile, id: string): string => {
  const m = p.meds.find((x) => x.id === id);
  return m?.generic ?? m?.raw ?? id;
};

/** Deterministic doctor English for one day, used when the check-in has no AI cleanEn. Never a verdict. */
export function plainEnglish(c: Checkin, p: Profile): string {
  const out: string[] = [];
  if (c.bp) out.push(`BP ${c.bp.sys}/${c.bp.dia}${c.bp.pulse ? `, pulse ${c.bp.pulse}` : ''}.`);
  if (c.sugar) out.push(`${SUGAR_KIND[c.sugar.kind] ?? 'Random'} sugar ${sugarText(c.sugar)} mg/dL.`);
  const present = c.symptoms.filter((s) => !s.negated).map((s) => s.en.toLowerCase() + (s.source === 'ai' ? ' (AI)' : ''));
  const denied = c.symptoms.filter((s) => s.negated).map((s) => s.en.toLowerCase());
  if (present.length) out.push(`Reports ${present.join(', ')}.`);
  if (denied.length) out.push(`Denies ${denied.join(', ')}.`);
  const meds = Object.entries(c.medsTaken);
  const missed = meds.filter(([, t]) => !t).map(([id]) => medName(p, id));
  if (missed.length) out.push(`Missed ${missed.join(', ')}.`);
  else if (meds.length) out.push('Took all medicines.');
  return out.join(' ') || 'Check-in logged.';
}

export interface Day { date: string; c?: Checkin }

/** `n` consecutive days ending at the latest check-in, one entry per day (gaps have no c). */
export function lastDays(history: Checkin[], n = 30): Day[] {
  if (!history.length) return [];
  const byDate = new Map(history.map((c) => [c.date, c]));
  const end = [...byDate.keys()].sort().at(-1) as string;
  const e = toDate(end);
  const out: Day[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = isoOf(new Date(e.getFullYear(), e.getMonth(), e.getDate() - i));
    out.push({ date, c: byDate.get(date) });
  }
  return out;
}

// ---------- charts (hand-rolled SVG) ----------

const PAD = { l: 38, r: 12, t: 12, b: 24 };
const r1 = (v: number): number => Math.round(v * 10) / 10;

function frame(days: Day[], w: number, h: number, lo: number, hi: number, guides: { v: number; strong?: boolean }[]) {
  const n = days.length;
  const step = (w - PAD.l - PAD.r) / n;
  const x = (i: number): number => r1(PAD.l + (i + 0.5) * step);
  const y = (v: number): number => r1(h - PAD.b - ((v - lo) / (hi - lo)) * (h - PAD.t - PAD.b));
  let g = '';
  for (const { v, strong } of guides) {
    g += `<line data-guide="${v}" class="guide${strong ? ' strong' : ''}" x1="${PAD.l}" x2="${w - PAD.r}" y1="${y(v)}" y2="${y(v)}"/>`;
    g += `<text class="ylab${strong ? ' strong' : ''}" x="${PAD.l - 7}" y="${r1(y(v) + 4)}" text-anchor="end">${v}</text>`;
  }
  for (let i = n - 1; i >= 0; i -= 7) {
    g += `<text class="xlab" x="${x(i)}" y="${h - 6}" text-anchor="middle">${fmtDay(days[i].date)}</text>`;
  }
  const open = `<svg class="chart" viewBox="0 0 ${w} ${h}" data-l="${PAD.l}" data-r="${PAD.r}" data-n="${n}" role="img"`;
  const close = `<line class="xh" x1="0" x2="0" y1="${PAD.t}" y2="${h - PAD.b}" visibility="hidden"/></svg>`;
  return { x, y, step, g, open, close };
}

export function bpChartSvg(days: Day[], w: number, h: number): string {
  const pts = days.map((d, i) => ({ i, d, bp: d.c?.bp })).filter((p) => p.bp);
  if (!pts.length) return '<p class="dempty">No BP readings in these 30 days.</p>';
  const maxSys = Math.max(...pts.map((p) => p.bp!.sys));
  const minDia = Math.min(...pts.map((p) => p.bp!.dia));
  const lo = Math.min(60, Math.floor((minDia - 10) / 20) * 20);
  const hi = Math.max(200, Math.ceil((maxSys + 10) / 20) * 20);
  const f = frame(days, w, h, lo, hi, [{ v: 90 }, { v: 110, strong: true }, { v: 140 }, { v: 180, strong: true }]);
  // Faint band joining consecutive days, so the month reads as a trend; each day is a sys–dia capsule on top.
  let band = '';
  let run: typeof pts = [];
  const flush = (): void => {
    if (run.length > 1) {
      const top = run.map((p) => `${f.x(p.i)},${f.y(p.bp!.sys)}`);
      const bot = run.map((p) => `${f.x(p.i)},${f.y(p.bp!.dia)}`).reverse();
      band += `<polygon class="band" points="${[...top, ...bot].join(' ')}"/>`;
    }
    run = [];
  };
  for (const p of pts) { if (run.length && p.i !== run[run.length - 1].i + 1) flush(); run.push(p); }
  flush();
  const cw = r1(Math.max(3, Math.min(10, f.step * 0.46)));
  // Decoration only: a gradient for the capsules and the ≥180 zone, ids scoped by size (screen and print copies differ).
  const gid = `nzb${w}x${h}`;
  const defs = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8B7CF6"/><stop offset="1" stop-color="#151A12"/></linearGradient></defs>`;
  const zone = `<rect class="zone" x="${PAD.l}" y="${PAD.t}" width="${w - PAD.l - PAD.r}" height="${r1(Math.max(0, f.y(180) - PAD.t))}"/>`
    + `<text class="zlab" x="${PAD.l + 8}" y="${r1(f.y(180) - 6)}">≥180/110</text>`;
  let caps = '';
  for (const p of pts) {
    const { sys, dia } = p.bp!;
    const high = sys >= 180 || dia >= 110;
    const yt = f.y(sys);
    const yb = f.y(dia);
    caps += `<rect class="cap${high ? ' high' : ''}"${high ? '' : ` fill="url(#${gid})"`} x="${r1(f.x(p.i) - cw / 2)}" y="${yt}" width="${cw}" height="${r1(Math.max(yb - yt, cw))}" rx="${r1(cw / 2)}"/>`;
    if (high) caps += `<circle class="hi" cx="${f.x(p.i)}" cy="${r1(yt - cw / 2 - 5)}" r="${r1(Math.min(4, cw / 2 + 1))}"/>`;
    if (p.d.c?.triage.level === 'emergency') caps += `<circle class="em" cx="${f.x(p.i)}" cy="${r1((yt + yb) / 2)}" r="${r1(cw + 3)}"/>`;
  }
  return `${f.open} aria-label="Blood pressure, ${pts.length} readings over ${days.length} days">${defs}${zone}${f.g}${band}${caps}${f.close}`;
}

export function sugarChartSvg(days: Day[], w: number, h: number): string {
  const pts = days.map((d, i) => ({ i, s: d.c?.sugar })).filter((p) => p.s);
  if (!pts.length) return '<p class="dempty">No sugar readings in these 30 days.</p>';
  const max = Math.max(...pts.map((p) => p.s!.mgdl));
  const min = Math.min(...pts.map((p) => p.s!.mgdl));
  const lo = Math.min(40, Math.floor((min - 10) / 20) * 20);
  const hi = Math.max(250, Math.ceil((max + 20) / 50) * 50);
  const guides = [{ v: 70, strong: true }, { v: 180 }];
  if (hi > 300) guides.push({ v: 300, strong: true });
  const f = frame(days, w, h, lo, hi, guides);
  const gid = `nzs${w}x${h}`;
  const base = f.y(lo);
  let lines = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#151A12" stop-opacity=".28"/><stop offset="1" stop-color="#151A12" stop-opacity="0"/></linearGradient></defs>`
    + `<rect class="zone" x="${PAD.l}" y="${f.y(70)}" width="${w - PAD.l - PAD.r}" height="${r1(base - f.y(70))}"/>`
    + `<text class="zlab" x="${PAD.l + 8}" y="${r1(f.y(70) + 15)}">below 70</text>`;
  for (const kind of ['fasting', 'post_meal'] as const) {
    const k = pts.filter((p) => p.s!.kind === kind);
    if (k.length > 1 && kind === 'fasting') {
      lines += `<polygon class="area" fill="url(#${gid})" points="${f.x(k[0].i)},${base} ${k.map((p) => `${f.x(p.i)},${f.y(p.s!.mgdl)}`).join(' ')} ${f.x(k[k.length - 1].i)},${base}"/>`;
    }
    if (k.length > 1) lines += `<polyline class="trend ${kind}" points="${k.map((p) => `${f.x(p.i)},${f.y(p.s!.mgdl)}`).join(' ')}"/>`;
  }
  let dots = '';
  for (const p of pts) {
    const { mgdl, kind } = p.s!;
    const cx = f.x(p.i);
    const cy = f.y(mgdl);
    if (sugarBelow(p.s!, 70)) dots += `<circle class="lo" cx="${cx}" cy="${cy}" r="9"/>`;
    else if (sugarAbove(p.s!, 300)) dots += `<circle class="hi" cx="${cx}" cy="${cy}" r="9"/>`;
    dots += kind === 'random'
      ? `<rect class="dot random" x="${r1(cx - 3.5)}" y="${r1(cy - 3.5)}" width="7" height="7"/>`
      : `<circle class="dot ${kind === 'post_meal' ? 'post_meal' : 'fasting'}" cx="${cx}" cy="${cy}" r="4.5"/>`;
  }
  return `${f.open} aria-label="Blood sugar, ${pts.length} readings over ${days.length} days">${f.g}${lines}${dots}${f.close}`;
}

// ---------- lists ----------

export function adherenceHtml(p: Profile, days: Day[], adherence: Record<string, number>): string {
  if (!p.meds.length) return '<p class="dempty">No medicines on the profile.</p>';
  return p.meds.map((m) => {
    const cells = days.map((d) => {
      const t = d.c?.medsTaken[m.id];
      const cls = t === true ? 'taken' : t === false ? 'miss' : 'none';
      const word = t === true ? 'taken' : t === false ? 'missed' : 'no answer';
      return `<i class="cell ${cls}" title="${fmtDay(d.date)}: ${word}"></i>`;
    }).join('');
    const a = adherence[m.id];
    const pct = typeof a === 'number' && Number.isFinite(a) ? Math.round(a * 100) : null;
    const generic = [m.generic, m.strength].filter(Boolean).join(' ');
    return `<div class="med">
      <div class="med-name"><b>${esc(m.raw)}</b>${generic ? `<span class="arrow" aria-label="is">→</span><span>${esc(generic)}</span>` : ''}${m.drugClass ? `<small>${esc(m.drugClass)}</small>` : ''}</div>
      <div class="med-row"><div class="strip" style="--n:${days.length}" role="img" aria-label="${esc(m.raw)}: taken on ${days.filter((d) => d.c?.medsTaken[m.id] === true).length} of ${days.length} days">${cells}</div>
      <span class="pct${pct !== null && pct < 80 ? ' low' : ''}">${pct === null ? '—' : `${pct}%`}</span></div>
    </div>`;
  }).join('');
}

export function symptomDaysHtml(days: Day[]): string {
  const by = new Map<string, { en: string; dates: string[]; ai: boolean }>();
  for (const d of days) {
    for (const s of d.c?.symptoms ?? []) {
      if (s.negated) continue;
      const e = by.get(s.id) ?? { en: s.en, dates: [], ai: false };
      if (!e.dates.includes(d.date)) e.dates.push(d.date);
      e.ai ||= s.source === 'ai';
      by.set(s.id, e);
    }
  }
  if (!by.size) return '<p class="dempty">No symptoms reported in these 30 days.</p>';
  const rows = [...by.values()].sort((a, b) => b.dates.length - a.dates.length || a.en.localeCompare(b.en));
  return `<ul class="rows">${rows.map((r) => `<li><span class="what">${esc(r.en)}${r.ai ? ' <em class="ai">AI</em>' : ''}</span>
    <span class="count">${r.dates.length} ${r.dates.length === 1 ? 'day' : 'days'}</span>
    <span class="when">${r.dates.map(fmtDay).join(', ')}</span></li>`).join('')}</ul>`;
}

export function flagsHtml(days: Day[], trend: TrendFlag[]): string {
  const rows: { date: string; kind: 'emergency' | 'check_today' | 'trend'; en: string }[] = [];
  for (const d of days) for (const f of d.c?.triage.flags ?? []) rows.push({ date: d.date, kind: f.level, en: f.en });
  for (const t of trend) rows.push({ date: t.since ?? '', kind: 'trend', en: t.en });
  if (!rows.length) return '<p class="dempty">No flags in these 30 days.</p>';
  const rank = { emergency: 0, check_today: 1, trend: 2 };
  rows.sort((a, b) => b.date.localeCompare(a.date) || rank[a.kind] - rank[b.kind]);
  const label = { emergency: 'Emergency', check_today: 'Check today', trend: 'Trend' };
  return `<ul class="rows flags">${rows.map((r) => `<li class="${r.kind}">
    <span class="when">${r.date ? fmtDay(r.date) : '30 d'}</span><span class="pill ${r.kind}">${label[r.kind]}</span>
    <span class="what">${esc(r.en)}</span></li>`).join('')}</ul>`;
}

const STEP_EN: Record<string, string> = {
  bp: 'BP', sugar: 'Sugar', meds: 'Medicines', symptoms: 'Symptoms', onb_conditions: 'Conditions', onb_meds: 'Medicines',
};
type Strip = (text: string, lang?: Lang) => { clean: string; removed: string[] };

/** "What she said → Clean English": the patient's own words with fillers struck, beside the English for the doctor. */
export function saidPanelHtml(days: Day[], p: Profile, strip: Strip = stripFillers, show = 6): string {
  const said = days.filter((d) => d.c && d.c.utterances.some((u) => u.raw.trim())).reverse();
  let fillers = 0;
  const rows = said.map((d) => {
    const c = d.c as Checkin;
    const lines = c.utterances.filter((u) => u.raw.trim()).map((u) => {
      let removed: string[] = [];
      try { removed = strip(u.raw, p.lang).removed; } catch { /* stripFillers not ready: show the words unstruck */ }
      fillers += removed.length;
      return `<p><span class="step">${STEP_EN[u.step] ?? ''}</span><span class="raw" lang="${p.lang}">${strikeFillers(u.raw, removed)}</span></p>`;
    }).join('');
    const ai = !!c.cleanEn?.trim();
    const level = c.triage.level !== 'logged'
      ? `<span class="pill ${c.triage.level}">${c.triage.level === 'emergency' ? 'Emergency' : 'Check today'}</span>` : '';
    return `<li><div class="said-date">${fmtLong(d.date)}${level}</div>
      <div class="said-raw">${lines}</div>
      <div class="said-arrow" aria-hidden="true"><svg viewBox="0 0 24 12"><path d="M0 6h21M16 1l5 5-5 5"/></svg></div>
      <div class="said-clean"><p>${esc(ai ? (c.cleanEn as string).trim() : plainEnglish(c, p))}</p>
        <span class="src">${ai ? 'AI clean-up, checked' : 'From the rules'}</span></div></li>`;
  });
  const who = p.sex === 'male' ? 'he' : p.sex === 'female' ? 'she' : 'they';
  if (!rows.length) {
    return `<header><h2>What ${who} said <span aria-hidden="true">→</span> Clean English</h2></header>
      <p class="dempty">No spoken words in these 30 days.</p>`;
  }
  const more = rows.length > show
    ? `<details><summary>${rows.length - show} earlier ${rows.length - show === 1 ? 'day' : 'days'}</summary><ol class="said-list">${rows.slice(show).join('')}</ol></details>` : '';
  return `<header><h2>What ${who} said <span aria-hidden="true">→</span> Clean English</h2>
      <p class="said-meta">${esc(LANG_EN[p.lang])} as spoken, fillers struck through. <b class="filler-count">${fillers} ${fillers === 1 ? 'filler' : 'fillers'} removed</b></p></header>
    <ol class="said-list">${rows.slice(0, show).join('')}</ol>${more}`;
}

// ---------- the doctor's queue (this device only) ----------

const QKEY = 'nabz.doctorQueue';
export interface QueueItem { id: string; payload: string; summary: string; lastDate: string; addedAt: string; label?: string }

function hashId(s: string): string {
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
const store = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function queueList(s: Storage | null = store()): QueueItem[] {
  try {
    const v: unknown = JSON.parse(s?.getItem(QKEY) ?? '[]');
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is QueueItem => !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.payload === 'string'
      && typeof x.summary === 'string' && typeof x.lastDate === 'string' && typeof x.addedAt === 'string');
  } catch { return []; }
}
const save = (l: QueueItem[], s: Storage | null): void => { try { s?.setItem(QKEY, JSON.stringify(l)); } catch { /* full or blocked */ } };

export function queueAdd(item: { payload: string; summary: string; lastDate: string }, s: Storage | null = store(), now = new Date()): QueueItem {
  const id = hashId(item.payload);
  const old = queueList(s).filter((x) => x.id !== id);
  const prev = queueList(s).find((x) => x.id === id);
  const q: QueueItem = { ...item, id, addedAt: now.toISOString(), ...(prev?.label ? { label: prev.label } : {}) };
  save([q, ...old], s);
  return q;
}
export const queueHas = (payload: string, s: Storage | null = store()): boolean => queueList(s).some((x) => x.id === hashId(payload));
export function queueRemove(id: string, s: Storage | null = store()): void { save(queueList(s).filter((x) => x.id !== id), s); }
export function queueRename(id: string, label: string, s: Storage | null = store()): void {
  save(queueList(s).map((x) => (x.id === id ? { ...x, label: label.trim().slice(0, 60) } : x)), s);
}

// ---------- DOM ----------

const ICON = {
  print: '<path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2M7 14h10v7H7z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 19h16"/>',
  queue: '<path d="M4 6h16M4 12h10M4 18h7M17 15v6m-3-3h6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  flag: '<path d="M5 21V4m0 0h11l-2 4 2 4H5"/>',
};
const icon = (k: keyof typeof ICON): string =>
  `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;

function errorState(root: HTMLElement, title: string, body: string): void {
  root.innerHTML = `<main class="dr dr-error" role="alert"><div class="err-card">
    <svg class="err-mark" viewBox="0 0 48 48" aria-hidden="true"><path d="M4 26h9l4-10 6 20 5-14 3 4h13"/></svg>
    <h1>${esc(title)}</h1><p>${esc(body)}</p>
    <a class="dbtn" href="#doctor">${icon('queue')}Open my patient queue</a></div>
    <footer class="dr-foot">Not a medical device. In an emergency call 108 / 112.</footer></main>`;
}

function describeDay(d: Day, p: Profile): string {
  const c = d.c;
  if (!c) return `${fmtLong(d.date)}\nNo check-in`;
  const bits = [fmtLong(d.date)];
  if (c.bp) bits.push(`BP ${c.bp.sys}/${c.bp.dia}${c.bp.pulse ? ` · pulse ${c.bp.pulse}` : ''}`);
  if (c.sugar) bits.push(`${SUGAR_KIND[c.sugar.kind] ?? 'Random'} sugar ${sugarText(c.sugar)}`);
  const sym = c.symptoms.filter((s) => !s.negated).map((s) => s.en);
  if (sym.length) bits.push(sym.join(', '));
  const missed = Object.entries(c.medsTaken).filter(([, t]) => !t).map(([id]) => medName(p, id));
  if (missed.length) bits.push(`Missed ${missed.join(', ')}`);
  if (c.triage.level !== 'logged') bits.push(c.triage.level === 'emergency' ? 'EMERGENCY' : 'Check today');
  return bits.join('\n');
}

/** Hover, tap and arrow keys move a crosshair and a tooltip over the chart's days. */
function attachChart(wrap: HTMLElement, days: Day[], p: Profile): void {
  const svg = wrap.querySelector<SVGSVGElement>('svg.chart');
  const tip = wrap.querySelector<HTMLElement>('.tip');
  if (!svg || !tip) return;
  const l = Number(svg.dataset.l);
  const r = Number(svg.dataset.r);
  const n = Number(svg.dataset.n);
  const vb = svg.viewBox.baseVal;
  const xh = svg.querySelector<SVGLineElement>('.xh');
  let cur = -1;
  const show = (i: number): void => {
    cur = Math.max(0, Math.min(n - 1, i));
    const x = l + (cur + 0.5) * ((vb.width - l - r) / n);
    xh?.setAttribute('x1', String(x));
    xh?.setAttribute('x2', String(x));
    xh?.setAttribute('visibility', 'visible');
    const [head, ...rest] = describeDay(days[cur], p).split('\n');
    tip.replaceChildren();
    const b = document.createElement('b');
    b.textContent = head;
    tip.append(b);
    for (const line of rest) { const s = document.createElement('span'); s.textContent = line; tip.append(s); }
    tip.hidden = false;
    const px = (x / vb.width) * svg.clientWidth;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(svg.clientWidth - half, px))}px`;
  };
  const hide = (): void => { tip.hidden = true; xh?.setAttribute('visibility', 'hidden'); };
  const at = (e: PointerEvent): number => {
    const box = svg.getBoundingClientRect();
    const vx = ((e.clientX - box.left) / box.width) * vb.width;
    return Math.floor((vx - l) / ((vb.width - l - r) / n));
  };
  svg.addEventListener('pointermove', (e) => show(at(e)));
  svg.addEventListener('pointerdown', (e) => show(at(e)));
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      show(cur < 0 ? n - 1 : cur + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (e.key === 'Escape') hide();
  });
  wrap.addEventListener('focus', () => show(cur < 0 ? n - 1 : cur));
  wrap.addEventListener('blur', hide);
}

function drawCharts(root: HTMLElement, days: Day[], p: Profile): void {
  for (const wrap of root.querySelectorAll<HTMLElement>('.chart-wrap')) {
    const w = Math.max(280, Math.round(wrap.clientWidth || 640));
    const kind = wrap.dataset.kind;
    const h = kind === 'bp' ? (w < 520 ? 210 : 290) : (w < 520 ? 170 : 230);
    const html = kind === 'bp' ? bpChartSvg(days, w, h) : sugarChartSvg(days, w, h);
    wrap.innerHTML = `${html}<div class="tip" hidden></div>`;
    attachChart(wrap, days, p);
  }
}

function flash(btn: HTMLButtonElement, text: string): void {
  const label = btn.querySelector('.dbtn-t');
  if (!label) return;
  const old = label.textContent;
  label.textContent = text;
  btn.classList.add('done');
  setTimeout(() => { label.textContent = old; btn.classList.remove('done'); }, 1800);
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* insecure context or denied */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

const COND_EN: Record<string, string> = {
  hypertension: 'Hypertension', diabetes: 'Diabetes', heart_disease: 'Heart disease', kidney_disease: 'Kidney disease',
  thyroid: 'Thyroid', asthma_copd: 'Asthma / COPD', stroke_history: 'Past stroke', high_cholesterol: 'High cholesterol',
};

export async function renderDoctor(root: HTMLElement, payload: string): Promise<void> {
  document.title = 'Patient report · Nabz';
  root.innerHTML = `<main class="dr" aria-busy="true"><div class="skel skel-line"></div><div class="skel skel-hero"></div>
    <div class="skel-grid"><div class="skel skel-chart"></div><div class="skel skel-side"></div></div></main>`;
  if (!payload.trim()) {
    errorState(root, 'This link has no patient data', 'Ask the patient to open Nabz and tap “Show my doctor”, then scan the new QR code or open the new link.');
    return;
  }
  let data: { profile: Profile; history: Checkin[] } | null = null;
  try { data = await decodeHandoff(payload); } catch { data = null; }
  if (!data || !data.profile || !Array.isArray(data.history)) {
    errorState(root, 'This link could not be read', 'It may have been cut short when it was copied or forwarded. Ask the patient to tap “Show my doctor” again and send a fresh link.');
    return;
  }
  try {
    paint(root, payload, data.profile, data.history);
  } catch {
    errorState(root, 'This report could not be displayed', 'The link opened, but its data is in a shape this version of Nabz does not read. Ask the patient to update the app and send a fresh link.');
  }
}

// Print gets its own fixed-size charts (A4 text width at 96 dpi), so the page fits one sheet whatever the screen was.
const PRINT_W = 700;

function paint(root: HTMLElement, payload: string, p: Profile, history: Checkin[]): void {
  const sorted = [...history].sort((a, b) => a.date.localeCompare(b.date));
  const days = lastDays(sorted, 30);
  if (!days.length) {
    errorState(root, 'No check-ins yet', 'The patient has not finished a check-in yet. The report fills in after the first one.');
    return;
  }
  const end = days[days.length - 1].date;
  const inWindow = sorted.filter((c) => c.date >= days[0].date);
  const s: Stats = stats(sorted, p, 30, new Date(`${end}T23:59:59`));
  const line = oneLiner(p, s);
  const logged = days.filter((d) => d.c).length;
  const conds = p.conditions.map((c) => COND_EN[c] ?? c).join(' · ');
  const bpSub = [s.bpAvg && `avg ${s.bpAvg.sys}/${s.bpAvg.dia}`, s.bpAvg7 && `7-day ${s.bpAvg7.sys}/${s.bpAvg7.dia}`,
    `${s.bpHighCount} ${s.bpHighCount === 1 ? 'reading' : 'readings'} ≥180/110`].filter(Boolean).join(' · ');
  const sgSub = [s.sugarAvgFasting !== undefined && `fasting avg ${Math.round(s.sugarAvgFasting)}`,
    s.sugarAvgPost !== undefined && `after-food avg ${Math.round(s.sugarAvgPost)}`,
    `${s.hypoCount} below 70`].filter(Boolean).join(' · ');
  const chips = s.trendFlags.length
    ? s.trendFlags.map((t) => `<li class="dchip">${icon('flag')}${esc(t.en)}</li>`).join('')
    : '<li class="dchip quiet">No trend flags in 30 days</li>';
  const inQueue = queueHas(payload);
  // KPI tiles show numbers already in the stats; the arrow uses the one-liner's rule (7-day systolic ±5 vs the window).
  const bpN = days.filter((d) => d.c?.bp).length;
  const dSys = s.bpAvg && s.bpAvg7 ? s.bpAvg7.sys - s.bpAvg.sys : 0;
  const trend = dSys >= 5 ? ['up', '↑', 'rising'] : dSys <= -5 ? ['down', '↓', 'falling'] : ['flat', '→', 'steady'];
  const sysPts = days.map((d, i) => ({ i, v: d.c?.bp?.sys })).filter((q): q is { i: number; v: number } => q.v !== undefined);
  const spark = sysPts.length > 1
    ? `<svg class="kpi-spark" viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true"><polyline points="${sysPts.map((q) => `${r1((q.i / (days.length - 1)) * 120)},${r1(38 - ((Math.min(200, Math.max(110, q.v)) - 110) / 90) * 36)}`).join(' ')}"/></svg>` : '';
  const adhTiles = p.meds.map((m) => {
    const a = s.adherence[m.id];
    const v = typeof a === 'number' && Number.isFinite(a) ? Math.round(a * 100) : null;
    return `<li class="${v !== null && v < 80 ? 'low' : ''}"><span class="kpi-med">${esc(m.generic ?? m.raw)}</span>
      <b>${v === null ? '—' : `${v}<small>%</small>`}</b><i class="kpi-bar" style="--p:${v ?? 0}%" aria-hidden="true"></i></li>`;
  }).join('');
  const kpis = `<section class="kpis" aria-label="Key numbers, last ${days.length} days">
    <article class="kpi kpi-bp"><p class="kpi-k">Average BP <span>${days.length} days</span></p>
      <p class="kpi-v"><b>${s.bpAvg ? `${s.bpAvg.sys}/${s.bpAvg.dia}` : '—'}</b><small>mmHg</small>${s.bpAvg7 ? `<span class="kpi-trend ${trend[0]}" title="7-day average ${trend[2]}">${trend[1]}</span>` : ''}</p>
      <p class="kpi-s">${s.bpAvg7 ? `7-day ${s.bpAvg7.sys}/${s.bpAvg7.dia}` : '&nbsp;'}</p>${spark}</article>
    <article class="kpi kpi-high${s.bpHighCount ? ' warn' : ''}"><p class="kpi-k">Readings ≥180/110</p>
      <p class="kpi-v"><b>${s.bpHighCount}</b><small>of ${bpN}</small></p><p class="kpi-s">BP readings</p></article>
    <article class="kpi kpi-sugar"><p class="kpi-k">Fasting sugar avg</p>
      <p class="kpi-v"><b>${s.sugarAvgFasting !== undefined ? Math.round(s.sugarAvgFasting) : '—'}</b><small>mg/dL</small></p>
      <p class="kpi-s">${[s.sugarAvgPost !== undefined && `after-food ${Math.round(s.sugarAvgPost)}`, `${s.hypoCount} below 70`].filter(Boolean).join(' · ')}</p></article>
    <article class="kpi kpi-adh"><p class="kpi-k">Adherence</p>${adhTiles ? `<ul>${adhTiles}</ul>` : '<p class="kpi-s">No medicines on the profile.</p>'}</article>
  </section>`;

  root.innerHTML = `<main class="dr">
  <header class="dr-top">
    <div class="who">
      <p class="dbrand"><svg viewBox="0 0 48 20" aria-hidden="true"><path d="M1 11h10l3-7 5 13 4-9 2 3h22"/></svg>Nabz · 30-day report</p>
      <p class="meta"><span>${fmtRange(days[0].date, end)}</span><span>${logged} of ${days.length} days logged</span><span>Spoken in ${esc(LANG_EN[p.lang])}</span>${conds ? `<span>${esc(conds)}</span>` : ''}</p>
    </div>
    <nav class="dactions" aria-label="Report actions">
      <button type="button" class="dbtn" data-act="print">${icon('print')}<span class="dbtn-t">Print</span></button>
      <button type="button" class="dbtn" data-act="copy">${icon('copy')}<span class="dbtn-t">Copy summary</span></button>
      <button type="button" class="dbtn" data-act="fhir">${icon('download')}<span class="dbtn-t">FHIR R4</span></button>
      <button type="button" class="dbtn primary${inQueue ? ' done' : ''}" data-act="queue">${icon(inQueue ? 'check' : 'queue')}<span class="dbtn-t">${inQueue ? 'In my queue' : 'Add to my queue'}</span></button>
    </nav>
  </header>
  <section class="headline" aria-label="Summary">
    <p class="one-liner">${line.split(' · ').map((seg) => `<span>${esc(seg)}</span>`).join('<i aria-hidden="true"> · </i>')}</p>
    <ul class="dchips" aria-label="Trend flags">${chips}</ul>
  </section>
  ${kpis}
  <div class="grid">
    <section class="panel flags-panel"><h2>Flags</h2>${flagsHtml(days, s.trendFlags)}</section>
    <section class="panel charts">
      <div class="chart-head"><h2>Blood pressure</h2><p>${esc(bpSub)}</p></div>
      <div class="legend"><span><i class="lg cap"></i>systolic–diastolic</span><span><i class="lg hi"></i>≥180/110</span><span><i class="lg guide"></i>140/90</span></div>
      <div class="chart-wrap" data-kind="bp" tabindex="0" aria-label="Blood pressure chart. Use left and right arrow keys to read each day."></div>
      <div class="print-chart" aria-hidden="true">${bpChartSvg(days, PRINT_W, 150)}</div>
      <div class="chart-head"><h2>Sugar</h2><p>${esc(sgSub)}</p></div>
      <div class="legend"><span><i class="lg fasting"></i>fasting</span><span><i class="lg post"></i>after food</span><span><i class="lg random"></i>random</span><span><i class="lg lo"></i>below 70</span></div>
      <div class="chart-wrap" data-kind="sugar" tabindex="0" aria-label="Sugar chart. Use left and right arrow keys to read each day."></div>
      <div class="print-chart" aria-hidden="true">${sugarChartSvg(days, PRINT_W, 120)}</div>
    </section>
    <section class="panel meds-panel"><h2>Medicines <small>brand → generic · last ${days.length} days</small></h2>
      <div class="strip-key"><span><i class="cell taken"></i>taken</span><span><i class="cell miss"></i>missed</span><span><i class="cell none"></i>no answer</span></div>
      ${adherenceHtml(p, days, s.adherence)}</section>
    <section class="panel sym-panel"><h2>Symptom days</h2>${symptomDaysHtml(days)}</section>
  </div>
  <section class="said" aria-label="Patient's words and clean English">${saidPanelHtml(days, p)}</section>
  <footer class="dr-foot"><p>Patient-reported by voice. Not a diagnosis. Alerts come from fixed rules; AI text is marked.</p>
    <p>Not a medical device. In an emergency call 108 / 112.</p><p><a href="#doctor">My patient queue</a></p></footer>
</main>`;

  drawCharts(root, days, p);
  // Redraw at the new width (crisp text in the SVG); print uses the same viewBox, scaled by CSS.
  let lastW = root.clientWidth;
  const ro = new ResizeObserver(() => {
    if (!root.isConnected) { ro.disconnect(); return; }
    if (Math.abs(root.clientWidth - lastW) > 24) { lastW = root.clientWidth; drawCharts(root, days, p); }
  });
  ro.observe(root);

  root.querySelector('.dactions')?.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'print') window.print();
    else if (act === 'copy') {
      let text = '';
      try { text = doctorSummary(p, inWindow, s); } catch { text = line; }
      flash(btn, (await copyText(text)) ? 'Copied' : 'Copy failed');
    } else if (act === 'fhir') {
      try {
        const blob = new Blob([JSON.stringify(toFhirBundle(p, inWindow), null, 2)], { type: 'application/fhir+json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `nabz-fhir-${end}.json`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        flash(btn, 'Downloaded');
      } catch { flash(btn, 'Export failed'); }
    } else if (act === 'queue') {
      queueAdd({ payload, summary: line, lastDate: end });
      btn.classList.add('done');
      btn.innerHTML = `${icon('check')}<span class="dbtn-t">In my queue</span>`;
    }
  });
}

/** #doctor: the patients this doctor saved on this device. */
export async function renderDoctorQueue(root: HTMLElement): Promise<void> {
  document.title = 'My patients · Nabz';
  const draw = (): void => {
    const items = queueList();
    const list = items.map((q) => `<li data-id="${esc(q.id)}">
      <label class="q-label"><span class="vh">Label for this patient</span>
        <input type="text" value="${esc(q.label ?? '')}" placeholder="Add a label, e.g. bed or file no." maxlength="60"></label>
      <p class="q-sum">${esc(q.summary)}</p>
      <p class="q-meta">Last check-in ${fmtDay(q.lastDate)} · received ${fmtDay(ymd(new Date(q.addedAt)))}</p>
      <div class="q-act"><a class="dbtn primary" href="#d=${encodeURIComponent(q.payload)}">Open report</a>
        <button type="button" class="dbtn" data-rm>Remove</button></div></li>`).join('');
    root.innerHTML = `<main class="dr dr-queue">
      <header class="dr-top"><div class="who"><p class="dbrand"><svg viewBox="0 0 48 20" aria-hidden="true"><path d="M1 11h10l3-7 5 13 4-9 2 3h22"/></svg>Nabz · My patients</p>
        <p class="meta"><span>${items.length} ${items.length === 1 ? 'patient' : 'patients'}</span><span>Saved on this device only</span></p></div></header>
      ${items.length ? `<ol class="queue">${list}</ol>` : `<div class="empty-q"><h1>No patients yet</h1>
        <p>When a patient shows you their Nabz QR code, open the report and tap <b>Add to my queue</b>. It stays on this device; nothing is uploaded.</p></div>`}
      <footer class="dr-foot"><p>Not a medical device. In an emergency call 108 / 112.</p></footer></main>`;
    root.querySelectorAll<HTMLLIElement>('.queue li').forEach((li) => {
      const id = li.dataset.id ?? '';
      li.querySelector('input')?.addEventListener('change', (e) => queueRename(id, (e.target as HTMLInputElement).value));
      li.querySelector('[data-rm]')?.addEventListener('click', () => { queueRemove(id); draw(); });
    });
  };
  draw();
}
