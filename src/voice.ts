// The only TTS entry point (SPEC §8). Priority for every line:
//   1. a pre-rendered human clip (public/voice/<lang>/<key>.mp3)
//   2. a read-back assembled from human number/joiner clips ("180 by 90, சரியா?")
//   3. /api/tts (human voice through the AI Gateway; 204 when unavailable)
//   4. an exact-language device voice (never an English voice for Indic text)
//   5. 'none' (the UI shows big text and a badge)
import type { Lang } from './types.js';
import * as content from './content.js';
import { PRIVATE_DIGITS, pickVoice, primeTTS, speak, stopSpeaking } from './speech.js';

export type VoiceSource = 'clip' | 'api' | 'device' | 'none';

// ---------- manifest (written by scripts/render-voice.mjs) ----------
interface Clip { text: string; h: string; p?: string }
export interface LangClips {
  lines: Record<string, Clip>;
  joins: Record<string, Clip>;
  nums: { from: number; to: number; h: string; p?: string } | null;
}
export interface Manifest { v: 1; langs: Partial<Record<Lang, LangClips>> }

const BASE = '/voice';
const MANIFEST_TIMEOUT_MS = 3000;
const API_TIMEOUT_MS = 6000;
const API_BACKOFF_MS = 60_000;

let manifestP: Promise<Manifest | null> | null = null;
function manifest(): Promise<Manifest | null> {
  manifestP ??= (async () => {
    try {
      const res = await fetchWithTimeout(`${BASE}/manifest.json`, { cache: 'no-cache' }, MANIFEST_TIMEOUT_MS);
      if (!res.ok) return null;
      const m = await res.json() as Manifest;
      return m && m.v === 1 && m.langs ? m : null;
    } catch { return null; }
  })();
  return manifestP;
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); } finally { clearTimeout(t); }
}

const lineUrl = (lang: Lang, key: string, c: Clip): string => `${BASE}/${lang}/${key}.mp3?v=${c.h}`;
const numUrl = (lang: Lang, n: number, h: string): string => `${BASE}/${lang}/num/${n}.mp3?v=${h}`;
const joinUrl = (lang: Lang, id: string, c: Clip): string => `${BASE}/${lang}/join/${id}.mp3?v=${c.h}`;

// ---------- assembly ----------
const PUNCT = /[.,!?।॥;:"'“”‘’()…·]/g;
const words = (s: string): string[] => s.toLowerCase().replace(PUNCT, ' ').split(/\s+/).filter(Boolean);

/**
 * Split dynamic text into clip URLs when every piece is a rendered number (within range), joiner or whole voice line.
 * "180 by 90, சரியா?" -> [num/180, join/by, num/90, join/ok]. Returns null when anything is left over.
 */
export function assemble(text: string, lang: Lang, L: LangClips | undefined): string[] | null {
  if (!L) return null;
  const toks = words(text.replace(/(\d)\s*\/\s*(\d)/g, '$1 by $2'));
  if (!toks.length) return null;
  const phrases: { w: string[]; url: string }[] = [];
  for (const [id, c] of Object.entries(L.joins)) phrases.push({ w: words(c.text), url: joinUrl(lang, id, c) });
  for (const [key, c] of Object.entries(L.lines)) phrases.push({ w: words(c.text), url: lineUrl(lang, key, c) });
  phrases.sort((a, b) => b.w.length - a.w.length);
  const out: string[] = [];
  let i = 0;
  while (i < toks.length) {
    const t = toks[i];
    if (/^\d+$/.test(t)) {
      const n = Number(t);
      if (!L.nums || n < L.nums.from || n > L.nums.to) return null;
      out.push(numUrl(lang, n, L.nums.h));
      i++;
      continue;
    }
    const p = phrases.find((ph) => ph.w.length > 0 && ph.w.every((w, k) => toks[i + k] === w));
    if (!p) return null;
    out.push(p.url);
    i += p.w.length;
  }
  return out;
}

// ---------- playback ----------
const SILENT_MP3 = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQxAADB8AhSmxhIIEVCSiJrDCQBTcu3UrAIwUdkRgQbFAZC1CQEwTJ9mjRvBA4UOLD8nKVOWfh+UlK3z/177OXrfOdKl7pyn3Xf//WreyTRUoAWgBgkOAGbZHBgG1OF6zM82DWbZaUmMBptgQhGjsyYqc9ae9XFz280948NMBWInljyzsNRFLPWdnZGWrddDsjK1unuSrVN9jJsK8KuQtQCtMBjCEtImISdNKJOopIpBFpNSMbIHCSRpRR5iakjTiyzLhchUUBwCgyKiweBv/7UsQbg8isVNoMPMjAAAA0gAAABEVFGmgqK////9bP/6XCykxBTUUzLjEwMKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';

let el: HTMLAudioElement | null = null;
let gen = 0;                       // bumped by stop(); every await checks it
let settle: (() => void) | null = null;
let primed = false;
const player = (): HTMLAudioElement => (el ??= new Audio());

/** Play one URL on the shared element (iOS unlocks per element, so one element primed on the first tap serves all). */
function playUrl(url: string, my: number): Promise<boolean> {
  if (my !== gen) return Promise.resolve(false);
  const a = player();
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      a.onended = null; a.onerror = null;
      if (settle === cancel) settle = null;
      resolve(ok);
    };
    const cancel = (): void => finish(false);
    settle = cancel;
    a.onended = () => finish(true);
    a.onerror = () => finish(false);
    a.src = url;
    try {
      const p = a.play();
      if (p && typeof p.catch === 'function') p.catch(() => finish(false));
    } catch { finish(false); }
  });
}

/** Play a sequence; true if every part played. Stops at the first failure. */
async function playAll(urls: string[], my: number): Promise<'all' | 'partial' | 'none'> {
  let played = 0;
  for (const [i, u] of urls.entries()) {
    if (urls[i + 1]) warm(urls[i + 1]);
    if (!(await playUrl(u, my))) return played ? 'partial' : 'none';
    played++;
  }
  return 'all';
}

// Preloading: a detached Audio element with preload=auto fills the HTTP cache, so the shared player starts at once.
const warmed = new Map<string, HTMLAudioElement>();
function warm(url: string): void {
  if (warmed.has(url) || typeof Audio === 'undefined') return;
  if (warmed.size > 24) warmed.delete(warmed.keys().next().value as string);
  try { const a = new Audio(); a.preload = 'auto'; a.src = url; warmed.set(url, a); } catch { /* best effort */ }
}

// ---------- the API tier ----------
let apiDownUntil = 0;
/** Privacy gate for /api/tts: a phone-length digit run (the family number, read back with the name) stays on the device. */
export function apiAllowed(text: string): boolean {
  return !PRIVATE_DIGITS.test(text);
}

const apiCache = new Map<string, string>(); // lang|text -> object URL
async function apiAudio(text: string, lang: Lang): Promise<string | null> {
  const k = `${lang}|${text}`;
  const hit = apiCache.get(k);
  if (hit) return hit;
  if (Date.now() < apiDownUntil || text.length > 300 || !apiAllowed(text)) return null;
  try {
    const res = await fetchWithTimeout('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang }) }, API_TIMEOUT_MS);
    if (res.status !== 200 || !(res.headers.get('content-type') ?? '').includes('audio')) { apiDownUntil = Date.now() + API_BACKOFF_MS; return null; }
    const url = URL.createObjectURL(await res.blob());
    apiCache.set(k, url);
    if (apiCache.size > 40) { const old = apiCache.keys().next().value as string; URL.revokeObjectURL(apiCache.get(old) as string); apiCache.delete(old); }
    return url;
  } catch {
    apiDownUntil = Date.now() + API_BACKOFF_MS;
    return null;
  }
}

let apiStatusP: Promise<boolean> | null = null;
function apiEnabled(): Promise<boolean> {
  apiStatusP ??= (async () => {
    try {
      const res = await fetchWithTimeout('/api/tts', { method: 'GET' }, MANIFEST_TIMEOUT_MS);
      if (!res.ok) return false;
      return (await res.json() as { tts?: unknown }).tts === true;
    } catch { return false; }
  })();
  return apiStatusP;
}

// ---------- the device tier ----------
const INDIC = /[ऀ-෿]/; // Devanagari .. Sinhala blocks: Indic script
function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}
async function deviceVoiceFor(lang: Lang, privateText = false): Promise<boolean> {
  const s = synth();
  if (!s) return false;
  let vs = s.getVoices();
  if (!vs.length) {
    vs = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
      const done = (): void => { clearTimeout(t); s.removeEventListener?.('voiceschanged', done); resolve(s.getVoices()); };
      const t = setTimeout(done, 1200);
      s.addEventListener?.('voiceschanged', done);
    });
  }
  return !!pickVoice(vs, lang, privateText); // private text (see apiAllowed): on-device voices only, as speak() picks
}

// ---------- line text ----------
type VoiceLines = Partial<Record<Lang, Record<string, string>>>;
function lineText(key: string, lang: Lang, L: LangClips | undefined): string | null {
  const vl = (content as unknown as { VOICE_LINES?: VoiceLines }).VOICE_LINES;
  return vl?.[lang]?.[key] ?? L?.lines[key]?.text ?? null;
}

function nextKey(key: string, L: LangClips): string | null {
  const keys = Object.keys(L.lines);
  const i = keys.indexOf(key);
  return i >= 0 && i + 1 < keys.length ? keys[i + 1] : null;
}

// ---------- public API ----------
/** Speak a fixed line by content key, or dynamic text. Resolves with the tier used when finished or stopped. */
export async function say(line: { key: string } | { text: string }, lang: Lang): Promise<VoiceSource> {
  stop();
  const my = gen;
  const m = await manifest();
  if (my !== gen) return 'none';
  const L = m?.langs[lang];

  let text: string | null;
  if ('key' in line) {
    const c = L?.lines[line.key];
    if (c) {
      const nk = nextKey(line.key, L as LangClips);
      if (nk) warm(lineUrl(lang, nk, (L as LangClips).lines[nk]));
      const r = await playAll([lineUrl(lang, line.key, c)], my);
      if (r !== 'none' || my !== gen) return 'clip';
    }
    text = lineText(line.key, lang, L);
  } else {
    text = line.text.replace(/\s*·\s*/g, ', ').replace(/\s+/g, ' ').trim(); // '·' separates on screen; spoken it is a pause
  }
  if (!text || my !== gen) return 'none';

  const parts = assemble(text, lang, L);
  if (parts) {
    const r = await playAll(parts, my);
    if (r !== 'none' || my !== gen) return 'clip';
  }

  const url = await apiAudio(text, lang);
  if (my !== gen) return 'none';
  if (url && (await playAll([url], my)) !== 'none') return 'api';
  if (my !== gen) return 'none';

  if (lang === 'en' && INDIC.test(text)) return 'none'; // never read Indic script with an English voice
  if (await deviceVoiceFor(lang, !apiAllowed(text))) {
    if (my !== gen) return 'none';
    await speak([text], lang); // speech.ts picks an exact-language voice only
    return 'device';
  }
  return 'none';
}

/** Cancel everything: the clip player, an assembled sequence, the device voice. Pending say() calls resolve. */
export function stop(): void {
  gen++;
  if (el) { try { el.pause(); } catch { /* not playing */ } }
  settle?.();
  settle = null;
  stopSpeaking();
}

/** Call on the first user tap (autoplay rules): unlocks the shared audio element and the device voice, fetches the manifest. */
export function prime(): void {
  void manifest();
  if (primed) return;
  primed = true;
  try {
    const a = player();
    a.src = SILENT_MP3;
    const p = a.play();
    if (p && typeof p.then === 'function') p.then(() => a.pause(), () => { primed = false; });
  } catch { primed = false; }
  try { primeTTS(); } catch { /* no synthesis */ }
}

/** Warm the cache for a line likely to be spoken next. */
export async function preload(line: { key: string } | { text: string }, lang: Lang): Promise<void> {
  const L = (await manifest())?.langs[lang];
  if (!L) return;
  if ('key' in line) { const c = L.lines[line.key]; if (c) warm(lineUrl(lang, line.key, c)); return; }
  for (const u of assemble(line.text, lang, L) ?? []) warm(u);
}

/** What would be used for this language on this device right now (for badges and the language label). */
export async function voiceAvailability(lang: Lang): Promise<VoiceSource> {
  const L = (await manifest())?.langs[lang];
  if (L && Object.keys(L.lines).length) return 'clip';
  if (await apiEnabled()) return 'api';
  if (await deviceVoiceFor(lang)) return 'device';
  return 'none';
}

/** Counts of human clips on the server for a language (for the Language Nutrition Label). */
export async function clipStats(lang: Lang): Promise<{ lines: number; numbers: number; joiners: number; provider: string | null }> {
  const L = (await manifest())?.langs[lang];
  if (!L) return { lines: 0, numbers: 0, joiners: 0, provider: null };
  const first = Object.values(L.lines)[0] ?? Object.values(L.joins)[0];
  return {
    lines: Object.keys(L.lines).length,
    numbers: L.nums ? L.nums.to - L.nums.from + 1 : 0,
    joiners: Object.keys(L.joins).length,
    provider: first?.p ?? L.nums?.p ?? null,
  };
}

/** Test hook: forget cached manifest, API state and the player. */
export function _reset(): void {
  stop();
  manifestP = null; apiStatusP = null; apiDownUntil = 0; el = null; primed = false;
  apiCache.clear(); warmed.clear();
}
