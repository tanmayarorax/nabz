// Shared core of the stateless Twilio voice webhooks (api/call/start, api/call/step, api/call/outbound).
// The whole call state rides in the `s` query parameter of each <Gather action>: deflate-raw → AES-256-GCM → base64url.
// GCM's tag authenticates it (the HMAC role the brief asks for) AND encrypts it, so readings and the family number never sit
// in clear text in Twilio's request logs. The same pure engine as the app (src/checkin.ts) decides every step and alert.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { Checkin, Profile, Readback, Session, Step, StepId } from '../../src/types.js';
import { applyAnswer, confirm, finish, nextStep, readbacks, reject, skip, startCheckin } from '../../src/checkin.js';
import { parseYesNo } from '../../src/parse.js';
import { seedDemo } from '../../src/history.js';
import { SYMPTOMS } from '../../src/lexicon.js';
import { twiml, type Prompt, type Verb } from '../../src/twiml.js';
import { CALL_LINES, DYNAMIC, SAY_VOICE, fillLine, isCallLang, type CallLang, type LineKey } from './_lines.js';

// ---------- state ----------
export type Phase = 'lang' | 'flow' | 'emergency' | 'done';
export interface CallState {
  v: 1;
  ph: Phase;
  tries: number;          // failed attempts at the current question (no input, not understood, unclear yes/no, rejected)
  lang: CallLang;
  t: number;              // issued at (ms); states older than MAX_AGE are refused
  s?: Session;
}
const MAX_AGE_MS = 2 * 3600_000;
const MAX_STATE_JSON = 64_000;
const HISTORY_DAYS = 3;
const RAW_MAX = 160;

const DEV_SECRET = 'nabz-dev-only-not-secret';
function stateKey(): Buffer {
  // CALL_STATE_SECRET in production. Without it, the Twilio auth token (secret anyway); with neither, Twilio is not configured,
  // so no TwiML from this server can ever be executed by a phone network and a public dev key does no harm (simulator only).
  const secret = process.env.CALL_STATE_SECRET || process.env.TWILIO_AUTH_TOKEN || DEV_SECRET;
  return createHash('sha256').update(`nabz-call-state:v1:${secret}`).digest();
}

const lite = (c: Checkin): Checkin => ({ ...c, utterances: [], triage: { level: c.triage.level, flags: [] } });
/** Keep the state small: last 3 days of history without speech, today's speech capped, `pending.before` reduced to what differs. */
function compact(s: Session): unknown {
  const last = s.history.slice(-HISTORY_DAYS).map(lite);
  const { name: _name, ...profile } = s.profile; // the call never says the name; it stays on the phone
  const checkin = { ...s.checkin, utterances: s.checkin.utterances.map((u) => ({ ...u, raw: u.raw.slice(0, RAW_MAX) })) };
  const b = s.pending?.before;
  return { m: s.mode, p: profile, c: checkin, h: last, k: s.skipped, q: s.pending ? { st: s.pending.step, bc: b?.checkin, bk: b?.skipped } : null };
}
interface Packed { m: Session['mode']; p: Profile; c: Checkin; h: Checkin[]; k: StepId[]; q: { st: Step; bc?: Checkin; bk?: StepId[] } | null }
function expand(x: Packed): Session {
  const base: Session = { mode: x.m, profile: x.p, checkin: x.c, history: x.h, pending: null, skipped: x.k };
  if (!x.q) return base;
  // In check-in mode applyAnswer never changes profile or history, so `before` differs only in checkin and skipped.
  const before: Session | null = x.q.bc ? { ...base, checkin: x.q.bc, skipped: x.q.bk ?? [], pending: null } : null;
  return { ...base, pending: { step: x.q.st, before } };
}

export function encodeState(st: CallState): string {
  const json = JSON.stringify({ ...st, s: st.s ? compact(st.s) : undefined });
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', stateKey(), iv);
  const ct = Buffer.concat([c.update(deflateRawSync(Buffer.from(json, 'utf8'), { level: 9 })), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}

/** null for anything tampered, expired, oversized or malformed. */
export function decodeState(token: string | null, now = Date.now()): CallState | null {
  if (!token || token.length > 8000 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const buf = Buffer.from(token, 'base64url');
    if (buf.length < 29) return null;
    const d = createDecipheriv('aes-256-gcm', stateKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const z = Buffer.concat([d.update(buf.subarray(28)), d.final()]);
    const o = JSON.parse(inflateRawSync(z, { maxOutputLength: MAX_STATE_JSON }).toString('utf8')) as Omit<CallState, 's'> & { s?: Packed };
    if (o.v !== 1 || !isCallLang(o.lang) || typeof o.t !== 'number' || now - o.t > MAX_AGE_MS || o.t - now > 60_000) return null;
    return { v: 1, ph: o.ph, tries: o.tries | 0, lang: o.lang, t: o.t, ...(o.s ? { s: expand(o.s) } : {}) };
  } catch {
    return null;
  }
}

// ---------- Twilio request authenticity ----------
/** X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + each POST param name+value, sorted by name)). twilio.com/docs/usage/security */
export function twilioSignature(authToken: string, url: string, params: URLSearchParams): string {
  const keys = [...new Set(params.keys())].sort();
  const data = url + keys.map((k) => params.getAll(k).map((v) => k + v).join('')).join('');
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}
function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
/** 'twilio' = signed and valid; 'sim' = unsigned (the in-browser simulator); 'bad' = a signature that does not verify.
 *  Unsigned requests are served because TwiML returned to anything but Twilio has no effect: it cannot place or bridge a call,
 *  and the only Dial target lives inside the encrypted state, which a client cannot forge. */
export function requestOrigin(req: Request, params: URLSearchParams): 'twilio' | 'sim' | 'bad' {
  const sig = req.headers.get('x-twilio-signature');
  if (!sig) return 'sim';
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token) return 'bad';
  const u = new URL(req.url);
  u.port = ''; // Twilio drops an explicit port from HTTPS voice callbacks before signing
  const candidates = new Set([req.url, u.toString()]);
  return [...candidates].some((url) => safeEq(twilioSignature(token, url, params), sig)) ? 'twilio' : 'bad';
}

// ---------- phone numbers ----------
/** Indian mobile numbers only (+91, 10 digits starting 6–9): limits toll fraud to the numbers this product serves. */
export function indianMobile(raw: string | undefined): string | null {
  const d = (raw ?? '').replace(/[\s()-]/g, '').replace(/^\+/, '');
  const m = /^(?:91|0)?([6-9]\d{9})$/.exec(d);
  return m ? `+91${m[1]}` : null;
}

// ---------- speaking ----------
/** clip(lang, key) → absolute URL of a pre-rendered human clip, or null. Keys: 'call_<line>', 'num/<n>', 'join/<id>'. */
export interface Ctx { origin: string; clip: (lang: CallLang, key: string) => Promise<string | null> }
const say = (lang: CallLang, text: string): Prompt => ({ say: text, lang: `${lang}-IN`, voice: SAY_VOICE[lang] });

async function line(ctx: Ctx, lang: CallLang, key: LineKey, vars?: Record<string, string | number>): Promise<Prompt> {
  const url = DYNAMIC.has(key) ? null : await ctx.clip(lang, `call_${key}`);
  return url ? { play: url } : say(lang, fillLine(CALL_LINES[lang][key], vars));
}

/** Read-backs from the pre-rendered human clips when every piece exists ("BP" 180 "by" 90), else one <Say>. */
async function assembled(ctx: Ctx, lang: CallLang, keys: string[], fallback: () => Promise<Prompt>): Promise<Prompt[]> {
  const urls = await Promise.all(keys.map((k) => ctx.clip(lang, k)));
  return urls.every(Boolean) ? urls.map((u) => ({ play: u! })) : [await fallback()];
}
const bpPrompt = (ctx: Ctx, lang: CallLang, sys: number, dia: number) =>
  assembled(ctx, lang, ['join/bp', `num/${sys}`, 'join/by', `num/${dia}`], () => line(ctx, lang, 'rb_bp', { s: sys, d: dia }));

const symptomLabel = (id: string, lang: CallLang): string => {
  const def = SYMPTOMS.find((x) => x.id === id);
  return (lang === 'en' ? def?.en : def?.native?.[lang]) ?? def?.en ?? id;
};
const LIST_JOIN: Record<CallLang, string> = { ta: ', ', hi: ', ', en: ', ' };
const CMP_SAY: Record<CallLang, Record<'above' | 'below', string>> = {
  ta: { above: '{n}-க்கு மேல', below: '{n}-க்கு கீழ' }, hi: { above: '{n} से ज़्यादा', below: '{n} से कम' }, en: { above: 'above {n}', below: 'below {n}' },
};

function medKind(s: Session, medId: string): 'bp' | 'sugar' | 'other' {
  const m = s.profile.meds.find((x) => x.id === medId);
  return m?.forCondition === 'hypertension' ? 'bp' : m?.forCondition === 'diabetes' ? 'sugar' : 'other';
}

async function readbackPrompts(ctx: Ctx, lang: CallLang, s: Session, r: Readback): Promise<Prompt[]> {
  switch (r.kind) {
    case 'bp': return bpPrompt(ctx, lang, r.bp.sys, r.bp.dia);
    case 'sugar': {
      const key = r.sugar.kind === 'fasting' ? 'rb_sugar_fasting' : r.sugar.kind === 'post_meal' ? 'rb_sugar_post' : 'rb_sugar';
      const cmp = r.sugar.cmp;
      const fb = () => line(ctx, lang, key, { g: cmp ? CMP_SAY[lang][cmp].replace('{n}', String(r.sugar.mgdl)) : r.sugar.mgdl });
      // a bound ("above 400") has no clip words, so it is said in full
      return key === 'rb_sugar' && !cmp ? assembled(ctx, lang, ['join/sugar', `num/${r.sugar.mgdl}`], fb) : [await fb()];
    }
    case 'med': return [await line(ctx, lang, `rb_med_${medKind(s, r.medId)}_${r.taken ? 'yes' : 'no'}` as LineKey)];
    case 'meds_all': return [await line(ctx, lang, r.taken ? 'rb_meds_all_yes' : 'rb_meds_all_no')];
    case 'symptoms': return r.present.length
      ? [await line(ctx, lang, 'rb_symptoms', { x: r.present.map((id) => symptomLabel(id, lang)).join(LIST_JOIN[lang]) })]
      : [await line(ctx, lang, 'rb_no_symptoms')];
    default: return [];
  }
}

/** Every value the pending answer filled. A symptoms answer with nothing found ("nothing", "kuch nahi") still gets read back. */
function pendingReadbacks(s: Session): Readback[] {
  const rbs = readbacks(s);
  return rbs.length || s.pending?.step.id !== 'symptoms' ? rbs : [{ kind: 'symptoms', present: [], denied: [] }];
}

// ---------- the flow ----------
export interface Input { speech: string; digits: string; confidence?: number }
export interface Turn { verbs: Verb[]; state: CallState }

const DTMF_YES = '1', DTMF_NO = '2';
const MAX_TRIES = 2;

/** Keypad BP: "180*90" (star documented on the prompt), or 4–6 digits with no star split after the systolic. */
export function digitsToBP(d: string): string | null {
  const star = /^(\d{2,3})\*(\d{2,3})$/.exec(d);
  if (star) return `${star[1]} by ${star[2]}`;
  if (!/^\d{4,6}$/.test(d)) return null;
  const cut = d.length === 6 || (d.length === 5 && /^[12]/.test(d)) ? 3 : 2;
  return `${d.slice(0, cut)} by ${d.slice(cut)}`;
}

/** What the keypad means for this step, as words the engine understands. */
function keypadText(step: Step, d: string): string | null {
  if (!d) return null;
  if (step.id === 'bp') return digitsToBP(d);
  if (step.id === 'sugar') return /^\d{2,3}$/.test(d) ? d : null;
  if (step.kind === 'yesno') return d === DTMF_YES ? 'yes' : d === DTMF_NO ? 'no' : null;
  return null;
}

/** A spoken yes/no below this Confidence is not trusted to confirm a reading; the read-back is repeated with the keypad hint. */
const MIN_YESNO_CONFIDENCE = 0.3;
function yesNo(inp: Input): 'yes' | 'no' | null {
  if (inp.digits === DTMF_YES) return 'yes';
  if (inp.digits === DTMF_NO) return 'no';
  if (!inp.speech || (inp.confidence !== undefined && inp.confidence < MIN_YESNO_CONFIDENCE)) return null;
  return parseYesNo(inp.speech);
}

async function askPrompts(ctx: Ctx, st: CallState, step: Step, retry: boolean): Promise<Prompt[]> {
  const L = (k: LineKey) => line(ctx, st.lang, k);
  const s = st.s!;
  switch (step.id) {
    case 'bp': return retry ? [await L('ask_bp'), await L('keys_bp')] : [await L('ask_bp')];
    case 'sugar': return retry ? [await L('ask_sugar'), await L('keys_sugar')] : [await L('ask_sugar')];
    case 'meds': return [await L(step.medId ? (`ask_med_${medKind(s, step.medId)}` as LineKey) : 'ask_meds_all'), await L('keys_yesno')];
    default: return [await L('ask_symptoms')];
  }
}

function gather(ctx: Ctx, next: CallState, kind: 'number' | 'yesno' | 'free' | 'menu' | 'family', prompts: Prompt[]): Verb[] {
  const action = `${ctx.origin}/api/call/step?s=${encodeState(next)}`;
  const language = `${next.lang}-IN`;
  const g =
    kind === 'number' ? { input: 'speech dtmf' as const, finishOnKey: '#', timeout: 8, speechTimeout: 'auto' as const, language }
    : kind === 'yesno' ? { input: 'speech dtmf' as const, numDigits: 1, timeout: 7, speechTimeout: 'auto' as const, language }
    : kind === 'free' ? { input: 'speech' as const, timeout: 8, speechTimeout: 'auto' as const, language }
    : { input: 'dtmf' as const, numDigits: 1, timeout: 10 };
  // actionOnEmptyResult: silence still comes back to us (re-ask or move on), never falls off the end of the document.
  return [{ gather: { ...g, action, actionOnEmptyResult: true }, prompts }, { redirect: action }];
}

async function ask(ctx: Ctx, st: CallState, step: Step, lead: Prompt[], retry: boolean): Promise<Verb[]> {
  const kind = step.kind === 'number' ? 'number' : step.kind === 'yesno' ? 'yesno' : 'free';
  return gather(ctx, st, kind, [...lead, ...(await askPrompts(ctx, st, step, retry))]);
}

/** Ask the next question, or finish the check-in and speak the verdict. */
async function advance(ctx: Ctx, st: CallState, lead: Prompt[]): Promise<Turn> {
  const s = st.s!;
  const step = nextStep(s);
  const next: CallState = { ...st, ph: 'flow', tries: 0 };
  if (step) return { verbs: await ask(ctx, next, step, lead, false), state: next };
  return verdict(ctx, { ...next, s: finish(s) }, lead);
}

async function verdict(ctx: Ctx, st: CallState, lead: Prompt[]): Promise<Turn> {
  const L = (k: LineKey) => line(ctx, st.lang, k);
  const tri = st.s!.checkin.triage;
  // Nothing by mouth to someone unconscious or fitting (choking risk), same rule as verdictKind in src/main.ts.
  const noOral = st.s!.checkin.symptoms.some((h) => !h.negated && (h.id === 'unconscious' || h.id === 'seizure'));
  const hypo = !noOral && tri.flags.some((f) => /hypo/.test(f.id)) ? [await L('hypo_aid')] : [];
  if (tri.level === 'emergency') {
    const fam = indianMobile(st.s!.profile.familyPhone);
    const head = [...lead, ...hypo, await L('emergency')];
    if (!fam) return done(st, [...head, { pause: 1 }, await L('emergency'), { hangup: true }]);
    const next: CallState = { ...st, ph: 'emergency', tries: 0 };
    return { verbs: gather(ctx, next, 'family', [...head, await L('emergency_family')]), state: next };
  }
  if (tri.level === 'check_today') return done(st, [...lead, ...hypo, await L('check_today'), await L('bye'), { hangup: true }]);
  return done(st, [...lead, await L('logged'), { hangup: true }]);
}

const done = (st: CallState, verbs: Verb[]): Turn => ({ verbs, state: { ...st, ph: 'done' } });

/** The first TwiML of a call: greeting + first question (or the language menu when the language is unknown). */
export async function opening(ctx: Ctx, st: CallState): Promise<Turn> {
  if (st.ph === 'lang' || !st.s) {
    const menu = await Promise.all((['ta', 'hi', 'en'] as const).map((l) => line(ctx, l, 'lang_pick')));
    const next: CallState = { ...st, ph: 'lang', s: undefined };
    return { verbs: gather(ctx, next, 'menu', menu), state: next };
  }
  return advance(ctx, st, [await line(ctx, st.lang, 'hello')]);
}

/** Demo patient for a language (SPEC §2): profile + last days of seeded history. familyPhone only if given (and valid). */
export function demoSession(lang: CallLang, family?: string, now = new Date()): Session {
  const { profile, history } = seedDemo(lang, now);
  const fam = indianMobile(family);
  return startCheckin({ ...profile, ...(fam ? { familyPhone: fam } : {}) }, history.slice(-HISTORY_DAYS), now);
}

/** One Gather result → the next TwiML. */
export async function turn(ctx: Ctx, st: CallState, inp: Input, now = new Date()): Promise<Turn> {
  const L = (k: LineKey) => line(ctx, st.lang, k);
  if (st.ph === 'done') return done(st, [{ hangup: true }]);

  if (st.ph === 'lang') {
    const lang = ({ '1': 'ta', '2': 'hi', '3': 'en' } as const)[inp.digits as '1' | '2' | '3'];
    if (lang) return opening(ctx, { ...st, lang, ph: 'flow', s: demoSession(lang, undefined, now) });
    if (st.tries + 1 > MAX_TRIES) return done(st, [{ hangup: true }]);
    return opening(ctx, { ...st, s: undefined, tries: st.tries + 1 });
  }

  if (st.ph === 'emergency') {
    const fam = indianMobile(st.s?.profile.familyPhone);
    if (inp.digits === '1' && fam) return done(st, [await L('connecting'), { dial: fam, timeout: 30 }, await L('emergency'), { hangup: true }]);
    return done(st, [await L('emergency'), { hangup: true }]);
  }

  let s = st.s!;
  // ---- answering a read-back ----
  if (s.pending) {
    const yn = yesNo(inp);
    if (yn === 'yes' || (!yn && st.tries + 1 > MAX_TRIES)) return advance(ctx, { ...st, s: confirm(s) }, []); // unanswered twice: keep what she said
    if (yn === 'no') {
      const step = s.pending.step;
      s = reject(s);
      if (st.tries + 1 > MAX_TRIES) return advance(ctx, { ...st, s: skip(s, step) }, [await L('move_on')]);
      const next: CallState = { ...st, s, tries: st.tries + 1 };
      return { verbs: await ask(ctx, next, step, [await L('didnt_catch')], true), state: next };
    }
    const next: CallState = { ...st, tries: st.tries + 1 };
    const rbs = await Promise.all(pendingReadbacks(s).map((r) => readbackPrompts(ctx, st.lang, s, r)));
    return { verbs: gather(ctx, next, 'yesno', [...rbs.flat(), await L('q_right')]), state: next };
  }

  // ---- answering a question ----
  const step = nextStep(s);
  if (!step) return verdict(ctx, { ...st, s: finish(s, now) }, []);
  const text = keypadText(step, inp.digits) ?? inp.speech.trim();
  const before = s;
  const applied = text ? applyAnswer(s, step, text, now) : { session: s, readback: null };
  s = applied.session;

  if (s.checkin.triage.level === 'emergency') return verdict(ctx, { ...st, s: finish(confirm(s), now) }, []); // never delay an emergency for a read-back
  if (applied.readback && s.pending) {
    const next: CallState = { ...st, s, tries: 0 };
    const rbs = await Promise.all(pendingReadbacks(s).map((r) => readbackPrompts(ctx, st.lang, s, r)));
    return { verbs: gather(ctx, next, 'yesno', [...rbs.flat(), await L('q_right')]), state: next };
  }
  if (s.skipped.length > before.skipped.length) return advance(ctx, { ...st, s }, [await L('move_on')]); // "don't know"
  // nothing understood (or silence)
  if (st.tries + 1 > MAX_TRIES) return advance(ctx, { ...st, s: skip(s, step) }, [await L('move_on')]);
  const next: CallState = { ...st, s, tries: st.tries + 1 };
  return { verbs: await ask(ctx, next, step, [await L('didnt_catch')], true), state: next };
}

// ---------- HTTP plumbing shared by the handlers ----------
export const xml = (verbs: Verb[], status = 200): Response =>
  new Response(twiml(verbs), { status, headers: { 'content-type': 'text/xml; charset=utf-8', 'cache-control': 'no-store' } });

export async function formOf(req: Request): Promise<URLSearchParams> {
  if (req.method !== 'POST') return new URLSearchParams();
  const body = await req.text();
  if (body.length > 20_000) throw new Error('body too large');
  return new URLSearchParams(body);
}

export function inputOf(f: URLSearchParams): Input {
  const conf = f.get('Confidence');
  return {
    speech: (f.get('SpeechResult') ?? '').slice(0, 500),
    digits: (f.get('Digits') ?? '').replace(/[^0-9*#]/g, '').slice(0, 12),
    ...(conf !== null && conf !== '' && Number.isFinite(Number(conf)) ? { confidence: Number(conf) } : {}),
  };
}

// The voice pipeline's manifest (scripts/render-voice.mjs → public/voice/manifest.json) lists every rendered clip with a content
// hash. One fetch per instance (re-tried after a minute if it failed) means <Play> never points at a missing file, which would
// end a real call with an application error.
interface ClipManifest { v: 1; langs: Partial<Record<string, { lines: Record<string, { h: string }>; joins: Record<string, { h: string }>; nums: { from: number; to: number; h: string } | null }>> }
const manifests = new Map<string, { at: number; p: Promise<ClipManifest | null> }>();
const RETRY_MS = 60_000;
function manifestOf(origin: string): Promise<ClipManifest | null> {
  const hit = manifests.get(origin);
  if (hit) return hit.p.then((m) => (m || Date.now() - hit.at < RETRY_MS ? m : manifestOf((manifests.delete(origin), origin))));
  const p = fetch(`${origin}/voice/manifest.json`, { signal: AbortSignal.timeout(2000) })
    .then((r) => (r.ok ? (r.json() as Promise<ClipManifest>) : null))
    .then((m) => (m && m.v === 1 && m.langs ? m : null), () => null);
  manifests.set(origin, { at: Date.now(), p });
  return p;
}
export function clipFinder(origin: string): Ctx['clip'] {
  return async (lang, key) => {
    const L = (await manifestOf(origin))?.langs[lang];
    if (!L) return null;
    const base = `${origin}/voice/${lang}`;
    const num = /^num\/(\d+)$/.exec(key);
    if (num) return L.nums && +num[1] >= L.nums.from && +num[1] <= L.nums.to ? `${base}/num/${+num[1]}.mp3?v=${L.nums.h}` : null;
    const join = /^join\/(\w+)$/.exec(key);
    if (join) return L.joins[join[1]] ? `${base}/join/${join[1]}.mp3?v=${L.joins[join[1]].h}` : null;
    return L.lines[key] ? `${base}/${key}.mp3?v=${L.lines[key].h}` : null;
  };
}
export function _resetClipCache(): void { manifests.clear(); }

/** Public origin of this deployment as Twilio sees it. */
export function originOf(req: Request): string {
  const u = new URL(req.url);
  const host = req.headers.get('x-forwarded-host') ?? u.host;
  const proto = req.headers.get('x-forwarded-proto') ?? u.protocol.replace(':', '');
  return `${proto}://${host}`;
}
