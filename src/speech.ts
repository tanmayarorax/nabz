// Web Speech wrapper: recognition (listen) and synthesis (speak). Browser-only; every entry point
// is safe to call where the APIs are missing (returns false / resolves / reports 'unsupported').
import { BCP47, type Lang } from './types.js';

// ---- Minimal local typings (the API is not in every TS DOM lib, and prefixed in Chrome) ----
interface RecAlt { readonly transcript: string }
interface RecResult { readonly length: number; readonly isFinal: boolean; readonly [i: number]: RecAlt }
interface RecResultList { readonly length: number; readonly [i: number]: RecResult }
interface RecEvent { readonly results: RecResultList }
interface RecErrorEvent { readonly error: string }
interface Rec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  phrases?: unknown;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: RecErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecCtor = new () => Rec;
type PhraseCtor = new (phrase: string, boost: number) => object;
interface SpeechWindow { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor; SpeechRecognitionPhrase?: PhraseCtor }

const hasWindow = typeof window !== 'undefined';
const sw = (): SpeechWindow => (hasWindow ? (window as unknown as SpeechWindow) : {});
const recCtor = (): RecCtor | undefined => sw().SpeechRecognition ?? sw().webkitSpeechRecognition;
const ua = (): string => (typeof navigator !== 'undefined' ? navigator.userAgent : '');

export function sttSupported(): boolean {
  return !!recCtor();
}

export function inAppBrowser(): boolean {
  return /Instagram|FBAN|FBAV|LinkedInApp|Line\//.test(ua());
}

// ---- Recognition ----
export interface ListenOpts {
  lang: Lang;
  continuous: boolean;
  onInterim: (alts: string[]) => void;
  onFinal: (alts: string[]) => void;
  onError: (code: string) => void;
  onEnd?: () => void;
  phrases?: string[]; // optional contextual biasing; used only where the browser supports it
}

const ERROR_CODES = new Set([
  'not-allowed', 'service-not-allowed', 'network', 'no-speech', 'audio-capture', 'language-not-supported', 'aborted',
]);
const MAX_RESTARTS = 20;
const SILENCE_MS = 1500;

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** One full transcript per alternative index, across the given results. */
export function altsOf(results: RecResult[]): string[] {
  const n = Math.max(0, ...results.map((r) => r.length));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(clean(results.filter((r) => r.length > 0).map((r) => r[Math.min(i, r.length - 1)].transcript).join(' ')));
  }
  return [...new Set(out)].filter(Boolean);
}

/** Prefix every alternative of `b` with the matching alternative of `a` (text from before a restart). */
export function joinAlts(a: string[], b: string[]): string[] {
  if (!a.length) return b;
  if (!b.length) return a;
  const n = Math.max(a.length, b.length);
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(clean(`${a[Math.min(i, a.length - 1)]} ${b[Math.min(i, b.length - 1)]}`));
  return [...new Set(out)];
}

export function listen(o: ListenOpts): () => void {
  const Ctor = recCtor();
  if (!Ctor) {
    setTimeout(() => { o.onError('unsupported'); o.onEnd?.(); }, 0);
    return () => {};
  }
  const Phrase = sw().SpeechRecognitionPhrase;
  let usePhrases = !!(Phrase && o.phrases?.length);
  let retryPlain = false; // restart once without phrases if the service rejects them
  let active = true;
  let restarts = 0;
  let committed: string[] = []; // final text from sessions before a watchdog restart
  let sessionFinals: string[] = [];
  let rec: Rec | null = null;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;

  const finish = (): void => {
    active = false;
    clearTimeout(silenceTimer);
    clearTimeout(restartTimer);
    try { rec?.stop(); } catch { /* already stopped */ }
  };

  const start = (): void => {
    const r = new Ctor();
    rec = r;
    r.lang = BCP47[o.lang];
    // Native continuous in both modes: one-shot Chrome recognition ends at the first pause, which cuts
    // off slow speakers. One-shot mode instead stops itself after a final result + 1.5 s of silence.
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3;
    if (usePhrases && Phrase && 'phrases' in r) {
      try { r.phrases = (o.phrases ?? []).map((p) => new Phrase(p, 5)); } catch { usePhrases = false; }
    }
    r.onresult = (e) => {
      const all: RecResult[] = Array.from({ length: e.results.length }, (_, i) => e.results[i]);
      if (!all.length) return;
      restarts = 0; // the cap guards against a broken loop, not a long call with real speech
      sessionFinals = altsOf(all.filter((x) => x.isFinal));
      const alts = joinAlts(committed, altsOf(all));
      clearTimeout(silenceTimer);
      if (all.every((x) => x.isFinal)) {
        o.onFinal(alts);
        if (!o.continuous && active) silenceTimer = setTimeout(finish, SILENCE_MS);
      } else {
        o.onInterim(alts);
      }
    };
    r.onerror = (e) => {
      if (!active) return;
      if (e.error === 'phrases-not-supported') { usePhrases = false; retryPlain = true; return; }
      const code = ERROR_CODES.has(e.error) ? e.error : 'aborted';
      if (o.continuous && (code === 'no-speech' || code === 'aborted')) return; // onend restarts
      active = false;
      clearTimeout(silenceTimer);
      o.onError(code);
    };
    r.onend = () => {
      if (rec !== r) return;
      clearTimeout(silenceTimer);
      committed = joinAlts(committed, sessionFinals);
      sessionFinals = [];
      if (active && (o.continuous || retryPlain) && restarts < MAX_RESTARTS) {
        restarts++;
        retryPlain = false;
        restartTimer = setTimeout(() => { if (active) start(); }, Math.min(300 * restarts, 3000));
        return;
      }
      active = false;
      o.onEnd?.();
    };
    try {
      r.start();
    } catch {
      // e.g. InvalidStateError, or iOS refusing; report once and end
      active = false;
      setTimeout(() => { o.onError('aborted'); o.onEnd?.(); }, 0);
    }
  };

  start();
  return finish;
}

// ---- Synthesis ----
const synth = (): SpeechSynthesis | null =>
  hasWindow && 'speechSynthesis' in window ? window.speechSynthesis : null;

function voicesReady(): Promise<SpeechSynthesisVoice[]> {
  const s = synth();
  if (!s) return Promise.resolve([]);
  const now = s.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(t);
      s.removeEventListener('voiceschanged', done);
      resolve(s.getVoices());
    };
    const t = setTimeout(done, 1500);
    s.addEventListener('voiceschanged', done);
  });
}

/** A phone-length digit run (the family number, read back with the name): never sent off the device. */
export const PRIVATE_DIGITS = /\d(?:[\s-]*\d){5,}/;

/** Best voice whose language is exactly this language (hi-IN / hi), never another language; localOnly drops network voices. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: Lang, localOnly = false): SpeechSynthesisVoice | null {
  const bcp = BCP47[lang].toLowerCase();
  const tag = (v: SpeechSynthesisVoice): string => v.lang.replace('_', '-').toLowerCase();
  const ok = voices.filter((v) => (!localOnly || v.localService) && (tag(v) === lang || tag(v).startsWith(`${lang}-`)));
  const rank = (v: SpeechSynthesisVoice): number => (tag(v) === bcp ? 0 : 2) + (/google/i.test(v.name) ? 0 : 1);
  return ok.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

export function hasVoice(lang: Lang): boolean {
  const s = synth();
  return !!s && !!pickVoice(s.getVoices(), lang);
}

/** Split into pieces of at most `max` chars, breaking after । . ? ! , and then on spaces. */
export function chunkText(text: string, max = 160): string[] {
  const parts = clean(text).match(/[^।.?!,]+[।.?!,]*|[।.?!,]+/g) ?? [];
  const out: string[] = [];
  let cur = '';
  const push = (p: string): void => {
    const next = cur ? `${cur} ${p}` : p;
    if (next.length <= max) { cur = next; return; }
    if (cur) out.push(cur);
    cur = p;
    while (cur.length > max) {
      const cut = cur.lastIndexOf(' ', max);
      const at = cut > 0 ? cut : max;
      out.push(cur.slice(0, at).trim());
      cur = cur.slice(at).trim();
    }
  };
  for (const p of parts) if (p.trim()) push(p.trim());
  if (cur) out.push(cur);
  return out;
}

let gen = 0;
let settle: (() => void) | null = null;

export function stopSpeaking(): void {
  gen++;
  synth()?.cancel();
  settle?.();
}

export async function speak(lines: string[], lang: Lang): Promise<void> {
  const s = synth();
  stopSpeaking();
  const my = gen;
  if (!s) return;
  const voice = pickVoice(await voicesReady(), lang, lines.some((l) => PRIVATE_DIGITS.test(l)));
  const chunks = lines.flatMap((l) => chunkText(l));
  if (!voice || !chunks.length || my !== gen) return; // never fall back to another language's voice

  await new Promise<void>((resolve) => {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const done = (): void => {
      clearTimeout(safety);
      clearInterval(keepAlive);
      if (settle === done) settle = null;
      resolve();
    };
    settle = done;
    const safety = setTimeout(done, 4000 + total * 150);
    // Chrome desktop cuts network voices off after ~14 s; pause/resume keeps them going.
    // Not on Android, where pause() ends speech.
    const keepAlive = setInterval(() => {
      if (!voice.localService && !/Android/i.test(ua()) && s.speaking) { s.pause(); s.resume(); }
    }, 10000);
    // Keep references in this closure: Chrome can garbage-collect utterances and never fire onend.
    const utts = chunks.map((c, i) => {
      const u = new SpeechSynthesisUtterance(c);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = 0.9; // a little slower for elderly listeners
      if (i === chunks.length - 1) { u.onend = done; }
      u.onerror = done; // 'interrupted' / 'canceled' / failures: stop waiting
      return u;
    });
    for (const u of utts) s.speak(u);
  });
}

let primed = false;
export function primeTTS(): void {
  const s = synth();
  if (primed || !s) return;
  primed = true;
  const u = new SpeechSynthesisUtterance('');
  u.volume = 0;
  s.speak(u);
}
