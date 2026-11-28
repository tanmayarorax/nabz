// Behaviour for the landing page (index.html). The page is complete without this script;
// this adds the "filler removed" move, the language toggle, the human greeting, the doctor link,
// the live rules check, the month diagram and the reveals. Engines load lazily so first paint stays light.
import type { BP, Checkin, Flag, Level, Profile, Sugar, SymptomHit } from './types.js';
import { initFx, prepReveals } from './fx.js';

type HeroLang = 'ta' | 'hi' | 'en';
interface HeroLine { who: string; h1: string; said: Array<[string, boolean]>; clean: string; name: string }

/** The hero sentence per language: [text, isFiller]. Fillers are struck, then fade, the way the doctor view does it. */
export const HERO: Record<HeroLang, HeroLine> = {
  ta: {
    who: 'Meenakshi Paati, 72, Madurai. Morning check‑in.',
    h1: 'Spoken in Tamil.',
    name: 'Tamil',
    said: [['அது வந்து,', true], ['BP நூத்தி எண்பது by தொண்ணூறு,', false], ['um,', true], ['தலை வலி இல்ல, ஆனா,', false], ['பாருங்க,', true], ['கொஞ்சம் மயக்கமா இருக்கு', false]],
    clean: 'BP 180/90. No headache. Some dizziness.',
  },
  hi: {
    who: 'Ramesh ji, 66, Lucknow. Morning check‑in.',
    h1: 'Spoken in Hindi.',
    name: 'Hindi',
    said: [['वो क्या है,', true], ['BP एक सौ अस्सी by नब्बे आया,', false], ['um,', true], ['सिर दर्द नहीं है,', false], ['मतलब,', true], ['थोड़ा चक्कर आ रहा है', false]],
    clean: 'BP 180/90. No headache. Some dizziness.',
  },
  en: {
    who: 'Mary aunty, 69, Kochi. Morning check‑in.',
    h1: 'Spoken her way.',
    name: 'English',
    said: [['So, uh,', true], ['BP is one eighty by ninety,', false], ['like,', true], ['no headache, but bit giddy since morning', false], ['only.', true]],
    clean: 'BP 180/90. No headache. Dizzy since morning.',
  },
};

// ---------- pure helpers (tested in tests/landing.test.ts) ----------
export type Cell = 'none' | 'log' | 'flag' | 'miss';
export interface MonthCells { bp: Cell[]; sugar: Cell[]; meds: Cell[]; symptoms: Cell[] }

function isoDay(d: Date): string { return d.toISOString().slice(0, 10); }

/** Thirty days ending at the latest check-in, one cell per day for BP, sugar, tablets and symptoms. */
export function monthCells(history: Checkin[], days = 30): MonthCells {
  const out: MonthCells = { bp: [], sugar: [], meds: [], symptoms: [] };
  const byDate = new Map(history.map((c) => [c.date, c]));
  const last = history.reduce((m, c) => (c.date > m ? c.date : m), '');
  const end = last ? new Date(last + 'T00:00:00Z') : new Date(Date.UTC(2026, 0, 30));
  for (let i = days - 1; i >= 0; i--) {
    const c = byDate.get(isoDay(new Date(end.getTime() - i * 86400000)));
    const flagged = !!c && c.triage.level !== 'logged';
    out.bp.push(!c?.bp ? 'none' : c.bp.sys >= 180 || c.bp.dia >= 110 ? 'flag' : 'log');
    out.sugar.push(!c?.sugar ? 'none' : c.sugar.mgdl < 70 || c.sugar.mgdl > 300 ? 'flag' : 'log');
    const taken = c ? Object.values(c.medsTaken) : [];
    out.meds.push(!taken.length ? 'none' : taken.every(Boolean) ? 'log' : 'miss');
    const present = c ? c.symptoms.some((s) => !s.negated) : false;
    out.symptoms.push(!present ? 'none' : flagged ? 'flag' : 'log');
  }
  return out;
}

/** Indexes of table rows whose pattern matches any flag id (patterns are regex sources, matched from the start). */
export function rowsForFlags(flagIds: string[], patterns: string[]): number[] {
  const hits: number[] = [];
  patterns.forEach((p, i) => {
    const re = new RegExp('^(?:' + p + ')');
    if (flagIds.some((id) => re.test(id))) hits.push(i);
  });
  return hits;
}

export function describeHeard(x: { bp?: BP; sugar?: Sugar; symptoms: SymptomHit[] }): string {
  const parts: string[] = [];
  if (x.bp) parts.push(`BP ${x.bp.sys}/${x.bp.dia}`);
  if (x.sugar) parts.push(`sugar ${x.sugar.mgdl} mg/dL` + (x.sugar.kind === 'random' ? '' : x.sugar.kind === 'fasting' ? ', fasting' : ', after food'));
  for (const s of x.symptoms) parts.push((s.negated ? 'no ' : '') + s.en.toLowerCase());
  return 'Heard: ' + (parts.length ? parts.join(' · ') : 'no reading or symptom');
}

const LEVEL_TEXT: Record<Level, string> = { emergency: 'Call 108 now', check_today: 'Call your doctor today', logged: 'Noted' };

// ---------- the month diagram ----------
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** A stand-in month used until history.seedDemo is available (or if it fails). */
function fallbackMonth(): MonthCells {
  const r = lcg(72);
  const row = (p: (i: number) => Cell): Cell[] => Array.from({ length: 30 }, (_, i) => p(i));
  return {
    bp: row((i) => (r() < 0.07 ? 'none' : i > 19 && r() < 0.3 ? 'flag' : 'log')),
    sugar: row(() => (r() < 0.12 ? 'none' : 'log')),
    meds: row(() => (r() < 0.22 ? 'miss' : 'log')),
    symptoms: row(() => (r() < 0.1 ? 'flag' : 'none')),
  };
}

const FILL: Record<Cell, string> = { none: 'var(--line)', log: 'var(--pulse)', flag: 'var(--check)', miss: 'var(--marigold)' };
const ROWS: Array<[keyof MonthCells, string]> = [['bp', 'BP'], ['sugar', 'Sugar'], ['meds', 'Tablets'], ['symptoms', 'Symptoms']];

function monthSvg(m: MonthCells, vertical: boolean): string {
  const r = lcg(30);
  const rect = (x: number, y: number, s: number, fill: string, k: number, op = 1) =>
    `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${s}" height="${s}" fill="${fill}"${op < 1 ? ` opacity="${op}"` : ''} style="--k:${k}"/>`;
  const pale = (i: number) => (i % 3 === 0 ? 'var(--marigold)' : 'var(--pulse-2)');
  let a = '', b = '', c = '';
  if (!vertical) {
    for (let i = 0; i < 120; i++) a += rect(r() * 410, 18 + r() * 262, 12, pale(i), i, 0.32 + r() * 0.2);
    for (let i = 0; i < 120; i++) b += rect(460 + Math.floor(i / 3) * 11, 135 + (i % 3) * 11, 9, 'var(--pulse-2)', i);
    ROWS.forEach(([key, label], ri) => {
      const y = 90 + ri * 34;
      c += `<text x="990" y="${y + 17}" text-anchor="end">${label}</text>`;
      m[key].forEach((cell, d) => { c += rect(1002 + d * 11.5, y, 9.5, FILL[cell], d + ri * 30); });
    });
    return `<svg viewBox="0 0 1350 300" aria-hidden="true" focusable="false"><g class="zone-a">${a}</g><g class="zone-b">${b}</g><g class="zone-c">${c}</g></svg>`;
  }
  for (let i = 0; i < 120; i++) a += rect(r() * 330, r() * 150, 9, pale(i), i, 0.32 + r() * 0.2);
  for (let i = 0; i < 120; i++) b += rect(125 + (i % 10) * 9, 178 + Math.floor(i / 10) * 9, 7, 'var(--pulse-2)', i);
  ROWS.forEach(([key, label], ci) => {
    const x = 70 + ci * 64;
    c += `<text x="${x + 4}" y="312" text-anchor="middle">${label}</text>`;
    m[key].forEach((cell, d) => { c += rect(x, 324 + d * 9, 8, FILL[cell], d + ci * 30); });
  });
  return `<svg viewBox="0 0 340 600" aria-hidden="true" focusable="false"><g class="zone-a">${a}</g><g class="zone-b">${b}</g><g class="zone-c">${c}</g></svg>`;
}

// ---------- DOM ----------
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = <T extends Element>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const $$ = <T extends Element>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel));
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] as string);

let heroTimers: number[] = [];
function playHero(lang: HeroLang): void {
  const h = HERO[lang];
  const said = $<HTMLElement>('[data-said]');
  const clean = $<HTMLElement>('[data-clean]');
  const who = $<HTMLElement>('[data-who]');
  const h1 = $<HTMLElement>('[data-h1]');
  if (!said || !clean) return;
  heroTimers.forEach(clearTimeout);
  heroTimers = [];
  said.lang = lang;
  if (who) who.textContent = h.who;
  if (h1) h1.textContent = h.h1;
  const words: Array<[string, boolean]> = h.said.flatMap(([t, f]) => t.split(' ').map((w) => [w, f] as [string, boolean]));
  said.innerHTML = words.map(([w, f]) => `<span class="w${f ? ' f' : ''}">${esc(w)}</span>`).join(' ');
  const spans = $$<HTMLElement>('.w', said);
  if (reduced()) {
    spans.forEach((s) => s.classList.contains('f') && s.classList.add('hit', 'go'));
    clean.textContent = h.clean;
    return;
  }
  clean.style.opacity = '0';
  spans.forEach((s) => (s.style.opacity = '0'));
  const step = 110;
  spans.forEach((s, i) => heroTimers.push(window.setTimeout(() => (s.style.opacity = '1'), 200 + i * step)));
  const t1 = 200 + spans.length * step + 350;
  $$<HTMLElement>('.f', said).forEach((s, i) => heroTimers.push(window.setTimeout(() => s.classList.add('hit'), t1 + i * 180)));
  const t2 = t1 + 3 * 180 + 450;
  heroTimers.push(window.setTimeout(() => {
    $$<HTMLElement>('.f', said).forEach((s) => s.classList.add('go'));
    clean.textContent = h.clean;
    clean.style.opacity = '';
    clean.classList.remove('swap');
    void clean.offsetWidth;
    clean.classList.add('swap');
  }, t2));
}

// Human greeting clip (voice pipeline). Key names are probed; the button stays hidden if none exists.
const clipCache = new Map<HeroLang, string | null>();
async function findClip(lang: HeroLang): Promise<string | null> {
  if (clipCache.has(lang)) return clipCache.get(lang) ?? null;
  let found: string | null = null;
  // Paati is a grandmother in the spec, so Tamil uses her greeting; the others use the neutral line.
  for (const key of lang === 'ta' ? ['greet_f', 'greet_x'] : ['greet_x', 'greet_f']) {
    const url = `/voice/${lang}/${key}.mp3`;
    try {
      const r = await fetch(url, { method: 'HEAD' });
      if (r.ok && (r.headers.get('content-type') ?? '').startsWith('audio')) { found = url; break; }
    } catch { /* offline: no button */ }
  }
  clipCache.set(lang, found);
  return found;
}

let audio: HTMLAudioElement | null = null;
async function setupHear(lang: HeroLang): Promise<void> {
  const btn = $<HTMLButtonElement>('[data-hear]');
  const label = $<HTMLElement>('[data-hear-label]');
  if (!btn || !label) return;
  const url = await findClip(lang);
  if (currentLang !== lang) return;
  btn.classList.toggle('off', !url); // visibility, not display: the slot is reserved so the hero never shifts
  label.textContent = `Hear Nabz’s greeting, in ${HERO[lang].name}`;
  btn.dataset.src = url ?? '';
}

let currentLang: HeroLang = 'ta';
function setLang(lang: HeroLang): void {
  currentLang = lang;
  $$<HTMLButtonElement>('.lang').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  audio?.pause();
  playHero(lang);
  void setupHear(lang);
}

function wireHero(): void {
  $$<HTMLButtonElement>('.lang').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang as HeroLang)));
  const btn = $<HTMLButtonElement>('[data-hear]');
  btn?.addEventListener('click', () => {
    const src = btn.dataset.src;
    if (!src) return;
    audio?.pause();
    audio = new Audio(src);
    btn.setAttribute('aria-busy', 'true');
    const done = () => btn.removeAttribute('aria-busy');
    audio.addEventListener('ended', done);
    audio.addEventListener('pause', done);
    audio.play().catch(done);
  });
  setLang('ta');
}

// ---------- seeded demo: the doctor link and the month ----------
let demo: { profile: Profile; history: Checkin[] } | null = null;
async function loadDemo(): Promise<void> {
  try {
    const { seedDemo } = await import('./history.js');
    demo = seedDemo('ta');
    drawMonth();
    const { encodeHandoff } = await import('./handoff.js');
    const payload = await encodeHandoff(demo.profile, demo.history);
    $$<HTMLAnchorElement>('[data-doctor-link]').forEach((a) => (a.href = `/app#d=${payload}`));
  } catch {
    // Engines not ready: the link keeps its demo fallback and the month keeps its stand-in.
  }
}

let monthVertical: boolean | null = null;
function drawMonth(force = false): void {
  const host = $<HTMLElement>('[data-month]');
  if (!host) return;
  const vertical = matchMedia('(max-width: 760px)').matches;
  if (!force && vertical === monthVertical && host.firstChild && !demo) return;
  monthVertical = vertical;
  host.innerHTML = monthSvg(demo ? monthCells(demo.history) : fallbackMonth(), vertical);
}

// ---------- the live rules check ----------
const CANNED: Record<string, { heard: string; level: Level; because: string; ids: string[] }> = {
  'BP nooththi thonnooru by nooththi irubadhu, pechu kozharudhu, oru pakkam kai kaal varala': { heard: 'Heard: BP 190/120 · slurred speech · one-side weakness', level: 'emergency', because: 'BP ≥180/120 with a stroke sign; stroke sign', ids: ['bp_crisis', 'stroke'] },
  'sugar pachas hai, thoda chakkar aa raha hai, pasina bhi': { heard: 'Heard: sugar 50 mg/dL · dizziness · sweating', level: 'emergency', because: 'Sugar below 54', ids: ['hypo_severe'] },
  'BP 150 by 92, no headache, sugar 140 fasting': { heard: 'Heard: BP 150/92 · sugar 140 mg/dL, fasting · no headache', level: 'logged', because: '', ids: [] },
};

async function check(q: string): Promise<{ heard: string; level: Level; because: string; ids: string[] }> {
  const [{ parseBP, parseSugar }, { extractSymptoms }, { assess }] = await Promise.all([import('./parse.js'), import('./symptoms.js'), import('./flags.js')]);
  const bp = parseBP(q);
  const sugar = parseSugar(q);
  const symptoms = extractSymptoms(q);
  const profile: Profile = demo?.profile ?? { v: 1, lang: 'ta', conditions: ['hypertension', 'diabetes'], meds: [], createdAt: new Date().toISOString() };
  const t = assess({ bp, sugar, symptoms, profile, history: [], medsTaken: {} });
  return { heard: describeHeard({ bp, sugar, symptoms }), level: t.level, because: t.flags.map((f: Flag) => f.en).join('; '), ids: t.flags.map((f: Flag) => f.id) };
}

function wireTry(): void {
  const form = $<HTMLFormElement>('[data-try]');
  const input = $<HTMLInputElement>('#try-input');
  const out = $<HTMLOutputElement>('[data-verdict]');
  if (!form || !input || !out) return;
  const rows = $$<HTMLTableRowElement>('.rules tr[data-rule]');
  const run = async () => {
    const q = input.value.trim();
    if (!q) { input.focus(); return; }
    out.innerHTML = '<span class="heard">Checking…</span>';
    let r: Awaited<ReturnType<typeof check>> | null = null;
    try { r = await check(q); } catch { r = CANNED[q] ?? null; }
    rows.forEach((tr) => tr.classList.remove('hit'));
    if (!r) {
      out.innerHTML = '<span class="err">The rules engine did not load. Try one of the examples, or reload the page.</span>';
      return;
    }
    const hit = r.level === 'logged' ? rows.filter((tr) => tr.dataset.rule === '__logged') : rowsForFlags(r.ids, rows.map((tr) => tr.dataset.rule ?? '')).map((i) => rows[i]);
    hit.forEach((tr) => tr.classList.add('hit'));
    const rowNote = hit.length ? ` The matching rule is marked in the table below.` : '';
    out.innerHTML = `<span class="lv lv-${r.level}">${LEVEL_TEXT[r.level]}</span>${r.because ? esc('Because: ' + r.because + '.') : 'No rule fired, so Nabz notes it and says see you tomorrow.'}${esc(rowNote)}<span class="heard">${esc(r.heard)}</span>`;
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); void run(); });
  $$<HTMLButtonElement>('.chip').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.ex ?? ''; void run(); }));
}

// ---------- the live demo in a phone frame (click to load) ----------
function wireDemo(): void {
  const tile = $<HTMLElement>('[data-demo]');
  const play = $<HTMLButtonElement>('[data-play]');
  if (!tile || !play) return;
  play.addEventListener('click', () => {
    const f = document.createElement('iframe');
    f.src = '/app?demo=ta';
    f.title = 'Nabz live demo, Tamil';
    f.allow = 'autoplay; microphone';
    tile.replaceChildren(f);
    f.focus();
  });
}

// The recorded demo loop plays only while it is on screen, and never under reduced motion.
function wireLoop(): void {
  const v = $<HTMLVideoElement>('video[data-loop]');
  if (!v || reduced() || !('IntersectionObserver' in window)) return;
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) { v.preload = 'auto'; void v.play().catch(() => undefined); } else v.pause();
  }, { threshold: 0.25 }).observe(v);
}

// ---------- reveals: position-checked, so a jump past a section still shows it ----------
function wireReveals(): void {
  const items = $$<HTMLElement>('[data-reveal], .strip');
  if (reduced()) { items.forEach((el) => el.classList.add('in')); return; }
  let queued = false;
  const tick = () => {
    queued = false;
    const line = innerHeight * 0.9;
    let n = 0;
    for (const el of items) {
      if (el.classList.contains('in')) continue;
      if (el.getBoundingClientRect().top < line) {
        el.style.setProperty('--d', `${Math.min(n++, 6) * 80}ms`);
        el.classList.add('in');
      }
    }
  };
  const q = () => { if (!queued) { queued = true; requestAnimationFrame(tick); } };
  addEventListener('scroll', q, { passive: true });
  addEventListener('resize', q);
  tick();
}

// Hero parallax: the proof cards and phone drift at different depths (CSS reads --sy). Auroras pause off screen.
function wireMotion(): void {
  if (reduced()) return;
  const stage = $<HTMLElement>('[data-stage]');
  if (stage) {
    let queued = false;
    const tick = () => { queued = false; stage.style.setProperty('--sy', String(Math.min(scrollY, innerHeight * 1.2))); };
    addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(tick); } }, { passive: true });
  }
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('paused', !e.isIntersecting)));
  $$<HTMLElement>('.aurora').forEach((a) => io.observe(a));
}

// Screenshots of the app are captured separately; if one is missing, its tile shows the flat colour, not a broken image.
function wireShots(): void {
  $$<HTMLImageElement>('img[data-shot]').forEach((img) => {
    const hide = () => (img.style.visibility = 'hidden');
    if (img.complete && img.naturalWidth === 0) hide();
    img.addEventListener('error', hide);
  });
}

function init(): void {
  document.documentElement.classList.add('js');
  wireShots();
  wireHero();
  wireTry();
  wireDemo();
  wireLoop();
  drawMonth();
  prepReveals();
  wireReveals();
  wireMotion();
  initFx();
  matchMedia('(max-width: 760px)').addEventListener('change', () => drawMonth(true));
  const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 1500 }) : setTimeout(cb, 600));
  idle(() => void loadDemo());
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
