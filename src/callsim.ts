// In-browser "incoming call" simulator. It behaves as Twilio does: POSTs to /api/call/start, executes the TwiML
// it gets back (Play, Say, Pause, Gather, Redirect, Dial, Hangup), and POSTs each Gather result (SpeechResult or Digits) to
// the action URL. The server code is the real webhook code, so this proves the phone flow end to end without a phone network.
// Mounted by the app at #call: mountCallSim(root, { lang, demo }). demo plays canned answers (hands-free, for the video).
import './callsim.css';
import { parseTwiml, type GatherOpts, type Prompt, type Verb } from './twiml.js';
import { CALL_LINES, LINE_KEYS, isCallLang, type CallLang, type LineKey } from '../api/call/_lines';
import type { Lang } from './types.js';
import { listen, sttSupported } from './speech.js';
import { feed } from './demo.js';
import * as voice from './voice.js';

export interface CallSimOpts {
  lang: Lang;
  demo?: boolean | 'red';   // true: everyday check-in; 'red': stroke signs → EMERGENCY → press 1 for family
  family?: string;          // shown as the family number in the emergency demo (never dialled: this is a simulator)
  base?: string;            // API origin, default same origin
  waitForTap?: boolean;     // demo opened straight from a link: sound is locked until a tap, so do not auto-answer
}

type Phase = 'ringing' | 'connecting' | 'live' | 'ended';
type Outcome = 'emergency' | 'check_today' | 'logged' | 'declined' | 'failed' | 'hung_up' | 'family';

// ---------- captions: what a prompt says, recovered from the clip URL or the <Say> text ----------
const JOIN_TEXT: Record<string, string> = { bp: 'BP', by: 'by', sugar: 'sugar' };
interface Caption { text: string; gloss?: string; key?: LineKey }
const keyByText = new Map<string, { lang: CallLang; key: LineKey }>();
for (const l of ['ta', 'hi', 'en'] as const) for (const k of LINE_KEYS) keyByText.set(CALL_LINES[l][k], { lang: l, key: k });

function captions(prompts: Prompt[]): Caption[] {
  const out: Caption[] = [];
  let pieces: string[] = [];
  const flush = () => { if (pieces.length) out.push({ text: `${pieces.join(' ')}.` }); pieces = []; };
  for (const p of prompts) {
    if ('pause' in p) continue;
    if ('play' in p) {
      const m = /\/voice\/(ta|hi|en)\/(?:(num)\/(\d+)|(join)\/(\w+)|call_(\w+))\.mp3/.exec(new URL(p.play, location.href).pathname);
      if (!m) { flush(); out.push({ text: '…' }); continue; }
      if (m[2]) { pieces.push(m[3]); continue; }
      if (m[4]) { if (m[5] !== 'ok') pieces.push(JOIN_TEXT[m[5]] ?? m[5]); continue; }
      flush();
      const key = m[6] as LineKey, lang = m[1] as CallLang;
      out.push({ text: CALL_LINES[lang][key] ?? key, key, ...(lang !== 'en' && CALL_LINES.en[key] ? { gloss: CALL_LINES.en[key] } : {}) });
      continue;
    }
    flush();
    const hit = keyByText.get(p.say);
    out.push({ text: p.say, ...(hit ? { key: hit.key } : {}), ...(hit && hit.lang !== 'en' ? { gloss: CALL_LINES.en[hit.key] } : {}) });
  }
  flush();
  return out;
}
const langOf = (bcp: string | undefined, fallback: CallLang): CallLang => {
  const l = (bcp ?? '').slice(0, 2);
  return isCallLang(l) ? l : fallback;
};

// ---------- demo scripts: canned answers chosen by what Nabz just asked ----------
type Answer = { speech: string } | { digits: string };
const SCRIPTS: Record<CallLang, Partial<Record<LineKey, Answer>> & { red: string }> = {
  ta: {
    lang_pick: { digits: '1' }, ask_bp: { speech: 'BP நூத்தி எம்பது by தொண்ணூறு' }, ask_sugar: { speech: 'sugar 210, saapdradhukku munnaadi' },
    ask_med_bp: { speech: 'ஆமா, போட்டாச்சு' }, ask_med_sugar: { digits: '2' }, ask_med_other: { speech: 'ஆமா' }, ask_meds_all: { speech: 'ஆமா' },
    ask_symptoms: { speech: 'konjam thalai suthudhu' }, q_right: { speech: 'ஆமா' }, emergency_family: { digits: '1' },
    red: 'BP 190 by 120, ஒரு பக்கம் கை கால் வரல, வாய் கோணிடுச்சு',
  },
  hi: {
    lang_pick: { digits: '2' }, ask_bp: { speech: 'upar 150 neeche 90' }, ask_sugar: { speech: 'khaali pet do sau das' },
    ask_med_bp: { speech: 'haan le li' }, ask_med_sugar: { digits: '2' }, ask_med_other: { speech: 'haan' }, ask_meds_all: { speech: 'haan' },
    ask_symptoms: { speech: 'subah se thoda chakkar aa raha hai' }, q_right: { speech: 'हाँ' }, emergency_family: { digits: '1' },
    red: 'BP 170 by 100, haath pair ek taraf kamzor, zubaan ladkhada rahi',
  },
  en: {
    lang_pick: { digits: '3' }, ask_bp: { speech: 'one eighty by ninety' }, ask_sugar: { speech: 'fasting sugar 210' },
    ask_med_bp: { speech: 'yes I took it' }, ask_med_sugar: { digits: '2' }, ask_med_other: { speech: 'yes' }, ask_meds_all: { speech: 'yes' },
    ask_symptoms: { speech: 'slight headache' }, q_right: { speech: 'yes' }, emergency_family: { digits: '1' },
    red: 'BP 190 by 120, my face is drooping and I cannot lift my arm',
  },
};
function demoAnswer(lang: CallLang, caps: Caption[], red: boolean): Answer | null {
  const keys = caps.map((c) => c.key).filter(Boolean) as LineKey[];
  if (red && keys.includes('ask_bp')) return { speech: SCRIPTS[lang].red };
  const asked = keys.find((k) => k.startsWith('ask_') || k === 'lang_pick' || k === 'emergency_family') ?? (keys.includes('q_right') ? 'q_right' : null);
  return asked ? SCRIPTS[lang][asked] ?? null : null;
}

// ---------- DTMF tones (the keypad should sound like one) ----------
const DTMF: Record<string, [number, number]> = {
  1: [697, 1209], 2: [697, 1336], 3: [697, 1477], 4: [770, 1209], 5: [770, 1336], 6: [770, 1477],
  7: [852, 1209], 8: [852, 1336], 9: [852, 1477], '*': [941, 1209], 0: [941, 1336], '#': [941, 1477],
};
let audioCtx: AudioContext | null = null;
function tone(k: string): void {
  try {
    audioCtx ??= new AudioContext();
    const g = audioCtx.createGain();
    g.gain.value = 0.08;
    g.connect(audioCtx.destination);
    for (const f of DTMF[k] ?? []) {
      const o = audioCtx.createOscillator();
      o.frequency.value = f;
      o.connect(g);
      o.start();
      o.stop(audioCtx.currentTime + 0.14);
    }
  } catch { /* no audio: the key still works */ }
}

// ---------- icons (one stroke family, 24px grid) ----------
const ICON = {
  call: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
  end: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15.5c5-4.6 13-4.6 18 0l-2.4 2.6-3.6-1.7v-2.6c-2-.6-4-.6-6 0v2.6l-3.6 1.7z"/></svg>',
  mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
};
const KEYS: [string, string][] = [['1', ''], ['2', 'abc'], ['3', 'def'], ['4', 'ghi'], ['5', 'jkl'], ['6', 'mno'], ['7', 'pqrs'], ['8', 'tuv'], ['9', 'wxyz'], ['*', ''], ['0', '+'], ['#', '']];

const UI: Record<CallLang, { caller: string; incoming: string; answer: string; decline: string; speaking: string; listen: string; keys: string; ended: string; connecting: string; family: string }> = {
  ta: { caller: 'நப்ஸ்', incoming: 'தினசரி அழைப்பு', answer: 'பதில்', decline: 'வேண்டாம்', speaking: 'நப்ஸ் பேசுது', listen: 'சொல்லுங்க…', keys: 'பட்டன் அழுத்துங்க', ended: 'அழைப்பு முடிந்தது', connecting: 'இணைக்கிறது…', family: 'குடும்பம்' },
  hi: { caller: 'नब्ज़', incoming: 'रोज़ की कॉल', answer: 'उठाएँ', decline: 'काटें', speaking: 'नब्ज़ बोल रही है', listen: 'बोलिए…', keys: 'बटन दबाइए', ended: 'कॉल ख़त्म', connecting: 'जुड़ रहा है…', family: 'परिवार' },
  en: { caller: 'Nabz', incoming: 'Daily check-in', answer: 'Answer', decline: 'Decline', speaking: 'Nabz is speaking', listen: 'Speak now…', keys: 'Press a key', ended: 'Call ended', connecting: 'Connecting…', family: 'Family' },
};

const OUTCOME: Record<Outcome, { label: string; note: string }> = {
  emergency: { label: 'EMERGENCY', note: 'Nabz told the patient to call 108 now.' },
  family: { label: 'EMERGENCY · family connected', note: 'On a real call Twilio now rings the family number. The simulator stops here.' },
  check_today: { label: 'CHECK TODAY', note: 'Nabz asked the patient to call the doctor today.' },
  logged: { label: 'LOGGED', note: 'Noted. Nabz calls again tomorrow.' },
  declined: { label: 'Declined', note: 'Nobody answered. A real schedule would retry once later in the morning.' },
  failed: { label: 'Call failed', note: 'The call server did not answer. Check your connection and call again.' },
  hung_up: { label: 'Hung up', note: 'The patient ended the call before the check-in finished.' },
};

const mmss = (ms: number) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const maskPhone = (p: string) => p.replace(/^(\+91)(\d{2})\d{4}(\d{4})$/, '$1 $2•• ••$3');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Mount the simulator into root. Returns an unmount function that hangs up and cleans everything. */
export function mountCallSim(root: HTMLElement, opts: CallSimOpts): () => void {
  const startLang: CallLang = isCallLang(opts.lang) ? opts.lang : 'en';
  let lang: CallLang = startLang;
  const red = opts.demo === 'red';
  const demo = !!opts.demo;
  const base = opts.base ?? '';
  const family = opts.family ?? (red ? '9876543210' : undefined);

  root.innerHTML = `
  <section class="cs" data-phase="ringing" lang="${lang}">
    <div class="cs-stage">
      <div class="cs-phone" role="group" aria-label="Simulated keypad phone">
        <div class="cs-ear" aria-hidden="true"></div>
        <div class="cs-lcd">
          <div class="cs-lcd-bar" aria-hidden="true">
            <span class="cs-sig"><i></i><i></i><i></i><i></i></span>
            <span class="cs-clock"></span>
            <span class="cs-bat"><i></i></span>
          </div>
          <div class="cs-lcd-body" aria-live="polite">
            <p class="cs-status"></p>
            <p class="cs-who"></p>
            <p class="cs-cap"></p>
            <div class="cs-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
            <p class="cs-digits" aria-label="Keys pressed"></p>
          </div>
          <div class="cs-lcd-soft" aria-hidden="true"><span class="cs-soft-l"></span><span class="cs-soft-r"></span></div>
        </div>
        <div class="cs-calls">
          <button class="cs-key-call" type="button">${ICON.call}<span class="cs-sr"></span></button>
          <button class="cs-key-end" type="button">${ICON.end}<span class="cs-sr"></span></button>
        </div>
        <div class="cs-pad">
          ${KEYS.map(([d, l]) => `<button type="button" class="cs-key" data-k="${d}" aria-label="${d === '1' ? '1, yes' : d === '2' ? '2, no' : d === '*' ? 'star' : d === '#' ? 'hash' : d}"><b>${d}</b><small>${l}</small></button>`).join('')}
        </div>
      </div>
      <p class="cs-note" role="status" hidden></p>
      <form class="cs-type" hidden>
        <label for="cs-type-in">Type the answer instead</label>
        <div><input id="cs-type-in" autocomplete="off" enterkeyhint="send"><button type="submit">Send</button></div>
      </form>
      <div class="cs-after" hidden>
        <button type="button" class="cs-again">Call again</button>
      </div>
    </div>
    <aside class="cs-line" aria-label="Call transcript">
      <h2>On the line</h2>
      <p class="cs-lede">The same webhooks Twilio calls, running for real. Only the phone network is simulated.</p>
      <ol class="cs-log" aria-live="polite"></ol>
      <div class="cs-outcome" hidden></div>
      <details class="cs-trace"><summary>Webhook trace</summary><ol></ol></details>
    </aside>
  </section>`;

  const $ = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  const sec = $<HTMLElement>('.cs');
  const status = $<HTMLElement>('.cs-status'), who = $<HTMLElement>('.cs-who'), cap = $<HTMLElement>('.cs-cap'), digitsEl = $<HTMLElement>('.cs-digits');
  const clock = $<HTMLElement>('.cs-clock'), softL = $<HTMLElement>('.cs-soft-l'), softR = $<HTMLElement>('.cs-soft-r');
  const callKey = $<HTMLButtonElement>('.cs-key-call'), endKey = $<HTMLButtonElement>('.cs-key-end');
  const typeForm = $<HTMLFormElement>('.cs-type'), typeIn = $<HTMLInputElement>('#cs-type-in');
  const note = $<HTMLElement>('.cs-note'), after = $<HTMLElement>('.cs-after'), log = $<HTMLOListElement>('.cs-log');
  const outcomeEl = $<HTMLElement>('.cs-outcome'), trace = $<HTMLOListElement>('.cs-trace ol');

  let phase: Phase = 'ringing';
  let alive = true;          // false after unmount
  let callId = 0;            // bumps on every new call, so stale async work stops
  let t0 = 0, tick: ReturnType<typeof setInterval> | undefined;
  let audio: HTMLAudioElement | null = null;
  let onKey: ((k: string) => void) | null = null;   // set while a Gather is collecting
  let interrupt: (() => void) | null = null;        // stops the prompt being played (barge-in)
  let lastLevel: Outcome | null = null;

  const setPhase = (p: Phase) => { phase = p; sec.dataset.phase = p; };
  const setLcd = (s: string, w = '', c = '') => { status.textContent = s; who.textContent = w; cap.textContent = c; };
  const showNote = (t: string | null) => { note.hidden = !t; note.textContent = t ?? ''; };
  const ui = () => UI[lang];

  function labelKeys(): void {
    const ringing = phase === 'ringing';
    softL.textContent = ringing ? ui().answer : '';
    softR.textContent = ringing ? ui().decline : phase === 'ended' ? '' : 'End';
    (callKey.querySelector('.cs-sr') as HTMLElement).textContent = ringing ? 'Answer the call' : 'Call';
    (endKey.querySelector('.cs-sr') as HTMLElement).textContent = ringing ? 'Decline the call' : 'Hang up';
    callKey.disabled = !(ringing || phase === 'ended');
    endKey.disabled = phase === 'ended';
  }

  function addLog(who: 'nabz' | 'you' | 'sys', html: string): void {
    const li = document.createElement('li');
    li.className = `cs-say cs-say-${who}`;
    li.innerHTML = html;
    log.append(li);
    li.scrollIntoView?.({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
  const logNabz = (c: Caption) => addLog('nabz', `<span class="cs-tag">Nabz</span><p lang="${lang}">${esc(c.text)}</p>${c.gloss ? `<p class="cs-gloss" lang="en">${esc(c.gloss)}</p>` : ''}`);
  const logYou = (a: Answer) => addLog('you', 'digits' in a
    ? `<span class="cs-tag">Patient</span><p><span class="cs-keycap">${esc(a.digits || '—')}</span> on the keypad</p>`
    : `<span class="cs-tag">Patient</span><p lang="${lang}">${a.speech ? esc(a.speech) : '<em>(silence)</em>'}</p>`);

  function traceStep(path: string, params: URLSearchParams | null, verbs: Verb[] | string): void {
    const li = document.createElement('li');
    const u = new URL(path, location.href);
    const s = u.searchParams.get('s');
    if (s) u.searchParams.set('s', `‹sealed ${(s.length / 1024).toFixed(1)} KB›`);
    const sent = params && [...params].length ? [...params].map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ') : '';
    const got = typeof verbs === 'string' ? verbs : verbs.map(summarise).join('\n');
    li.innerHTML = `<code class="cs-req">POST ${esc(decodeURIComponent(u.pathname + u.search))}${sent ? `\n  ${esc(sent)}` : ''}</code><code class="cs-res">${esc(got)}</code>`;
    trace.append(li);
  }
  const summarise = (v: Verb): string => {
    if ('gather' in v) return `<Gather input="${v.gather.input}"${v.gather.language ? ` ${v.gather.language}` : ''}>\n${v.prompts.map((p) => `  ${summarise(p)}`).join('\n')}`;
    if ('play' in v) return `<Play> ${new URL(v.play, location.href).pathname}`;
    if ('say' in v) return `<Say ${v.lang}> ${v.say.length > 48 ? `${v.say.slice(0, 48)}…` : v.say}`;
    if ('pause' in v) return `<Pause ${v.pause}s>`;
    if ('dial' in v) return `<Dial> ${maskPhone(v.dial)}`;
    if ('redirect' in v) return '<Redirect>';
    return '<Hangup/>';
  };

  // ---- speaking ----
  async function playUrl(url: string, id: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const a = new Audio(url);
      audio = a;
      const done = () => { clearTimeout(guard); interrupt = null; resolve(); };
      const guard = setTimeout(done, 30_000);
      interrupt = () => { a.pause(); done(); };
      a.onended = done;
      a.onerror = done;
      a.play().catch(async () => { if (id === callId) await sleep(1400); done(); }); // autoplay blocked: keep the pace
    });
  }
  async function sayText(text: string, l: CallLang, id: number): Promise<void> {
    let stopped = false;
    interrupt = () => { stopped = true; try { voice.stop(); } catch { /* nothing playing */ } };
    const startedAt = Date.now();
    let src: string = 'none';
    try { src = await voice.say({ text }, l); } catch { src = 'none'; }
    // No voice at all: hold the caption long enough to read it.
    if (!stopped && src === 'none' && id === callId) await sleep(Math.max(0, Math.min(6000, 900 + text.length * 45) - (Date.now() - startedAt)));
    interrupt = null;
  }
  async function speak(prompts: Prompt[], id: number): Promise<Caption[]> {
    const caps = captions(prompts);
    for (const c of caps) logNabz(c);
    setLcd(ui().speaking, ui().caller, caps.map((c) => c.text).join(' '));
    sec.dataset.mode = 'speaking';
    for (const p of prompts) {
      if (id !== callId || !alive) break;
      if ('pause' in p) await sleep(p.pause * 1000);
      else if ('play' in p) await playUrl(p.play, id);
      else await sayText(p.say, langOf(p.lang, lang), id);
      if (!interrupt && sec.dataset.barge === '1') break;
    }
    sec.dataset.barge = '';
    return caps;
  }

  // ---- gathering ----
  function gather(g: GatherOpts, caps: Caption[], id: number, early: string): Promise<URLSearchParams> {
    const glang = langOf(g.language, lang);
    const wantsSpeech = g.input.includes('speech'), wantsKeys = g.input.includes('dtmf');
    return new Promise((resolve) => {
      let digits = early, settled = false, stopListen: (() => void) | null = null, timer: ReturnType<typeof setTimeout> | undefined, cancelFeed: (() => void) | null = null;
      const finish = (p: Record<string, string>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer); stopListen?.(); cancelFeed?.();
        onKey = null; typeForm.hidden = true; digitsEl.textContent = ''; sec.dataset.mode = '';
        resolve(new URLSearchParams(p));
      };
      const arm = (secs = g.timeout ?? 5) => { clearTimeout(timer); timer = setTimeout(() => finish(digits ? { Digits: digits } : {}), secs * 1000); };
      const submitDigits = () => { logYou({ digits }); finish({ Digits: digits }); };
      const pressed = (k: string) => {
        if (!wantsKeys) return;
        if (k === (g.finishOnKey ?? '#')) { submitDigits(); return; }
        digits += k;
        digitsEl.textContent = digits;
        if (g.numDigits && digits.length >= g.numDigits) submitDigits(); else arm();
      };
      onKey = pressed;
      if (early) { digitsEl.textContent = digits; if (g.numDigits && digits.length >= g.numDigits) { submitDigits(); return; } }
      const canHear = wantsSpeech && (demo || sttSupported()); // never show "speak now" to a browser that cannot listen
      setLcd(canHear ? ui().listen : ui().keys, ui().caller, caps.map((c) => c.text).join(' '));
      sec.dataset.mode = canHear ? 'listening' : 'keys';
      typeForm.hidden = !wantsSpeech;
      typeForm.onsubmit = (e) => { e.preventDefault(); const t = typeIn.value.trim(); if (!t) return; typeIn.value = ''; logYou({ speech: t }); finish({ SpeechResult: t }); };

      if (demo) {
        const a = demoAnswer(glang, caps, red);
        setTimeout(() => {
          if (settled || id !== callId) return;
          if (!a) { arm(1); return; }
          if ('digits' in a) { [...a.digits].forEach((k, i) => setTimeout(() => { if (!settled) { tone(k); flash(k); pressed(k); } }, 350 * i)); return; }
          cancelFeed = feed(a.speech, {
            onInterim: (alts) => { cap.textContent = alts[0] ?? ''; sec.dataset.mode = 'hearing'; },
            onFinal: (alts) => { logYou({ speech: alts[0] }); finish({ SpeechResult: alts[0], Confidence: '0.91' }); },
          }, 150);
        }, 900);
        return;
      }
      arm();
      if (wantsSpeech && sttSupported()) {
        stopListen = listen({
          lang: glang, continuous: false,
          onInterim: (alts) => { cap.textContent = alts[0] ?? ''; sec.dataset.mode = 'hearing'; arm(g.timeout ?? 5); },
          onFinal: (alts) => { if (alts[0]) { logYou({ speech: alts[0] }); finish({ SpeechResult: alts[0] }); } },
          onError: (code) => {
            showNote(code === 'not-allowed' || code === 'service-not-allowed'
              ? 'The microphone is blocked. Answer with the keypad, or type below.'
              : code === 'no-speech' ? null : 'Listening stopped. Answer with the keypad, or type below.');
          },
        });
      } else if (wantsSpeech) {
        showNote('This browser cannot listen. Answer with the keypad, or type below.');
        clearTimeout(timer); // no recogniser: wait for a key or typed answer instead of timing out
      }
    });
  }

  function flash(k: string): void {
    const b = root.querySelector<HTMLButtonElement>(`.cs-key[data-k="${CSS.escape(k)}"]`);
    if (!b) return;
    b.classList.add('is-down');
    setTimeout(() => b.classList.remove('is-down'), 160);
  }

  // ---- the call ----
  async function post(url: string, params: URLSearchParams | null, id: number): Promise<Verb[] | null> {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: params?.toString() ?? '' });
      const body = await res.text();
      if (!res.ok) { traceStep(url, params, `HTTP ${res.status}`); return null; }
      const verbs = parseTwiml(body);
      if (id === callId) traceStep(url, params, verbs);
      return verbs;
    } catch (e) {
      traceStep(url, params, `network error: ${(e as Error).message}`);
      return null;
    }
  }

  function levelFrom(caps: Caption[]): void {
    for (const c of caps) {
      if (c.key === 'emergency') lastLevel = 'emergency';
      else if (c.key === 'check_today') lastLevel = 'check_today';
      else if (c.key === 'logged') lastLevel = 'logged';
    }
  }

  async function exec(verbs: Verb[], id: number): Promise<void> {
    for (const v of verbs) {
      if (id !== callId || !alive) return;
      if ('gather' in v) {
        let early = '';
        onKey = (k) => { early += k; sec.dataset.barge = '1'; interrupt?.(); }; // keypad barge-in during prompts, as on Twilio
        const caps = await speak(v.prompts, id);
        levelFrom(caps);
        if (id !== callId) return;
        const p = await gather(v.gather, caps, id, early);
        if (id !== callId) return;
        if (!p.has('SpeechResult') && !p.has('Digits')) logYou({ speech: '' });
        setLcd(ui().connecting, ui().caller, '');
        const next = await post(v.gather.action, p, id);
        if (!next) return end('failed', id);
        return exec(next, id);
      }
      if ('redirect' in v) {
        const next = await post(v.redirect, null, id);
        if (!next) return end('failed', id);
        return exec(next, id);
      }
      if ('dial' in v) {
        addLog('sys', `<p>Connecting to the family <span class="cs-keycap">${esc(maskPhone(v.dial))}</span>. On a real call Twilio bridges the family in now.</p>`);
        setLcd(ui().connecting, `${ui().family} ${maskPhone(v.dial)}`, '');
        sec.dataset.mode = 'dialing';
        await sleep(2600);
        return end('family', id);
      }
      if ('hangup' in v) return end(lastLevel ?? 'hung_up', id);
      const caps = await speak([v], id);
      levelFrom(caps);
    }
    end(lastLevel ?? 'hung_up', id); // falling off the end of a document hangs up, as on Twilio
  }

  function end(o: Outcome, id: number): void {
    if (id !== callId || phase === 'ended') return;
    clearInterval(tick);
    try { voice.stop(); } catch { /* nothing playing */ }
    audio?.pause();
    onKey = null; interrupt = null; typeForm.hidden = true;
    setPhase('ended');
    sec.dataset.outcome = o;
    sec.dataset.mode = '';
    labelKeys();
    const dur = t0 ? mmss(Date.now() - t0) : '00:00';
    setLcd(ui().ended, dur, OUTCOME[o].label);
    outcomeEl.hidden = false;
    outcomeEl.dataset.outcome = o;
    outcomeEl.innerHTML = `<p class="cs-out-label">${esc(OUTCOME[o].label)}</p><p>${esc(OUTCOME[o].note)}</p><p class="cs-out-dur">Call length ${dur}</p>`;
    after.hidden = false;
  }

  async function answer(): Promise<void> {
    if (phase !== 'ringing') return;
    const id = callId;
    try { voice.prime(); } catch { /* voice not ready: captions still show */ }
    try { audioCtx ??= new AudioContext(); void audioCtx.resume(); } catch { /* no WebAudio */ }
    setPhase('connecting');
    labelKeys();
    setLcd(ui().connecting, ui().caller, '');
    t0 = Date.now();
    clock.textContent = '00:00';
    tick = setInterval(() => { clock.textContent = mmss(Date.now() - t0); }, 500);
    const q = new URLSearchParams();
    if (isCallLang(opts.lang)) q.set('lang', lang);
    if (family) q.set('family', family);
    const verbs = await post(`${base}/api/call/start${q.size ? `?${q}` : ''}`, null, id);
    if (id !== callId) return;
    if (!verbs) return end('failed', id);
    setPhase('live');
    labelKeys();
    await exec(verbs, id);
  }

  function ring(): void {
    callId++;
    lang = startLang;
    sec.setAttribute('lang', lang);
    lastLevel = null; t0 = 0;
    log.innerHTML = ''; trace.innerHTML = '';
    outcomeEl.hidden = true; after.hidden = true; showNote(null);
    delete sec.dataset.outcome;
    setPhase('ringing');
    labelKeys();
    clock.textContent = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
    setLcd(ui().incoming, ui().caller, '');
    if (demo && !opts.waitForTap) { const id = callId; setTimeout(() => { if (id === callId && phase === 'ringing') void answer(); }, 1800); }
  }

  callKey.onclick = () => { if (phase === 'ringing') void answer(); else if (phase === 'ended') ring(); };
  endKey.onclick = () => { if (phase === 'ringing') end('declined', callId); else if (phase !== 'ended') end('hung_up', callId); };
  $<HTMLButtonElement>('.cs-again').onclick = () => ring();
  root.querySelectorAll<HTMLButtonElement>('.cs-key').forEach((b) => {
    b.onclick = () => { const k = b.dataset.k!; tone(k); flash(k); onKey?.(k); };
  });
  const keydown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (/^[0-9*#]$/.test(e.key) && onKey) { tone(e.key); flash(e.key); onKey(e.key); }
  };
  document.addEventListener('keydown', keydown);

  ring();

  return () => {
    alive = false;
    callId++;
    clearInterval(tick);
    try { voice.stop(); } catch { /* nothing playing */ }
    audio?.pause();
    document.removeEventListener('keydown', keydown);
    root.innerHTML = '';
  };
}
