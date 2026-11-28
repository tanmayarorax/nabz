/// <reference types="vite/client" />
// ^ CSS side-effect imports need Vite's types; tsconfig "types" lists only node (lead: add "vite/client" there).
// Language Nutrition Label (SPEC §9), the transparency label proposed in "The English Default"
// (Arora et al., 2026). Every number is computed in the browser from Nabz's own code when the page opens:
// nothing on the cards is typed by hand. Each metric is computed defensively, so one unfinished module shows
// "not measured" on its row instead of breaking the page.
import './tokens.css';
import './label.css';
import { FIRST_CLASS, LANGS, type Lang, type SymptomDef, type SymptomHit } from './types.js';
import { FILLERS, NEGATORS, SYMPTOMS } from './lexicon.js';
import { parseNumber, sayNumber } from './parse.js';
import { extractSymptoms } from './symptoms.js';
import { clipStats, voiceAvailability, type VoiceSource } from './voice.js';
import { sttRoute, type SttRoute } from './stt.js';
import { LANG_NAME, VOICE_LINES } from './content.js';
import fixtures from './fixtures.json';


const MAX_N = 300;
const LANG_EN: Record<Lang, string> = { ta: 'Tamil', hi: 'Hindi', en: 'English', bn: 'Bengali', te: 'Telugu', kn: 'Kannada', mr: 'Marathi' };
const DIGIT_ZERO: Partial<Record<Lang, number>> = { ta: 0x0be6, hi: 0x0966, mr: 0x0966, bn: 0x09e6, te: 0x0c66, kn: 0x0ce6 };

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

// ---------- pure metrics (exported for tests) ----------

/** n written in the language's own digits (௧௮௦ for 180 in Tamil), or null for languages written in Latin digits. */
export function nativeDigits(lang: Lang, n: number): string | null {
  const z = DIGIT_ZERO[lang];
  return z === undefined ? null : [...String(n)].map((d) => String.fromCodePoint(z + Number(d))).join('');
}

export interface Coverage { digits: number; native: number | null; words: number | null; total: number }
type Parse = (text: string) => number | undefined;
type Words = (lang: Lang, n: number) => string;

/** How many of 1..300 the parser reads back exactly, per corpus: ASCII digits, native digits, spoken words.
 *  words(lang, n) supplies the spoken form; one that throws for this language means "no test set". */
export function numberCoverage(lang: Lang, parse: Parse, words?: Words): Coverage {
  const ok = (text: string, n: number): boolean => { try { return parse(text) === n; } catch { return false; } };
  const nums = Array.from({ length: MAX_N }, (_, i) => i + 1);
  const wordsFor = words;
  let wordCount: number | null = null;
  if (wordsFor) {
    try { wordsFor(lang, 1); wordCount = nums.filter((n) => ok(wordsFor(lang, n), n)).length; } catch { wordCount = null; }
  }
  return {
    digits: nums.filter((n) => ok(String(n), n)).length,
    native: nativeDigits(lang, 1) === null ? null : nums.filter((n) => ok(nativeDigits(lang, n) as string, n)).length,
    words: wordCount,
    total: MAX_N,
  };
}

export function cueStats(defs: SymptomDef[], lang: Lang): { cues: number; covered: number; total: number } {
  const per = defs.map((d) => d.cues[lang]?.length ?? 0);
  return { cues: per.reduce((a, b) => a + b, 0), covered: per.filter((n) => n > 0).length, total: defs.length };
}

interface Fx { symptoms: { lang: string }[]; assess: { lang: string }[] }
export function fixtureCounts(fx: Fx, lang: Lang): { symptoms: number; assess: number } {
  return { symptoms: fx.symptoms.filter((f) => f.lang === lang).length, assess: fx.assess.filter((f) => f.lang === lang).length };
}

interface SymFx { lang: Lang; text: string; present: string[]; denied: string[] }
/** Re-runs the symptom fixtures live with the CI rule (tests/symptoms.test.ts): exact present and denied id sets. */
export function symptomFixturesPassing(fx: SymFx[], lang: Lang, extract: (t: string, l?: Lang) => SymptomHit[]): { pass: number; total: number } {
  const set = (a: string[]): string => [...new Set(a)].sort().join(',');
  const mine = fx.filter((f) => f.lang === lang);
  let pass = 0;
  for (const f of mine) {
    try {
      const hits = extract(f.text, f.lang);
      if (set(hits.filter((h) => !h.negated).map((h) => h.id)) === set(f.present)
        && set(hits.filter((h) => h.negated).map((h) => h.id)) === set(f.denied)) pass++;
    } catch { /* an unfinished extractor passes nothing */ }
  }
  return { pass, total: mine.length };
}

/** UTF-8 bytes of the same lines in this language vs English: a visible proxy for the token tax. */
export function byteRatio(lines: Record<string, string>, en: Record<string, string>): number | null {
  const enc = new TextEncoder();
  let a = 0;
  let b = 0;
  for (const k of Object.keys(lines)) {
    if (!(k in en) || !lines[k] || !en[k]) continue;
    a += enc.encode(lines[k]).length;
    b += enc.encode(en[k]).length;
  }
  return b ? a / b : null;
}

// ---------- rendering ----------

const safe = <T>(f: () => T, fb: T): T => { try { return f(); } catch { return fb; } };
const pct = (n: number | null, d: number): string => (n === null || !d ? '' : `${Math.round((n / d) * 100)}%`);
const num = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : n.toLocaleString('en-IN'));

const VOICE_EN: Record<VoiceSource, string> = { clip: 'Pre-recorded', api: 'Server voice', device: 'Device voice', none: 'Text only' };
const PROVIDER_EN: Record<string, string> = { edge: 'Microsoft neural', elevenlabs: 'ElevenLabs' };
const ROUTE_EN: Record<SttRoute, string> = { webspeech: 'Browser speech', cloud: 'Cloud transcription', none: 'Typing only' };
const routeEn = (r: SttRoute | undefined): string => (r ? ROUTE_EN[r] ?? r : 'not measured');

interface Row { k: string; v: string; p?: string; sub?: boolean; id?: string; stack?: boolean }
const row = (r: Row): string =>
  `<div class="row${r.sub ? ' sub' : ''}${r.stack ? ' stack' : ''}"${r.id ? ` data-fill="${r.id}" aria-busy="true"` : ''}><span class="k">${r.k}</span><span class="v">${r.v}</span><b class="p">${r.p ?? ''}</b></div>`;

// Spoken words come from parse.sayNumber (engine-b): the parser's own vocabulary read back, so this row measures
// that every number Nabz can say it can also hear. ~0.4 s for all languages, so computed once per page load.
const sayWords: Words = (l, n) => { const s = sayNumber(n, l); if (s === undefined) throw new Error(`no words for ${l}`); return s; };
const coverage = new Map<Lang, Coverage>();
const coverageOf = (lang: Lang): Coverage => {
  let c = coverage.get(lang);
  if (!c) { c = numberCoverage(lang, parseNumber, sayWords); coverage.set(lang, c); }
  return c;
};

function card(lang: Lang, route: SttRoute | undefined): string {
  const cue = safe(() => cueStats(SYMPTOMS, lang), { cues: 0, covered: 0, total: 0 });
  const neg = safe(() => NEGATORS[lang]?.length ?? 0, 0);
  const fil = safe(() => FILLERS[lang]?.length ?? 0, 0);
  const cov = coverageOf(lang);
  const fx = fixtureCounts(fixtures as Fx, lang);
  const live = symptomFixturesPassing(fixtures.symptoms as SymFx[], lang, extractSymptoms);
  const ratio = lang === 'en' ? null : safe(() => byteRatio(VOICE_LINES[lang], VOICE_LINES.en), null);
  const first = FIRST_CLASS.includes(lang);
  const nd = nativeDigits(lang, 123);
  return `<article class="nl${first ? ' first' : ''}" data-lang="${lang}" aria-labelledby="nl-${lang}">
    <header><h2 id="nl-${lang}">${LANG_EN[lang]}${lang !== 'en' ? ` <span lang="${lang}">${esc(LANG_NAME[lang])}</span>` : ''}</h2>
      <p class="tier">${first ? 'First-class language' : 'Supported language'}</p></header>
    <p class="serving"><b>Serving</b><span>one daily voice check-in</span></p>
    <h3><span>Hearing</span><span class="dv">% of 1–300</span></h3>
    ${row({ k: 'Listens with', v: esc(routeEn(route)) })}
    ${row({ k: 'Symptom words', v: num(cue.cues) })}
    ${row({ k: 'Symptoms it knows', v: `${num(cue.covered)} of ${num(cue.total)}`, sub: true })}
    ${row({ k: 'Words that mean “no”', v: num(neg), sub: true })}
    ${row({ k: 'Fillers it strips', v: num(fil), sub: true })}
    ${row({ k: 'Numbers heard as digits', v: num(cov.digits), p: pct(cov.digits, cov.total) })}
    ${cov.native === null ? '' : row({ k: `in ${LANG_EN[lang]} digits <span class="nd" lang="${lang}">${nd}</span>`, v: num(cov.native), p: pct(cov.native, cov.total), sub: true })}
    ${row({ k: 'as spoken words', v: cov.words === null ? 'no test set' : num(cov.words), p: pct(cov.words, cov.total), sub: true })}
    <h3><span>Speaking</span></h3>
    ${row({ k: 'Pre-recorded lines', v: '…', id: 'lines' })}
    ${row({ k: 'Number clips', v: '…', id: 'numbers', sub: true })}
    ${row({ k: 'Read-back joiners', v: '…', id: 'joiners', sub: true })}
    ${row({ k: 'Human-quality voice', v: '…', id: 'provider', stack: true })}
    ${row({ k: 'Plays here as', v: '…', id: 'voice' })}
    <h3><span>Proof</span></h3>
    ${row({ k: 'Symptom tests', v: num(fx.symptoms) })}
    ${row({ k: 'Alert-rule tests', v: num(fx.assess) })}
    ${row({ k: 'Passing, run live', v: live.total ? `${live.pass} of ${live.total}` : '—', p: pct(live.total ? live.pass : null, live.total), sub: true })}
    <p class="nfoot">${ratio === null
      ? 'English is the baseline the token tax is measured against.'
      : `Nabz’s own voice lines take <b>${ratio.toFixed(1)}×</b> the UTF-8 bytes of the same lines in English: the root of the token tax. Its check-in spends no tokens.`}</p>
  </article>`;
}

async function fillVoice(root: HTMLElement, lang: Lang): Promise<void> {
  const el = root.querySelector<HTMLElement>(`.nl[data-lang="${lang}"]`);
  if (!el) return;
  const set = (id: string, v: string, p = ''): void => {
    const r = el.querySelector<HTMLElement>(`[data-fill="${id}"]`);
    if (!r) return;
    (r.querySelector('.v') as HTMLElement).textContent = v;
    (r.querySelector('.p') as HTMLElement).textContent = p;
    r.removeAttribute('aria-busy');
  };
  const [stats, avail] = await Promise.all([
    clipStats(lang).catch(() => null),
    voiceAvailability(lang).catch(() => null),
  ]);
  set('lines', stats ? num(stats.lines) : 'not measured');
  set('numbers', stats ? (stats.numbers ? `${num(stats.numbers)}` : 'none yet') : 'not measured');
  set('joiners', stats ? num(stats.joiners) : 'not measured');
  // Everything clipStats counts is a file listed in the voice manifest, i.e. rendered ahead of time.
  const clips = stats ? stats.lines + stats.numbers + stats.joiners : 0;
  set('provider', stats?.provider && clips ? `${PROVIDER_EN[stats.provider] ?? stats.provider}, pre-rendered` : 'none yet');
  set('voice', avail ? VOICE_EN[avail] : 'not measured');
}

export async function renderLabel(root: HTMLElement): Promise<void> {
  document.title = 'Language Nutrition Label · Nabz';
  root.innerHTML = '<main class="lbl" aria-busy="true"><div class="lbl-skel"></div></main>';
  const t0 = performance.now();
  await new Promise((r) => setTimeout(r)); // let the skeleton paint before the ~0.4 s number check
  const cardsFor = (ls: Lang[]): string => ls.map((l) => card(l, safe(() => sttRoute(l), undefined))).join('');
  const first = cardsFor(LANGS.filter((l) => FIRST_CLASS.includes(l)));
  const rest = cardsFor(LANGS.filter((l) => !FIRST_CLASS.includes(l)));
  const ms = Math.max(1, Math.round(performance.now() - t0));
  root.innerHTML = `<main class="lbl">
    <header class="lbl-head">
      <div class="lbl-orb" aria-hidden="true"></div>
      <p class="lbrand"><a href="/app">Nabz</a></p>
      <h1>Language Nutrition Label</h1>
      <p class="nlede">The transparency label proposed in <cite>The English Default</cite> (Arora et al., 2026). Under a common tokenizer, Indian languages pay <b>4.08–13.04×</b> what English pays for the same interaction. So Nabz runs the whole check-in in the patient’s language, on rules, parsers and pre-recorded voice, with no English in between. Decisions never pass through English; the doctor’s screen is in English, and small English helper labels appear under symptoms for family members.</p>
      <p class="how">Every number on these cards is computed in your browser from Nabz’s code, the moment this page opened (${ms} ms). Nothing is typed by hand.</p>
    </header>
    <section class="nl-grid first" aria-label="First-class languages">${first}</section>
    <h2 class="lbl-sub">Supported languages</h2>
    <section class="nl-grid" aria-label="Supported languages">${rest}</section>
    <footer class="lbl-foot">Not a medical device. In an emergency call 108 / 112.</footer>
  </main>`;
  await Promise.all(LANGS.map((l) => fillVoice(root, l)));
}
