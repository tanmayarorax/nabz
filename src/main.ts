// The patient app (SPEC §3, §4): elder-first, voice-first, one thing per screen.
// Speech in: speech.listen() (Chrome Web Speech) -> stt.ts fallback. Speech out: voice.say() only.
// Every engine call is wrapped: a module that throws must never take the screen down with it.
import qrcode from 'qrcode-generator';
import './tokens.css';
import './styles.css';
import { BCP47, LANGS, type Checkin, type Lang, type Profile, type Readback, type Session, type Step, type SymptomHit } from './types.js';
import {
  DEMO, DEMO_IDS, LANG_NAME, UI, VOICE_LINES, askLine, conditionLabel, fmt, honorific, medName, readbackText, spokenReadback, symptomLabel,
  type Ask, type DemoId, type Ui, type VoiceKey,
} from './content.js';
import { inAppBrowser, listen } from './speech.js';
import { cloudSttAvailable, noteWebSpeechFailure, recordAndTranscribe, sttRoute } from './stt.js';
import * as voice from './voice.js';
import { feed } from './demo.js';
import { applyAnswer, confirm, finish, newProfile, nextStep, readbacks, reject, skip, startCheckin, startOnboarding } from './checkin.js';
import { clearAll, loadHistory, loadProfile, saveCheckin, saveProfile, seedDemo, stats } from './history.js';
import { familyMessage } from './summary.js';
import { encodeHandoff } from './handoff.js';
import { isDontKnow, parseBP, parseSugar, parseYesNo } from './parse.js';
import { extractSymptoms } from './symptoms.js';
import { SYMPTOMS } from './lexicon.js';
import { mergeAi, sugarBelow } from './flags.js';
import { assistClean } from './llm.js';

// ======================= pure helpers (tests/main.test.ts) =======================
export type Route =
  | { kind: 'doctor'; payload: string } | { kind: 'queue' } | { kind: 'label' } | { kind: 'onboard' }
  | { kind: 'call'; lang?: Lang; demo: boolean | 'red' } | { kind: 'demo'; id: DemoId } | { kind: 'home' };

export function isDemoId(s: string | null | undefined): s is DemoId {
  return !!s && (DEMO_IDS as readonly string[]).includes(s);
}

export function routeOf(hash: string, search: string): Route {
  if (hash.startsWith('#d=')) return { kind: 'doctor', payload: hash.slice(3) };
  if (hash === '#label') return { kind: 'label' };
  if (hash === '#doctor') return { kind: 'queue' };
  if (hash === '#call' || hash.startsWith('#call&')) {
    const q = new URLSearchParams(hash.slice(1));
    const lang = q.get('lang');
    const d = q.get('demo');
    return { kind: 'call', ...((LANGS as string[]).includes(lang ?? '') ? { lang: lang as Lang } : {}), demo: d === 'red' ? 'red' : d === '1' || d === 'true' };
  }
  if (hash === '#onboard') return { kind: 'onboard' };
  const demo = new URLSearchParams(search).get('demo');
  if (demo === 'call' || demo === 'call-red') return { kind: 'call', demo: demo === 'call' ? true : 'red' };
  if (isDemoId(demo)) return { kind: 'demo', id: demo };
  return { kind: 'home' };
}

const pad = (n: number): string => String(n).padStart(2, '0');
/** YYYY-MM-DD in the patient's local calendar (a check-in at 11 pm belongs to today, not UTC's tomorrow). */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface Tile { date: string; day: Date; today: boolean; checkin?: Checkin }
export function weekTiles(history: Checkin[], now = new Date()): Tile[] {
  const by = new Map(history.map((c) => [c.date, c]));
  const out: Tile[] = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const date = localDate(day);
    out.push({ date, day, today: i === 0, checkin: by.get(date) });
  }
  return out;
}

export type VerdictScreen = 'emergency' | 'check' | 'missed' | 'logged';
export function verdictKind(c: Checkin): { screen: VerdictScreen; hypo: boolean } {
  // Standard first aid: nothing by mouth to someone unconscious or fitting (choking risk), so no "eat sugar" line then.
  const noOral = c.symptoms.some((s) => !s.negated && (s.id === 'unconscious' || s.id === 'seizure'));
  const hypo = !noOral && ((c.sugar !== undefined && sugarBelow(c.sugar, 70)) || c.triage.flags.some((f) => /hypo/.test(f.id)));
  if (c.triage.level === 'emergency') return { screen: 'emergency', hypo };
  if (c.triage.level === 'check_today') {
    // SPEC §6: missed meds alone nudges the family, not the doctor.
    const onlyMissed = c.triage.flags.length > 0 && c.triage.flags.every((f) => /missed/.test(f.id));
    return { screen: onlyMissed ? 'missed' : 'check', hypo };
  }
  return { screen: 'logged', hypo };
}

/** The steps a daily check-in will ask, for the progress dots (the engine stays the source of truth). */
export function progressPlan(p: Profile): string[] {
  const plan = ['bp'];
  if (p.conditions.includes('diabetes')) plan.push('sugar');
  if (p.meds.length > 3) plan.push('meds');
  else for (const m of p.meds) plan.push(`med:${m.id}`);
  plan.push('symptoms');
  return plan;
}

/** A pure "don't know" skips the symptom question; one that also names a symptom ("kann theriyala") goes to triage.
 *  Other steps need no pre-check: the engine reads "don't know" there itself and keeps any reading or symptom said with it. */
export function skipAsDontKnow(stepId: string, text: string, lang: Lang): boolean {
  return stepId === 'symptoms' && isDontKnow(text) && !extractSymptoms(text, lang).length;
}

/** True when the browser will hold back sound until a tap (a demo link opened straight from a README in normal Chrome).
 *  Chrome carries the landing page's click across the navigation, and the recorder's autoplay flag starts audio running. */
export function soundLocked(): boolean {
  if (navigator.userActivation?.hasBeenActive) return false;
  try {
    const c = new AudioContext();
    const st = c.state;
    void c.close();
    return st !== 'running';
  } catch {
    return false; // no WebAudio to ask: let it play
  }
}

/** A typed age is checked before it is saved: '7' is a missed key for 72, and the doctor's line would read '7F'. Blank = sex only. */
export function ageInRange(v: string): boolean {
  const t = v.trim();
  return !t || (Number(t) >= 18 && Number(t) <= 110);
}

/** SPEC §5: the family name and number never leave the phone, so that step never records audio for cloud transcription. */
export const cloudAudioAllowed = (stepId: string): boolean => stepId !== 'onb_family';

export function waLink(text: string, phone?: string): string {
  let d = (phone ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

// ======================= state =======================
type Screen = 'lang' | 'intro' | 'ask' | 'verdict' | 'home' | 'share' | 'settings' | 'onb_done' | 'error';
type Banner = 'inApp' | 'micDenied' | 'unsupported' | 'offline' | 'noSpeech' | 'noVoice';

const S = {
  screen: 'home' as Screen,
  lang: 'ta' as Lang,
  profile: null as Profile | null,
  history: [] as Checkin[],
  demo: null as DemoId | null,
  session: null as Session | null,
  step: null as Step | null,
  stepKey: '',
  phase: 'ask' as 'ask' | 'readback',
  readback: null as Readback | null,
  readbacks: [] as Readback[],   // every value the last answer filled ("BP 150 by 90, sugar 180" -> two)
  heard: '',
  interim: '',
  missed: false,          // last answer was not understood
  tries: 0,
  unclear: 0,
  run: 0,                 // bumped on every flow change; late async work checks it and drops out
  cap: 0,                 // bumped per capture; callbacks from a stopped recognizer are ignored
  stopCap: null as null | (() => void),
  listening: false,
  recording: false,
  micOk: false,           // the mic worked once this session: auto-listen after each question
  typeOpen: false,
  banners: new Set<Banner>(),
  last: null as Checkin | null,
  chipKeys: new Set<string>(),
  wordCount: 0,
  confirmClear: false,
  voiceWarned: false,
  hypoShown: false,       // low-sugar first aid already said in this check-in
  famDraft: { name: '', phone: '' }, // what she typed on the family step, kept when it re-renders after a miss
};

const u = (): Ui => UI[S.lang];
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function safe<T>(fn: () => T, fallback: T, what = ''): T {
  try {
    return fn();
  } catch (e) {
    console.warn(`nabz: ${what || 'call'} failed`, e);
    return fallback;
  }
}

// ======================= tiny DOM kit =======================
type Kid = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | undefined | ((e: Event) => void)>;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
}

const ICONS: Record<string, string> = {
  mic: '<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8.5 21.5h7"/>',
  keyboard: '<rect x="2" y="5.5" width="20" height="13" rx="2.5"/><path d="M6 9.5h.01M10 9.5h.01M14 9.5h.01M18 9.5h.01M6.5 14.5h11"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20.5 14v.01M14 20.5h.01M17.5 20.5h3M20.5 17v3.5"/>',
  chat: '<path d="M20.5 12a8.5 8.5 0 0 1-12.4 7.6L3 21l1.5-4.8A8.5 8.5 0 1 1 20.5 12z"/><path d="M8.5 10.5h7M8.5 13.5h4"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  phone: '<path d="M21.5 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 1.6 4.2 2 2 0 0 1 3.6 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L7.5 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.9 2z"/>',
  check: '<path d="M20 6.5 9 17.5l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
  home: '<path d="M3.5 11 12 3.5l8.5 7.5M5.5 9.5V20h13V9.5"/>',
  skip: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .9-1 1.6v.4M12 16.8h.01"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  send: '<path d="M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  back: '<path d="M15 18.5 8.5 12 15 5.5"/>',
  pulse: '<path d="M2 12.5h4.5l2-5.5 4 11 2.5-7 1.5 1.5H22"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  restart: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
};
function icon(name: string, cls = 'ic'): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] ?? ''}</svg>`;
  return t.content.firstElementChild as SVGSVGElement;
}

function btn(label: string, onClick: () => void, cls = 'btn', ic?: string, extra: Attrs = {}): HTMLButtonElement {
  return h('button', { type: 'button', class: cls, onclick: onClick, ...extra }, ic ? icon(ic) : null, h('span', {}, label));
}

const $ = (id: string): HTMLElement | null => document.getElementById(id);

/** The voice orb: decoration only. Its state is CSS: .mic.on = listening, body[data-speaking] = Nabz talking. */
function orb(): HTMLElement {
  return h('span', { class: 'orb', 'aria-hidden': 'true' },
    h('span', { class: 'orb-rings' }, h('i'), h('i'), h('i')),
    h('span', { class: 'orb-bars' }, ...Array.from({ length: 40 }, (_, i) => h('i', { style: `--i:${i}` }))),
    h('span', { class: 'orb-sphere' }, h('span', { class: 'orb-swirl' })));
}

/** Read-back digits set large, the words around them quiet. Presentation only: the text is unchanged. */
const numerals = (s: string): Node[] => s.split(/(\d+(?:[/.]\d+)?)/).filter(Boolean)
  .map((part) => (/^\d/.test(part) ? h('span', { class: 'rb-n' }, part) : document.createTextNode(part)));

/** The orb swirls while Nabz is talking (a counter, since lines can overlap). Visual only. */
let talking = 0;
function setTalking(d: number): void {
  talking = Math.max(0, talking + d);
  document.body.toggleAttribute('data-speaking', talking > 0);
}

// ======================= shell =======================
function mountShell(): void {
  const app = $('app');
  if (!app) return;
  document.body.className = 'pt-body';
  app.className = 'pt';
  app.replaceChildren(
    h('header', { class: 'top' },
      h('a', { class: 'brand', href: location.pathname, 'aria-label': 'Nabz' }, icon('pulse', 'brand-mark'), h('span', {}, 'Nabz')),
      h('div', { class: 'top-right', id: 'top-right' })),
    h('div', { id: 'banners', class: 'banners' }),
    h('main', { id: 'screen', class: 'screen' }),
    h('footer', { class: 'foot', id: 'foot' }),
    h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }),
  );
  paintChrome();
}

function paintChrome(): void {
  document.documentElement.lang = BCP47[S.lang];
  const foot = $('foot');
  if (foot) foot.textContent = u().footer;
  const tr = $('top-right');
  if (tr) {
    const kids: Node[] = [];
    if (S.demo) kids.push(h('span', { class: 'demo-badge' }, u().demo_badge), btn(u().stop_demo, stopDemo, 'chipbtn', 'stop'));
    // Not mid-question: the chip opens settings, and leaving the check-in there drops the answers already confirmed.
    if (S.screen !== 'lang' && S.screen !== 'intro' && S.screen !== 'ask' && !S.demo) {
      kids.push(btn(LANG_NAME[S.lang], () => go('settings'), 'chipbtn lang-btn', 'globe', { 'aria-label': `${u().set_lang}: ${LANG_NAME[S.lang]}` }));
    }
    tr.replaceChildren(...kids);
  }
  paintBanners();
}

function setLevel(level: 'idle' | 'emergency' | 'check' | 'logged'): void {
  document.body.dataset.level = level;
  const color = level === 'emergency' ? '#C8102E' : level === 'check' ? '#FFE2B0' : '#F5F6F0';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

function go(screen: Screen): void {
  // One history entry above home, so the phone's Back returns to Nabz home instead of leaving the app (popstate in boot).
  if (S.screen === 'home' && (screen === 'ask' || screen === 'share' || screen === 'settings')) history.pushState({ nabz: 1 }, '');
  // Home by an in-app button: drop that entry again, or her next Back press would seem to do nothing.
  else if (screen === 'home' && (history.state as { nabz?: number } | null)?.nabz) history.back();
  S.screen = screen;
  if (screen !== 'ask') { stopCapture(); S.typeOpen = false; }
  if (screen !== 'verdict') setLevel('idle');
  document.body.dataset.screen = screen;
  const el = $('screen');
  if (!el) return;
  const node =
    screen === 'lang' ? viewLang()
      : screen === 'intro' ? viewIntro()
        : screen === 'ask' ? viewAsk()
          : screen === 'verdict' ? viewVerdict()
            : screen === 'home' ? viewHome()
              : screen === 'share' ? viewShare()
                : screen === 'settings' ? viewSettings()
                  : screen === 'onb_done' ? viewOnbDone()
                    : viewError();
  el.replaceChildren(node);
  paintChrome();
  window.scrollTo({ top: 0 });
  el.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
}

function toast(msg: string): void {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}

// ======================= banners =======================
function addBanner(b: Banner): void { S.banners.add(b); paintBanners(); }
function dropBanner(b: Banner): void { if (S.banners.delete(b)) paintBanners(); }

function paintBanners(): void {
  const box = $('banners');
  if (!box) return;
  const t = u();
  const order: Banner[] = ['inApp', 'micDenied', 'unsupported', 'offline', 'noSpeech', 'noVoice'];
  box.replaceChildren(...order.filter((b) => S.banners.has(b)).map((b) => {
    if (b === 'noVoice') return h('p', { class: 'badge', role: 'status' }, icon('x', 'ic sm'), t.b_no_voice);
    const title: Record<Exclude<Banner, 'noVoice'>, string> = {
      inApp: t.b_in_app, micDenied: t.b_mic_denied, unsupported: t.b_unsupported, offline: t.b_offline, noSpeech: t.b_no_speech,
    };
    const row = h('div', { class: 'row' });
    if (b === 'inApp') row.append(btn(t.b_copy_link, () => void copy(location.href), 'btn sm', 'copy'));
    if (b === 'noSpeech') row.append(btn(t.tap_to_speak, () => { dropBanner('noSpeech'); tapMic(); }, 'btn sm', 'mic'));
    return h('div', { class: `banner banner-${b}`, role: b === 'noSpeech' ? 'status' : 'alert' },
      h('strong', {}, title[b as Exclude<Banner, 'noVoice'>]),
      b === 'micDenied' ? h('p', {}, t.b_mic_denied_help) : null,
      row.childElementCount ? row : null);
  }));
}

async function checkVoice(): Promise<void> {
  const src = await Promise.resolve().then(() => voice.voiceAvailability(S.lang)).catch(() => 'none' as const);
  if (src === 'none') addBanner('noVoice'); else dropBanner('noVoice');
}

// ======================= voice out =======================
function profileOf(): Profile {
  return S.session?.profile ?? S.profile ?? { v: 1, lang: S.lang, conditions: [], meds: [], createdAt: new Date().toISOString() };
}

/** Speak a fixed clip or dynamic text. Never throws. In the demo, holds the line on screen long enough to read. */
async function speak(line: { key: VoiceKey } | { text: string }): Promise<void> {
  const text = 'key' in line ? VOICE_LINES[S.lang][line.key] : line.text;
  const said = Promise.resolve()
    .then(() => voice.say(line, S.lang))
    .then((src) => { if (src === 'none' && !S.voiceWarned) { S.voiceWarned = true; void checkVoice(); } })
    .catch(() => undefined);
  setTalking(1);
  void said.finally(() => setTalking(-1));
  await Promise.all([said, S.demo ? wait(Math.min(5200, Math.max(1500, text.length * 50))) : Promise.resolve()]);
}
const speakAsk = (a: Ask): Promise<void> => speak(a.key ? { key: a.key } : { text: a.text });
function stopVoice(): void { try { voice.stop(); } catch { /* voice not ready */ } }

// ======================= voice in =======================
function stopCapture(): void {
  S.cap++;
  const stop = S.stopCap;
  S.stopCap = null;
  S.listening = false;
  S.recording = false;
  try { stop?.(); } catch { /* already stopped */ }
  paintMic();
}

function stopAll(): void {
  S.run++;
  stopCapture();
  stopVoice();
}

function canListen(): boolean {
  return !S.banners.has('micDenied') && navigator.onLine && sttRoute(S.lang) !== 'none';
}

function tapMic(): void {
  primeOnce();
  dropBanner('noSpeech');
  if (S.recording) { S.stopCap?.(); return; } // abort = stop now and transcribe what was said
  if (S.listening) return doneSpeaking();
  if (S.screen !== 'ask') return;
  startListening();
}

/** "I'm done": submit what was heard so far instead of waiting for the silence timer. */
function doneSpeaking(): void {
  if (S.recording) { S.stopCap?.(); return; } // cloud: stop now and transcribe; stopCapture() would drop the transcript
  const text = (S.interim || S.heard).trim();
  stopCapture();
  if (text) void onAnswer(text, 'voice');
}

function startListening(): void {
  if (S.listening || S.recording || !S.step) return;
  if (!navigator.onLine) { addBanner('offline'); openType(); return; }
  const routeNow = sttRoute(S.lang);
  if (routeNow === 'none') { addBanner('unsupported'); openType(); return; }
  if (routeNow === 'cloud') return startRecording();
  stopVoice(); // never record our own voice
  const token = ++S.cap;
  let finalText = '';
  S.listening = true;
  S.interim = '';
  S.heard = '';
  S.missed = false;
  paintMic();
  paintLive();
  S.stopCap = listen({
    lang: S.lang,
    continuous: false,
    phrases: phrasesFor(S.step),
    onInterim: (alts) => {
      if (token !== S.cap) return;
      S.micOk = true;
      S.interim = alts[0] ?? '';
      paintLive();
    },
    onFinal: (alts) => {
      if (token !== S.cap) return;
      S.micOk = true;
      finalText = alts[0] ?? '';
      S.interim = finalText;
      paintLive();
    },
    onError: (code) => { if (token === S.cap) micError(code); },
    onEnd: () => {
      if (token !== S.cap) return;
      S.listening = false;
      S.stopCap = null;
      paintMic();
      if (finalText.trim()) void onAnswer(finalText, 'voice');
    },
  });
}

/** iOS Safari, Firefox, in-app browsers, or a language Web Speech refused: record and transcribe on the server. */
function startRecording(): void {
  if (S.step && !cloudAudioAllowed(S.step.id)) { openType(); return; }
  stopVoice();
  const token = ++S.cap;
  const ctrl = new AbortController();
  S.recording = true;
  S.heard = '';
  S.interim = '';
  S.missed = false;
  S.stopCap = () => ctrl.abort();
  paintMic();
  paintLive();
  void recordAndTranscribe(S.lang, {
    signal: ctrl.signal,
    onState: (st) => { if (token === S.cap && st === 'uploading') { const l = $('mic-label'); if (l) l.textContent = u().loading; } },
  }).then((text) => {
    if (token !== S.cap) return;
    S.recording = false;
    S.stopCap = null;
    paintMic();
    if (text) { S.micOk = true; dropBanner('inApp'); void onAnswer(text, 'voice'); return; }
    // null is silence OR no server transcription: only the first is worth "speak again".
    void cloudSttAvailable().then((ok) => { if (ok) addBanner('noSpeech'); else { addBanner('unsupported'); openType(); } });
  });
}

function phrasesFor(step: Step): string[] {
  const p = profileOf();
  const base = ['BP', 'sugar', 'by'];
  if (step.id === 'meds' || step.id === 'onb_meds') return [...base, ...p.meds.map(medName), 'Amlong', 'Glycomet', 'Telma', 'Metformin'];
  return base;
}

function micError(code: string): void {
  S.listening = false;
  S.stopCap = null;
  paintMic();
  if (code === 'aborted') return;
  if (code === 'not-allowed') { S.micOk = false; addBanner('micDenied'); openType(); return; }
  if (code === 'no-speech') { addBanner('noSpeech'); return; }
  if (code === 'audio-capture') { addBanner('micDenied'); openType(); return; }
  // Web Speech refused this language / service / network: later turns record and transcribe on the server instead.
  if (code === 'language-not-supported' || code === 'service-not-allowed' || code === 'network' || code === 'unsupported') {
    noteWebSpeechFailure(S.lang);
    if (navigator.onLine && sttRoute(S.lang) === 'cloud') return startRecording();
    addBanner(navigator.onLine ? 'unsupported' : 'offline');
    openType();
  }
}

// ======================= flows =======================
function primeOnce(): void {
  try { voice.prime(); } catch { /* voice not ready */ }
}

function startOnboard(): void {
  stopAll();
  S.famDraft = { name: '', phone: '' };
  const p = safe(() => newProfile(S.lang), null, 'newProfile');
  const s = p ? safe(() => startOnboarding(p), null, 'startOnboarding') : null;
  if (!s) return go('error');
  S.session = s;
  void askNext();
}

function startCheckinFlow(): void {
  stopAll();
  if (!S.profile) return go('lang');
  const s = safe(() => startCheckin(S.profile as Profile, S.history.filter((c) => c.date !== localDate(new Date()))), null, 'startCheckin');
  if (!s) return go('error');
  S.session = s;
  S.hypoShown = false;
  void askNext();
}

async function askNext(guard = 0): Promise<void> {
  const run = ++S.run;
  stopCapture();
  if (!S.session) return;
  let step: Step | null;
  try { step = nextStep(S.session); } catch (e) { console.warn('nabz: nextStep failed', e); return go('error'); }
  if (step === null) return finishFlow();
  if (step.id === 'onb_lang') {
    // Language was picked by tap before onboarding started; the profile already carries it.
    if (guard > 2) return go('error');
    S.session = safe(() => skip(S.session as Session, step as Step), S.session, 'skip');
    return askNext(guard + 1);
  }
  const key = `${step.id}:${step.medId ?? ''}`;
  if (key !== S.stepKey) { S.tries = 0; S.stepKey = key; }
  S.step = step;
  S.phase = 'ask';
  S.readback = null;
  S.heard = '';
  S.interim = '';
  S.missed = false;
  S.chipKeys = new Set();
  S.wordCount = 0;
  // Low-sugar first aid cannot wait for the medicine and symptom questions.
  const aid = S.session.mode === 'checkin' && !S.hypoShown && safe(() => verdictKind((S.session as Session).checkin).hypo, false, 'verdictKind');
  if (aid) S.hypoShown = true;
  go('ask');
  if (aid) { await speak({ key: 'hypo_aid' }); if (run !== S.run) return; }
  await speakAsk(askLine(step, profileOf(), S.lang));
  if (run !== S.run) return;
  if (S.demo) return demoAnswer(run);
  if (S.micOk && canListen() && !tapOnly(step)) startListening();
}

/** Onboarding steps answered best by tapping (big choices / keypad). Voice still works; it just isn't auto-started. */
const tapOnly = (step: Step): boolean => step.id === 'onb_age_sex' || step.id === 'onb_family';

async function onAnswer(raw: string, via: 'voice' | 'type' | 'tap', fields: Partial<Profile> = {}): Promise<void> {
  const text = raw.trim();
  stopCapture();
  if (!text || !S.session || !S.step) return;
  const run = ++S.run;
  const step = S.step;
  S.heard = text;
  S.interim = '';

  if (S.phase === 'readback') {
    const yn = safe(() => parseYesNo(text), null, 'parseYesNo');
    if (yn === 'yes') return doConfirm();
    if (yn === 'no') return doReject();
    S.unclear++;
    paintLive();
    if (S.unclear > 2) return; // stop re-asking; the yes / no buttons stay on screen
    await speak({ key: 'say_yes_no' });
    if (run === S.run && S.micOk && canListen()) startListening();
    return;
  }

  if (safe(() => skipAsDontKnow(step.id, text, profileOf().lang), false, 'skipAsDontKnow')) return doSkip();

  let applied;
  try {
    applied = applyAnswer(S.session, step, text);
  } catch (e) {
    console.warn('nabz: applyAnswer failed', e);
    applied = { session: S.session, readback: null };
  }
  if (!applied.readback && applied.session.skipped.length > S.session.skipped.length) {
    S.session = applied.session; // the engine read it as "don't know": move on, no "didn't catch that"
    return void askNext();
  }
  if (!applied.readback) {
    S.tries++;
    S.missed = true;
    go('ask');
    if (S.demo) { await speak({ key: 'didnt_catch' }); if (run === S.run) doSkip(); return; } // never loop the video
    await speak({ key: 'didnt_catch' });
    if (run === S.run && S.micOk && canListen() && S.tries < 3 && via === 'voice') startListening();
    return;
  }
  // Fields typed into their own labelled box (the family name) are taken as typed, not re-parsed from text.
  S.session = Object.keys(fields).length ? { ...applied.session, profile: { ...applied.session.profile, ...fields } } : applied.session;
  S.readback = applied.readback;
  const all = safe(() => readbacks(applied.session), [] as Readback[], 'readbacks');
  S.readbacks = all.length ? all : [applied.readback];
  if (via === 'tap') return doConfirm(); // the patient tapped exactly this; nothing to read back

  S.phase = 'readback';
  S.unclear = 0;
  S.typeOpen = false;
  go('ask');
  await speak({ text: spokenReadback(S.readbacks, S.lang, profileOf()) });
  if (run !== S.run) return;
  if (S.demo) return demoFeed(DEMO[S.demo].yes, run);
  if (S.micOk && canListen()) startListening();
}

function doConfirm(): void {
  if (!S.session) return;
  stopAll();
  S.session = safe(() => confirm(S.session as Session), S.session, 'confirm');
  S.phase = 'ask';
  S.readback = null;
  // A stroke sign must not wait for the medicine questions.
  if (S.session.mode === 'checkin' && S.session.checkin.triage?.level === 'emergency') return finishFlow();
  void askNext();
}

function doReject(): void {
  if (!S.session) return;
  stopAll();
  S.session = safe(() => reject(S.session as Session), S.session, 'reject');
  S.phase = 'ask';
  S.readback = null;
  void askNext();
}

function doSkip(): void {
  if (!S.session || !S.step) return;
  stopAll();
  if (S.phase === 'readback') S.session = safe(() => reject(S.session as Session), S.session, 'reject');
  S.session = safe(() => skip(S.session as Session, S.step as Step), S.session, 'skip');
  S.phase = 'ask';
  S.readback = null;
  void askNext();
}

function finishFlow(): void {
  stopAll();
  if (!S.session) return;
  const s = safe(() => finish(S.session as Session), null, 'finish');
  if (!s) return go('error');
  S.session = null;
  if (s.mode === 'onboard') {
    // Set up again replaces only what she answered: a skip never erases her medicines, family number, age or sex.
    const old = S.profile;
    const p: Profile = old ? {
      ...old, ...s.profile, createdAt: old.createdAt,
      ...(s.skipped.includes('onb_conditions') ? { conditions: old.conditions } : {}),
      ...(s.skipped.includes('onb_meds') ? { meds: old.meds } : {}),
    } : s.profile;
    S.profile = p;
    if (!S.demo) safe(() => saveProfile(p), undefined, 'saveProfile');
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    go('onb_done');
    void speak({ key: 'onb_done' });
    return;
  }
  const c = s.checkin;
  S.last = c;
  if (!S.demo) safe(() => saveCheckin(c), undefined, 'saveCheckin');
  const merged = [...S.history.filter((x) => x.date !== c.date), c].sort((a, b) => a.date.localeCompare(b.date));
  // Storage keeps a more serious same-day check-in (history.ts), so read it back; in-memory merge only for the demo or blocked storage.
  const stored = S.demo ? [] : safe(() => loadHistory(), [], 'loadHistory');
  S.history = stored.some((x) => x.date === c.date) ? stored : merged;
  go('verdict');
  void speakVerdict(c);
  if (!S.demo && navigator.onLine) void aiAssist(c); // the demo stays deterministic for the video
}

/** Optional AI pass (SPEC §5): fills the doctor's clean English and may RAISE logged -> check today. Never lowers. */
async function aiAssist(c: Checkin): Promise<void> {
  const texts = c.utterances.filter((x) => x.step === 'symptoms' || x.step === 'bp' || x.step === 'sugar').map((x) => x.raw);
  const known = [c.bp?.sys, c.bp?.dia, c.sugar?.mgdl].filter((n): n is number => typeof n === 'number');
  const r = await assistClean(texts, S.lang, { allowed: SYMPTOMS.map((d) => d.id), known }).catch(() => null);
  if (!r) return;
  const have = new Set(c.symptoms.map((x) => x.id));
  const aiHits: SymptomHit[] = r.symptoms.filter((id) => !have.has(id)).flatMap((id) => {
    const d = SYMPTOMS.find((x) => x.id === id);
    return d ? [{ id, en: d.en, family: d.family, span: d.en, negated: false, source: 'ai' as const }] : [];
  });
  const triage = safe(() => mergeAi(c.triage, r.check_today, r.reason_en ?? undefined), c.triage, 'mergeAi');
  const next: Checkin = { ...c, cleanEn: r.clean_en ?? c.cleanEn, symptoms: [...c.symptoms, ...aiHits], triage };
  safe(() => saveCheckin(next), undefined, 'saveCheckin');
  S.history = S.history.map((x) => (x.date === next.date ? next : x));
  const raised = triage.level !== c.triage.level;
  if (S.last?.date === next.date) S.last = next;
  if (raised && S.screen === 'verdict' && S.last === next) {
    stopVoice();
    go('verdict');
    void speakVerdict(next);
  }
}

async function speakVerdict(c: Checkin): Promise<void> {
  const run = S.run;
  const k = verdictKind(c);
  const key: VoiceKey = k.screen === 'emergency' ? 'verdict_emergency' : k.screen === 'check' ? 'verdict_check' : k.screen === 'missed' ? 'verdict_missed' : 'verdict_logged';
  await speak({ key });
  if (k.hypo && !S.hypoShown && run === S.run) await speak({ key: 'hypo_aid' });
}

// ======================= demo =======================
async function startDemo(id: DemoId): Promise<void> {
  S.demo = id;
  S.lang = DEMO[id].lang;
  const seeded = safe(() => seedDemo(S.lang), null, 'seedDemo');
  if (!seeded) return go('error');
  S.profile = seeded.profile;
  S.history = seeded.history;
  void Promise.resolve().then(() => voice.preload({ key: `greet_${honorific(seeded.profile)}` }, S.lang)).catch(() => undefined);
  if (soundLocked()) {
    // Opened straight from a link: one tap unlocks sound, or the whole voice demo plays silent.
    await new Promise<void>((done) => {
      $('screen')?.replaceChildren(h('section', { class: 'v-demo-start' },
        h('button', { type: 'button', class: 'btn primary xl', 'data-focus': true, onclick: () => { primeOnce(); done(); } }, icon('play'), h('span', {}, u().demo_start)),
        gloss(UI.en.demo_start)));
      paintChrome(); // the demo badge and Stop, not the language chip
    });
  }
  go('home');
  const run = ++S.run;
  await wait(4500); // let the viewer see the 30-day home before the check-in starts
  if (run === S.run && S.demo && S.screen === 'home') startCheckinFlow(); // the viewer tapped away: stay there
}

function demoAnswer(run: number): void {
  if (!S.demo || !S.step) return;
  const d = DEMO[S.demo];
  const step = S.step;
  const p = profileOf();
  const text = step.id === 'bp' ? d.bp
    : step.id === 'sugar' ? d.sugar
      : step.id === 'symptoms' ? d.symptoms
        : step.id === 'meds' ? (step.medId ? d.med[Math.max(0, p.meds.findIndex((m) => m.id === step.medId))] ?? d.yes : d.meds_all)
          : d.yes;
  demoFeed(text, run);
}

/** Feed canned words through the same interim/final path the mic uses. */
function demoFeed(text: string, run: number): void {
  if (run !== S.run) return;
  const token = ++S.cap;
  S.listening = true;
  S.interim = '';
  paintMic();
  S.stopCap = feed(text, {
    onInterim: (alts) => { if (token === S.cap) { S.interim = alts[0] ?? ''; paintLive(); } },
    onFinal: (alts) => {
      if (token !== S.cap) return;
      S.interim = alts[0] ?? '';
      paintLive();
      setTimeout(() => { if (token === S.cap) void onAnswer(alts[0] ?? '', 'voice'); }, 650);
    },
  }, 300);
}

function stopDemo(): void {
  stopAll();
  location.href = location.pathname;
}

// ======================= type path =======================
function openType(): void {
  if (S.screen !== 'ask') return;
  stopCapture();
  S.typeOpen = true;
  go('ask');
  ($('type-text') as HTMLTextAreaElement | null)?.focus();
}

// ======================= views =======================
function viewLang(): HTMLElement {
  const pick = (l: Lang): void => {
    primeOnce();
    S.lang = l;
    void checkVoice();
    go('intro');
    void speak({ key: 'welcome' });
  };
  return h('section', { class: 'v-lang' },
    h('div', { class: 'lang-orb' }, orb()),
    h('h1', { class: 'q', tabindex: -1, 'data-focus': true }, u().choose_lang),
    h('div', { class: 'lang-grid' }, ...LANGS.map((l) =>
      h('button', { type: 'button', class: `lang-pick${l === S.lang ? ' is-guess' : ''}`, lang: l, onclick: () => pick(l) },
        h('span', { class: 'lp-native' }, LANG_NAME[l]),
        h('span', { class: 'lp-hint', lang: 'en' }, ({ ta: 'Tamil', hi: 'Hindi', en: 'English', bn: 'Bengali', te: 'Telugu', kn: 'Kannada', mr: 'Marathi' } as Record<Lang, string>)[l])))));
}

function viewIntro(): HTMLElement {
  const t = u();
  return h('section', { class: 'v-intro' },
    h('div', { class: 'intro-mark', 'aria-hidden': 'true' }, orb(), icon('pulse', 'ic xl')),
    h('h1', { class: 'q', tabindex: -1, 'data-focus': true }, t.onb_title),
    h('p', { class: 'lede' }, t.onb_sub),
    h('p', { class: 'note' }, t.privacy),
    btn(t.onb_start, startOnboard, 'btn primary xl', 'mic'),
    S.profile ? btn(t.back_home, () => { history.replaceState(null, '', location.pathname); go('home'); }, 'btn ghost', 'home') : null);
}

function dots(): HTMLElement | null {
  const step = S.step;
  if (!step || !S.session) return null;
  const plan = S.session.mode === 'onboard' ? ['onb_conditions', 'onb_meds', 'onb_family', 'onb_age_sex'] : progressPlan(profileOf());
  const id = step.id === 'meds' ? (step.medId ? `med:${step.medId}` : 'meds') : step.id;
  const at = plan.indexOf(id);
  const t = u();
  return h('ol', { class: 'dots', 'aria-label': at >= 0 ? fmt(t.step_of, { n: at + 1, total: plan.length }) : undefined },
    ...plan.map((_, i) => h('li', { class: i < at ? 'done' : i === at ? 'now' : '', 'aria-hidden': 'true' })));
}

/** Demo only: an English line under a Tamil/Hindi heading, so a judge can follow. */
const gloss = (en: string): HTMLElement | null => (S.demo && S.lang !== 'en' ? h('p', { class: 'gloss', lang: 'en' }, en) : null);

/** The English read-back under the native one; just the question when the native line already reads the same ("BP 150 by 90"). */
function glossReadback(): string {
  const native = S.readbacks.map((r) => readbackText(r, S.lang, profileOf())).join(' · ');
  const en = S.readbacks.map((r) => readbackText(r, 'en', profileOf())).join(' · ');
  return native === en ? UI.en.is_that_right : `${en} · ${UI.en.is_that_right}`;
}

function viewAsk(): HTMLElement {
  const t = u();
  const step = S.step as Step;
  const a = askLine(step, profileOf(), S.lang);
  const rb = S.phase === 'readback' && S.readback;
  const yesno = step.kind === 'yesno';
  const hint = step.id === 'bp' ? t.hint_bp : step.id === 'sugar' ? t.hint_sugar : step.id === 'symptoms' ? t.hint_symptoms
    : step.id === 'onb_meds' ? t.hint_onb_meds : step.id === 'onb_family' ? t.hint_onb_family : '';

  const sec = h('section', { class: `v-ask${rb ? ' is-readback' : ''}` },
    dots(),
    S.hypoShown && S.session?.mode === 'checkin' ? h('div', { class: 'aid', role: 'note' }, h('h2', {}, t.hypo_title), h('p', {}, t.hypo_aid)) : null,
    // On a read-back, focus (and so the screen reader) goes to what Nabz understood, not back to the question.
    h('h1', { class: 'q', tabindex: -1, 'data-focus': !rb }, a.display),
    gloss(askLine(step, profileOf(), 'en').display),
    !rb && hint ? h('p', { class: 'hint' }, hint) : null,
    S.missed && !rb && step.id !== 'onb_family' ? h('p', { class: 'missed', role: 'status' }, t.didnt_catch) : null,
    h('div', { class: `live${tapOnly(step) || step.id === 'onb_conditions' || yesno ? ' quiet' : ''}`, id: 'live', 'aria-live': 'polite' },
      h('p', { class: 'live-label' }, t.heard),
      h('p', { class: 'transcript', id: 'transcript' }),
      pulseLine(),
      h('ul', { class: 'chips', id: 'chips', 'aria-label': t.heard })),
  );

  if (rb) {
    sec.append(h('div', { class: 'readback', role: 'group', 'aria-labelledby': 'rb-text' },
      h('div', { class: `rb-text${S.readbacks.map((r) => readbackText(r, S.lang, profileOf())).join('').length > 22 ? ' long' : ''}`, id: 'rb-text', tabindex: -1, 'data-focus': true }, ...S.readbacks.map((r) => h('p', {}, ...numerals(readbackText(r, S.lang, profileOf()))))),
      gloss(glossReadback()),
      h('p', { class: 'rb-q' }, t.is_that_right),
      h('div', { class: 'yn' },
        btn(t.yes, () => { primeOnce(); doConfirm(); }, 'btn yes', 'check'),
        btn(t.no, () => { primeOnce(); doReject(); }, 'btn no', 'x'))));
  } else if (step.id === 'onb_conditions') {
    sec.append(viewConditions());
  } else if (step.id === 'onb_age_sex') {
    sec.append(viewAgeSex());
  } else if (step.id === 'onb_family') {
    sec.append(viewFamily());
  } else if (yesno) {
    sec.append(h('div', { class: 'yn' },
      btn(t.yes, () => { primeOnce(); void onAnswer('yes', 'tap'); }, 'btn yes', 'check'),
      btn(t.no, () => { primeOnce(); void onAnswer('no', 'tap'); }, 'btn no', 'x')));
  }

  sec.append(h('div', { class: `mic-wrap${rb || yesno || tapOnly(step) || step.id === 'onb_conditions' ? ' compact' : ''}` },
    h('button', { type: 'button', class: 'mic', id: 'mic', onclick: tapMic, 'aria-describedby': 'mic-label' }, orb(), icon('mic', 'ic mic-ic')),
    h('p', { class: 'mic-label', id: 'mic-label' }),
    h('button', { type: 'button', class: 'btn done-btn', id: 'done-btn', onclick: doneSpeaking, hidden: true }, icon('check'), h('span', {}, t.done_speaking))));

  if (S.typeOpen) {
    const form = h('form', { class: 'type-form', onsubmit: (e: Event) => {
      e.preventDefault();
      const v = (($('type-text') as HTMLTextAreaElement | null)?.value ?? '').trim();
      if (v) { primeOnce(); void onAnswer(v, 'type'); }
    } },
    h('label', { for: 'type-text', class: 'sr' }, a.display),
    h('textarea', { id: 'type-text', rows: 2, placeholder: t.type_placeholder, lang: S.lang, enterkeyhint: 'send', onkeydown: (e: Event) => {
      const k = e as KeyboardEvent;
      if (k.key === 'Enter' && !k.shiftKey) { k.preventDefault(); (k.target as HTMLTextAreaElement).form?.requestSubmit(); }
    } }),
    h('button', { type: 'submit', class: 'btn primary' }, icon('send'), h('span', {}, t.send)));
    sec.append(form);
  }

  const row = h('div', { class: 'aux' });
  if (!S.typeOpen) row.append(btn(t.type, openType, 'btn ghost', 'keyboard'));
  if (!rb && !yesno) {
    if (step.id === 'onb_family') row.append(btn(t.skip_family, doSkip, 'btn ghost', 'skip'));
    else if (step.id !== 'onb_conditions') row.append(btn(t.dont_know, doSkip, 'btn ghost', 'skip'));
  }
  sec.append(row);
  queueMicrotask(() => { paintLive(); paintMic(); });
  return sec;
}

function pulseLine(): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = '<svg class="pulse-line" id="pulse" viewBox="0 0 320 40" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="pl-base" d="M0 20H320"/><path class="pl-beat" d="M0 20h120l10-14 12 28 10-22 8 8h160"/></svg>';
  return t.content.firstElementChild as SVGSVGElement;
}

const CONDITION_CHOICES = ['hypertension', 'diabetes', 'heart_disease', 'kidney_disease', 'thyroid', 'asthma_copd', 'stroke_history', 'high_cholesterol'] as const;
// Canonical English for tapped answers: the engine's parsers read English in every language.
const CONDITION_EN: Record<(typeof CONDITION_CHOICES)[number], string> = {
  hypertension: 'BP', diabetes: 'sugar', heart_disease: 'heart disease', kidney_disease: 'kidney problem', thyroid: 'thyroid',
  asthma_copd: 'asthma', stroke_history: 'stroke', high_cholesterol: 'cholesterol',
};

function viewConditions(): HTMLElement {
  const t = u();
  const had: readonly string[] = S.profile?.conditions ?? []; // set up again: start from what she told us before
  const picked = new Set<string>(CONDITION_CHOICES.filter((c) => had.includes(c)));
  const grid = h('div', { class: 'choice-grid', role: 'group', 'aria-label': t.q_onb_conditions },
    ...CONDITION_CHOICES.map((c) => {
      const b = h('button', { type: 'button', class: 'choice', 'aria-pressed': String(picked.has(c)), onclick: () => {
        if (picked.has(c)) picked.delete(c); else picked.add(c);
        b.setAttribute('aria-pressed', String(picked.has(c)));
      } }, icon('check', 'ic tick'), h('span', {}, conditionLabel(c, S.lang)));
      return b;
    }));
  return h('div', { class: 'choices' }, grid,
    h('div', { class: 'row2' },
      btn(t.cond_none, () => { primeOnce(); void onAnswer('none', 'tap'); }, 'btn ghost'),
      btn(t.done, () => {
        primeOnce();
        if (!picked.size) return void onAnswer('none', 'tap');
        void onAnswer([...picked].map((c) => CONDITION_EN[c as keyof typeof CONDITION_EN]).join(', '), 'tap');
      }, 'btn primary', 'check')));
}

function viewAgeSex(): HTMLElement {
  const t = u();
  let sex = '';
  const age = h('input', { id: 'age', class: 'big-input', type: 'number', inputmode: 'numeric', min: 18, max: 110, autocomplete: 'off' });
  const sexes = h('div', { class: 'seg', role: 'group', 'aria-label': `${t.sex_female} / ${t.sex_male}` },
    ...(['female', 'male', 'other'] as const).map((s) => {
      const b = h('button', { type: 'button', class: 'choice', 'aria-pressed': 'false', onclick: () => {
        sex = s;
        sexes.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      } }, h('span', {}, t[`sex_${s}`]));
      return b;
    }));
  return h('div', { class: 'choices' },
    h('label', { class: 'field' }, h('span', {}, t.age_label), age),
    sexes,
    h('div', { class: 'row2' }, btn(t.done, () => {
      primeOnce();
      if (!ageInRange(age.value)) { age.setAttribute('aria-invalid', 'true'); age.focus(); return; }
      const text = [age.value.trim(), sex].filter(Boolean).join(' ');
      if (text) void onAnswer(text, 'tap'); else doSkip();
    }, 'btn primary', 'check')));
}

function viewFamily(): HTMLElement {
  const t = u();
  const name = h('input', { id: 'fam-name', class: 'big-input', type: 'text', autocomplete: 'off', lang: S.lang });
  const phone = h('input', { id: 'fam-phone', class: 'big-input', type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '98XXXXXXXX',
    'aria-invalid': S.missed ? 'true' : undefined, 'aria-describedby': S.missed ? 'fam-phone-hint' : undefined });
  name.value = S.famDraft.name;
  phone.value = S.famDraft.phone;
  return h('div', { class: 'choices' },
    h('label', { class: 'field' }, h('span', {}, t.name_label), name),
    h('label', { class: 'field' }, h('span', {}, t.phone_label), phone),
    // A miss here is almost always a short or missing number: say that, not "please say it once more".
    S.missed ? h('p', { class: 'missed', id: 'fam-phone-hint', role: 'status' }, t.phone_10) : null,
    h('p', { class: 'note' }, t.family_note),
    h('div', { class: 'row2' }, btn(t.done, () => {
      primeOnce();
      S.famDraft = { name: name.value, phone: phone.value };
      const text = [name.value.trim(), phone.value.trim()].filter(Boolean).join(' ');
      if (text) void onAnswer(text, 'tap', name.value.trim() ? { familyName: name.value.trim() } : {}); else doSkip();
    }, 'btn primary', 'check')));
}

/** Streams the words and the understood chips into the ask screen without re-rendering it. */
function paintLive(): void {
  const tr = $('transcript');
  const chipsEl = $('chips');
  const live = $('live');
  if (!tr || !chipsEl || !live) return;
  const text = S.interim || S.heard;
  live.classList.toggle('has-text', !!text);
  const words = text.split(/\s+/).filter(Boolean);
  tr.replaceChildren(...words.flatMap((w, i) => [h('span', { class: i >= S.wordCount ? 'w new' : 'w' }, w), ' ']));
  if (words.length > S.wordCount) beat();
  S.wordCount = words.length;

  const chips = understood(text);
  chipsEl.replaceChildren(...chips.map((c) =>
    h('li', { class: `chip${c.negated ? ' neg' : ''}${c.kind === 'num' ? ' num' : ''}${S.chipKeys.has(c.key) ? '' : ' new'}` },
      h('span', { class: 'chip-native', lang: S.lang }, c.native),
      c.en ? h('span', { class: 'chip-en', lang: 'en' }, c.en) : null)));
  S.chipKeys = new Set(chips.map((c) => c.key));
}

function beat(): void {
  const p = $('pulse');
  if (!p) return;
  p.classList.remove('beat');
  void (p as unknown as HTMLElement).getBoundingClientRect();
  p.classList.add('beat');
}

interface Chip { key: string; native: string; en: string; negated: boolean; kind: 'num' | 'sym' }
function understood(text: string): Chip[] {
  const step = S.step;
  if (!text || !step || S.session?.mode !== 'checkin') return [];
  const out: Chip[] = [];
  const t = u();
  if (step.id === 'bp') {
    const bp = safe(() => parseBP(text), undefined, 'parseBP');
    if (bp) out.push({ key: 'bp', native: `BP ${bp.sys}/${bp.dia}`, en: 'mmHg', negated: false, kind: 'num' });
  }
  if (step.id === 'sugar') {
    const sg = safe(() => parseSugar(text), undefined, 'parseSugar');
    if (sg) {
      const kind = sg.kind === 'fasting' ? 'before food' : sg.kind === 'post_meal' ? 'after food' : '';
      out.push({ key: 'sugar', native: `${t.tile_sugar} ${sg.cmp ? fmt(sg.cmp === 'above' ? t.rb_above : t.rb_below, { n: sg.mgdl }) : sg.mgdl}`, en: ['mg/dL', kind].filter(Boolean).join(' · '), negated: false, kind: 'num' });
    }
  }
  if (step.id === 'bp' || step.id === 'sugar' || step.id === 'symptoms') {
    const hits: SymptomHit[] = safe(() => extractSymptoms(text, S.lang), [], 'extractSymptoms');
    for (const hit of hits) {
      const l = symptomLabel(hit.id, S.lang);
      const native = l.native === l.en && S.lang !== 'en' ? hit.span : l.native;
      out.push({
        key: `s:${hit.id}:${hit.negated}`,
        native: hit.negated ? fmt(t.chip_no, { label: native }) : native,
        en: S.lang === 'en' ? '' : (hit.negated ? `no ${l.en.toLowerCase()}` : l.en),
        negated: hit.negated,
        kind: 'sym',
      });
    }
  }
  return out;
}

function paintMic(): void {
  const mic = $('mic');
  const label = $('mic-label');
  const done = $('done-btn');
  if (!mic || !label) return;
  const t = u();
  const on = S.listening || S.recording;
  mic.classList.toggle('on', on);
  mic.setAttribute('aria-label', on ? t.done_speaking : t.tap_to_speak);
  mic.setAttribute('aria-pressed', String(on));
  label.textContent = S.recording ? t.recording : on ? t.listening : t.tap_to_speak;
  if (done) done.hidden = !on || !!S.demo;
}

function viewVerdict(): HTMLElement {
  const c = S.last;
  const t = u();
  if (!c) return viewError();
  const k = verdictKind(c);
  const p = profileOf();
  setLevel(k.screen === 'emergency' ? 'emergency' : k.screen === 'logged' ? 'logged' : 'check');
  const msg = safe(() => familyMessage(p, c, p.lang), '', 'familyMessage') || `${t.v_tell_family}: ${summaryLine(c)}`;
  const tell = p.familyName ? fmt(t.v_tell, { name: p.familyName }) : t.v_tell_family;
  const family = h('a', { class: `btn ${k.screen === 'emergency' ? 'on-red' : k.screen === 'missed' ? 'primary' : 'outline'} wide`, href: waLink(msg, p.familyPhone), target: '_blank', rel: 'noopener' },
    icon('chat'), h('span', {}, tell));
  const hypo = k.hypo ? h('div', { class: 'aid', role: 'note' }, h('h2', {}, t.hypo_title), h('p', {}, t.hypo_aid)) : null;
  const told = toldChips(c);

  if (k.screen === 'emergency') {
    return h('section', { class: 'v-verdict is-emergency' },
      h('div', { class: 'v-card' },
        h('h1', { class: 'v-title', tabindex: -1, 'data-focus': true, role: 'alert' }, t.v_em_title),
        gloss(UI.en.v_em_title),
        h('p', { class: 'v-body' }, t.v_em_body)),
      h('a', { class: 'call-108', href: 'tel:108' }, icon('phone', 'ic lg'), h('span', { class: 'n108' }, '108'), h('span', { class: 'call-label' }, t.v_em_call)),
      family,
      hypo,
      todayTile(c, true), // what triggered the 108: the readings, after the call action
      told,
      btn(t.back_home, () => go('home'), 'btn ghost on-red-ghost', 'home'));
  }
  if (k.screen === 'check' || k.screen === 'missed') {
    const missed = k.screen === 'missed';
    return h('section', { class: 'v-verdict is-check' },
      h('div', { class: 'v-card' },
        h('div', { class: 'v-icon', 'aria-hidden': 'true' }, icon(missed ? 'chat' : 'phone', 'ic lg')),
        h('h1', { class: 'v-title', tabindex: -1, 'data-focus': true, role: 'status' }, missed ? t.v_mm_title : t.v_ck_title),
        gloss(missed ? UI.en.v_mm_title : UI.en.v_ck_title),
        h('p', { class: 'v-body' }, missed ? t.v_mm_body : t.v_ck_body)),
      hypo,
      family,
      missed ? h('p', { class: 'note' }, t.meds_note) : null,
      todayTile(c, true),
      told,
      h('div', { class: 'row2' }, btn(t.show_doctor, () => go('share'), 'btn outline', 'qr'), btn(t.back_home, () => go('home'), 'btn ghost', 'home')));
  }
  const streak = safe(() => stats(S.history, p).streak, 0, 'stats');
  return h('section', { class: 'v-verdict is-logged' },
    h('div', { class: 'v-card' },
      h('div', { class: 'v-icon', 'aria-hidden': 'true' }, icon('check', 'ic lg')),
      h('h1', { class: 'v-title', tabindex: -1, 'data-focus': true, role: 'status' }, t.v_lg_title),
      gloss(UI.en.v_lg_title),
      h('p', { class: 'v-body' }, t.v_lg_body)),
    todayTile(c, true),
    streak > 0 ? streakLine(streak) : null,
    hypo,
    told,
    h('div', { class: 'row2' }, btn(t.back_home, () => go('home'), 'btn primary', 'home'), btn(t.show_doctor, () => go('share'), 'btn outline', 'qr')));
}

/** "{n} days in a row" with the number set large, whatever the word order of the language. */
function streakLine(n: number): HTMLElement {
  const [before, after = ''] = u().streak.split('{n}');
  return h('p', { class: 'streak-line' }, before, h('strong', {}, String(n)), after);
}

function summaryLine(c: Checkin): string {
  return [c.bp ? `BP ${c.bp.sys}/${c.bp.dia}` : '', c.sugar ? `Sugar ${c.sugar.mgdl}` : ''].filter(Boolean).join(' · ');
}

function toldChips(c: Checkin): HTMLElement | null {
  const present = c.symptoms.filter((s) => !s.negated);
  if (!present.length) return null;
  return h('div', { class: 'told' },
    h('h2', {}, u().why),
    h('ul', { class: 'chips' }, ...present.map((s) => {
      const l = symptomLabel(s.id, S.lang);
      return h('li', { class: 'chip' }, h('span', { class: 'chip-native' }, l.native === l.en && S.lang !== 'en' ? s.span : l.native),
        S.lang === 'en' ? null : h('span', { class: 'chip-en', lang: 'en' }, l.en));
    })));
}

function dayLabel(d: Date, style: 'short' | 'long' = 'short'): string {
  try {
    return new Intl.DateTimeFormat(BCP47[S.lang], style === 'short' ? { weekday: 'short', day: 'numeric' } : { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
  } catch {
    return localDate(d);
  }
}

function levelClass(c?: Checkin): string {
  return !c ? 'missing' : c.triage.level === 'emergency' ? 'lv-em' : c.triage.level === 'check_today' ? 'lv-ck' : 'lv-lg';
}

function readings(c: Checkin | undefined, big: boolean): HTMLElement {
  const t = u();
  if (!c) return h('p', { class: 'tile-missing' }, t.tile_missing);
  return h('div', { class: 'readings' },
    h('p', { class: 'r-bp' }, h('span', { class: 'r-k' }, t.tile_bp), h('span', { class: 'r-v' }, c.bp ? `${c.bp.sys}/${c.bp.dia}` : '—')),
    c.sugar || big || profileOf().conditions.includes('diabetes')
      ? h('p', { class: 'r-sg' }, h('span', { class: 'r-k' }, t.tile_sugar), h('span', { class: 'r-v' }, c.sugar ? String(c.sugar.mgdl) : '—'))
      : null);
}

function todayTile(c: Checkin, hero = false): HTMLElement {
  return h('div', { class: `tile today ${levelClass(c)}${hero ? ' hero' : ''}` },
    h('p', { class: 'tile-day' }, u().today, ' · ', dayLabel(new Date(), 'short')),
    readings(c, true));
}

function viewHome(): HTMLElement {
  const t = u();
  const p = profileOf();
  const tiles = weekTiles(S.history);
  const today = tiles[6];
  const st = safe(() => stats(S.history, p), null, 'stats');
  const streak = st?.streak ?? 0;
  const lastDone = today.checkin?.done ? today.checkin : undefined; // never send an old check-in as today's news

  const cta = today.checkin
    ? h('div', { class: 'cta-done' },
      todayTile(today.checkin, true),
      btn(t.home_redo, startCheckinFlow, 'btn ghost', 'restart'))
    : h('button', { type: 'button', class: 'cta', onclick: () => { primeOnce(); startCheckinFlow(); } },
      h('span', { class: 'cta-mic', 'aria-hidden': 'true' }, orb(), icon('mic', 'ic lg')),
      h('span', { class: 'cta-text' }, h('span', { class: 'cta-title' }, t.home_cta), h('span', { class: 'cta-sub' }, t.home_cta_sub)));

  return h('section', { class: 'v-home' },
    h('div', { class: 'hello' },
      h('h1', { class: 'q', tabindex: -1, 'data-focus': true }, t[`hello_${honorific(p)}`]),
      h('p', { class: 'date' }, dayLabel(new Date(), 'long'))),
    cta,
    streak > 0 ? streakLine(streak) : h('p', { class: 'streak-line' }, t.streak_zero),
    h('section', { class: 'week', 'aria-labelledby': 'week-h' },
      h('h2', { id: 'week-h' }, t.week_title),
      h('ol', { class: 'week-grid' }, ...tiles.slice(0, 6).reverse().map((tile) =>
        h('li', { class: `tile ${levelClass(tile.checkin)}` },
          h('p', { class: 'tile-day' }, dayLabel(tile.day)),
          readings(tile.checkin, false))))),
    h('nav', { class: 'actions', 'aria-label': t.settings },
      btn(t.show_doctor, () => go('share'), 'btn action', 'qr'),
      lastDone
        ? h('a', { class: 'btn action', href: waLink(safe(() => familyMessage(p, lastDone, p.lang), '', 'familyMessage') || summaryLine(lastDone), p.familyPhone), target: '_blank', rel: 'noopener' }, icon('chat'), h('span', {}, t.tell_family))
        : btn(t.tell_family, () => toast(t.share_empty), 'btn action', 'chat'),
      btn(t.settings, () => go('settings'), 'btn action', 'sliders')),
    !S.demo ? h('a', { class: 'demo-link', href: `?demo=${isDemoId(S.lang) ? S.lang : 'ta'}` }, icon('play', 'ic sm'), h('span', {}, t.demo)) : null,
    !S.demo ? h('a', { class: 'demo-link', href: '?demo=ta-red' }, icon('play', 'ic sm'), h('span', {}, `${t.demo} · 108`)) : null);
}

function viewShare(): HTMLElement {
  const t = u();
  const p = profileOf();
  const qrBox = h('div', { class: 'qr', 'aria-busy': 'true' }, h('p', { class: 'note' }, t.loading));
  const actions = h('div', { class: 'share-actions' });
  const sec = h('section', { class: 'v-share' },
    h('h1', { class: 'q', tabindex: -1, 'data-focus': true }, t.share_title),
    S.history.length ? h('p', { class: 'lede' }, t.share_body) : null,
    S.history.length ? qrBox : h('p', { class: 'empty' }, t.share_empty),
    actions,
    btn(t.back_home, () => go('home'), 'btn ghost', 'back'));
  if (!S.history.length) return sec;
  void (async () => {
    try {
      const payload = await encodeHandoff(p, S.history);
      const url = `${location.origin}${location.pathname}#d=${payload}`;
      try {
        const qr = qrcode(0, 'L');
        qr.addData(url);
        qr.make();
        qrBox.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        qrBox.querySelector('svg')?.setAttribute('aria-label', t.share_title);
        qrBox.querySelector('svg')?.setAttribute('role', 'img');
      } catch {
        qrBox.replaceChildren(h('p', { class: 'note' }, t.share_qr_too_long));
      }
      qrBox.removeAttribute('aria-busy');
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
      actions.replaceChildren(
        nav.share
          ? btn(t.share_send, () => { nav.share?.({ title: 'Nabz', url }).catch(() => undefined); }, 'btn primary', 'send')
          : h('a', { class: 'btn primary', href: waLink(url), target: '_blank', rel: 'noopener' }, icon('send'), h('span', {}, t.share_send)),
        btn(t.share_copy, () => void copy(url), 'btn outline', 'copy'),
        h('a', { class: 'btn ghost', href: url, target: '_blank', rel: 'noopener' }, icon('open'), h('span', {}, t.share_open)));
    } catch (e) {
      console.warn('nabz: encodeHandoff failed', e);
      qrBox.replaceChildren(h('p', { class: 'note' }, t.err_generic));
      qrBox.removeAttribute('aria-busy');
    }
  })();
  return sec;
}

function viewSettings(): HTMLElement {
  const t = u();
  const setLang = (l: Lang): void => {
    S.lang = l;
    if (S.profile) {
      S.profile = { ...S.profile, lang: l };
      if (!S.demo) safe(() => saveProfile(S.profile as Profile), undefined, 'saveProfile');
    }
    void checkVoice();
    go('settings');
  };
  const clear = S.confirmClear
    ? h('div', { class: 'confirm', role: 'alertdialog', 'aria-labelledby': 'clear-q' },
      h('p', { id: 'clear-q' }, t.set_clear_q),
      h('div', { class: 'row2' },
        btn(t.set_clear_yes, () => {
          safe(() => clearAll(), undefined, 'clearAll');
          S.confirmClear = false;
          S.profile = null;
          S.history = [];
          toast(t.cleared);
          go('lang');
        }, 'btn danger', 'trash'),
        btn(t.cancel, () => { S.confirmClear = false; go('settings'); }, 'btn outline')))
    : btn(t.set_clear, () => { S.confirmClear = true; go('settings'); }, 'btn ghost danger-text', 'trash');
  return h('section', { class: 'v-settings' },
    h('h1', { class: 'q', tabindex: -1, 'data-focus': true }, t.set_title),
    h('h2', {}, t.set_lang),
    h('div', { class: 'lang-grid compact' }, ...LANGS.map((l) =>
      h('button', { type: 'button', class: 'lang-pick', lang: l, 'aria-pressed': String(l === S.lang), onclick: () => setLang(l) },
        h('span', { class: 'lp-native' }, LANG_NAME[l])))),
    h('div', { class: 'stack' },
      btn(t.set_reonboard, () => { history.replaceState(null, '', `${location.pathname}#onboard`); S.demo = null; go('intro'); }, 'btn outline', 'restart'),
      clear),
    btn(t.back_home, () => go(S.profile ? 'home' : 'lang'), 'btn ghost', 'back'));
}

function viewOnbDone(): HTMLElement {
  const t = u();
  const p = profileOf();
  const conds = p.conditions.map((c) => conditionLabel(c, S.lang)).join(', ');
  const meds = p.meds.map(medName).join(', ');
  return h('section', { class: 'v-onb-done' },
    h('div', { class: 'v-icon', 'aria-hidden': 'true' }, icon('check', 'ic lg')),
    h('h1', { class: 'q', tabindex: -1, 'data-focus': true }, t.onb_done_title),
    h('p', { class: 'lede' }, t.onb_done_sub),
    conds || meds ? h('dl', { class: 'profile-sum' },
      conds ? h('div', {}, h('dt', {}, t.q_onb_conditions.split('?')[0] + '?'), h('dd', {}, conds)) : null,
      meds ? h('div', {}, h('dt', {}, t.q_onb_meds), h('dd', {}, meds)) : null) : null,
    btn(t.home_cta, startCheckinFlow, 'btn primary xl', 'mic'),
    btn(t.back_home, () => go('home'), 'btn ghost', 'home'));
}

function viewError(): HTMLElement {
  const t = u();
  return h('section', { class: 'v-error' },
    h('h1', { class: 'q', tabindex: -1, 'data-focus': true }, t.err_generic),
    btn(t.back_home, () => location.reload(), 'btn primary', 'restart'));
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { readonly: true, style: 'position:fixed;opacity:0' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy'); // http and old WebViews
    ta.remove();
  }
  toast(u().copied);
}

// ======================= routing & boot =======================
function guessLang(): Lang {
  for (const l of navigator.languages ?? [navigator.language]) {
    const p = l.slice(0, 2).toLowerCase();
    if (p !== 'en' && (LANGS as string[]).includes(p)) return p as Lang;
  }
  return 'ta';
}

let unmountCall: (() => void) | null = null;

async function route(): Promise<void> {
  const r = routeOf(location.hash, location.search);
  const app = $('app');
  if (!app) return;
  unmountCall?.();
  unmountCall = null;
  if (r.kind === 'doctor' || r.kind === 'label' || r.kind === 'queue' || r.kind === 'call') {
    stopAll();
    document.body.className = `route-${r.kind}`;
    delete document.body.dataset.level;
    app.className = '';
    app.replaceChildren();
    try {
      if (r.kind === 'doctor') await (await import('./doctor.js')).renderDoctor(app, r.payload);
      else if (r.kind === 'queue') await (await import('./doctor.js')).renderDoctorQueue(app);
      else if (r.kind === 'call') {
        const lang = r.lang ?? safe(() => loadProfile(), null, 'loadProfile')?.lang ?? guessLang();
        unmountCall = (await import('./callsim.js')).mountCallSim(app, { lang, demo: r.demo, waitForTap: !!r.demo && soundLocked() });
      } else await (await import('./label.js')).renderLabel(app);
    } catch (e) {
      console.warn('nabz: view failed', e);
      app.replaceChildren(h('p', { class: 'route-error' }, 'This view could not load. Please ask the patient to share the link again.'));
    }
    return;
  }
  mountShell();
  if (r.kind === 'demo') return startDemo(r.id);
  S.profile = safe(() => loadProfile(), null, 'loadProfile');
  S.history = safe(() => loadHistory(), [], 'loadHistory');
  S.lang = S.profile?.lang ?? guessLang();
  void checkVoice();
  // The greeting is the first thing the check-in says: have the human clip ready before the tap.
  if (S.profile) void Promise.resolve().then(() => voice.preload({ key: `greet_${honorific(S.profile as Profile)}` }, S.lang)).catch(() => undefined);
  if (r.kind === 'onboard' || !S.profile) return go(r.kind === 'onboard' && S.profile ? 'intro' : 'lang');
  go('home');
}

function boot(): void {
  if (inAppBrowser()) S.banners.add('inApp');
  if (!navigator.onLine) S.banners.add('offline');
  addEventListener('online', () => dropBanner('offline'));
  addEventListener('offline', () => addBanner('offline'));
  addEventListener('hashchange', () => void route());
  // The phone's Back (or swipe) inside the app returns to Nabz home; the check-in in progress is dropped, as "Back home" does.
  addEventListener('popstate', () => {
    if (!$('screen') || S.screen === 'home') return;
    stopAll();
    S.session = null;
    S.phase = 'ask';
    go(S.profile ? 'home' : 'lang');
  });
  document.addEventListener('pointerdown', primeOnce, { once: true });
  void route();
}

if (typeof document !== 'undefined' && document.getElementById('app')) boot();
