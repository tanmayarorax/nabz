// Phone-call webhooks end to end: mock Twilio requests through api/call/start → api/call/step, parsed back with parseTwiml.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle as start } from '../api/call/start';
import { handle as step } from '../api/call/step';
import { _reset as resetOutbound, handle as outbound } from '../api/call/outbound';
import { _resetClipCache, decodeState, demoSession, digitsToBP, encodeState, indianMobile, twilioSignature, type CallState } from '../api/call/_core';
import { CALL_LANGS, CALL_LINES, LINE_KEYS } from '../api/call/_lines';
import { parseTwiml, type Prompt, type Verb } from '../src/twiml';

const ORIGIN = 'https://nabz.test';
const L = CALL_LINES;

// The voice manifest the server reads (null = not deployed yet → every line falls back to <Say>).
let manifest: { v: 1; langs: Record<string, { lines: Record<string, { h: string }>; joins: Record<string, { h: string }>; nums: { from: number; to: number; h: string } | null }> } | null = null;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  process.env.CALL_STATE_SECRET = 'test-secret-0123456789';
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'DEMO_CALL_KEY']) delete process.env[k];
  manifest = null;
  _resetClipCache();
  resetOutbound();
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (new URL(url).pathname === '/voice/manifest.json') return manifest ? Response.json(manifest) : new Response('<html>', { status: 404 });
    void init;
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const form = (p: Record<string, string>) => new URLSearchParams(p).toString();
const req = (url: string, params: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  new Request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: form(params) });

async function twimlOf(res: Response): Promise<Verb[]> {
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toMatch(/text\/xml/);
  return parseTwiml(await res.text());
}
const gatherOf = (v: Verb[]) => v.find((x): x is Extract<Verb, { gather: unknown }> => 'gather' in x);
/** Every prompt spoken in a document, as text (Say) or clip path (Play), in order. */
const spoken = (v: Verb[]): string[] =>
  v.flatMap((x) => ('gather' in x ? x.prompts : [x as Prompt])).flatMap((p) => ('say' in p ? [p.say] : 'play' in p ? [new URL(p.play).pathname] : []));

/** A call driven turn by turn: answer() posts to the last Gather's action like Twilio does. */
async function call(url: string) {
  let verbs = await twimlOf(await start(req(url)));
  const log: string[][] = [spoken(verbs)];
  return {
    get verbs() { return verbs; },
    log,
    async answer(p: { speech?: string; digits?: string; confidence?: number } = {}) {
      const g = gatherOf(verbs);
      expect(g, `no <Gather> to answer in ${JSON.stringify(verbs)}`).toBeTruthy();
      expect(g!.gather.action.length).toBeLessThan(4000); // Twilio URL limit
      const params: Record<string, string> = {};
      if (p.speech !== undefined) params.SpeechResult = p.speech;
      if (p.confidence !== undefined) params.Confidence = String(p.confidence);
      if (p.digits !== undefined) params.Digits = p.digits;
      verbs = await twimlOf(await step(req(g!.gather.action, params)));
      log.push(spoken(verbs));
      return spoken(verbs);
    },
  };
}

describe('Tamil call, end to end (Meenakshi Paati: Amlong + Glycomet)', () => {
  it('greets, asks BP, reads back, asks sugar, each tablet, symptoms, then speaks CHECK TODAY and hangs up', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=ta`);
    expect(c.log[0]).toEqual([L.ta.hello, L.ta.ask_bp]);
    const g = gatherOf(c.verbs)!.gather;
    expect(g).toMatchObject({ input: 'speech dtmf', language: 'ta-IN', actionOnEmptyResult: true, finishOnKey: '#' });

    expect(await c.answer({ speech: 'BP நூத்தி எம்பது by தொண்ணூறு', confidence: 0.86 })).toEqual(['BP 180 by 90.', L.ta.q_right]);
    expect(await c.answer({ speech: 'ஆமா' })).toEqual([L.ta.ask_sugar]);
    expect(await c.answer({ speech: 'sugar 210, saapdradhukku munnaadi' })).toEqual(['சுகர் 210, சாப்பிடறதுக்கு முன்னாடி.', L.ta.q_right]);
    expect(await c.answer({ speech: 'ஆமா' })).toEqual([L.ta.ask_med_bp, L.ta.keys_yesno]);
    expect(gatherOf(c.verbs)!.gather).toMatchObject({ input: 'speech dtmf', numDigits: 1 });
    expect(await c.answer({ speech: 'ஆமா போட்டாச்சு' })).toEqual([L.ta.rb_med_bp_yes, L.ta.q_right]);
    expect(await c.answer({ digits: '1' })).toEqual([L.ta.ask_med_sugar, L.ta.keys_yesno]);
    expect(await c.answer({ digits: '2' })).toEqual([L.ta.rb_med_sugar_no, L.ta.q_right]);
    expect(await c.answer({ digits: '1' })).toEqual([L.ta.ask_symptoms]);
    expect(gatherOf(c.verbs)!.gather.input).toBe('speech');
    const rb = await c.answer({ speech: 'konjam thalai suthudhu' });
    expect(rb[0]).toMatch(/^நீங்க சொன்னது: .+\.$/);
    expect(rb[0]).not.toMatch(/thalai|suthudhu/); // the patient's own words are never echoed into TwiML
    const end = await c.answer({ speech: 'ஆமா' });
    expect(end).toEqual([L.ta.check_today, L.ta.bye]);
    expect(c.verbs[c.verbs.length - 1]).toEqual({ hangup: true });
  });
});

describe('Hindi call, end to end (Ramesh ji: Telma + Glycomet)', () => {
  it('runs the whole check-in by voice and ends LOGGED', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=hi`);
    expect(c.log[0]).toEqual([L.hi.hello, L.hi.ask_bp]);
    expect(gatherOf(c.verbs)!.gather.language).toBe('hi-IN');
    expect(await c.answer({ speech: 'upar 150 neeche 90' })).toEqual(['BP 150 बाई 90.', L.hi.q_right]);
    expect(await c.answer({ speech: 'हाँ' })).toEqual([L.hi.ask_sugar]);
    expect(await c.answer({ speech: 'khaali pet do sau das' })).toEqual(['शुगर 210, खाली पेट.', L.hi.q_right]);
    expect(await c.answer({ speech: 'haan' })).toEqual([L.hi.ask_med_bp, L.hi.keys_yesno]);
    expect(await c.answer({ speech: 'haan le li' })).toEqual([L.hi.rb_med_bp_yes, L.hi.q_right]);
    expect(await c.answer({ speech: 'हाँ' })).toEqual([L.hi.ask_med_sugar, L.hi.keys_yesno]);
    expect(await c.answer({ speech: 'haan' })).toEqual([L.hi.rb_med_sugar_yes, L.hi.q_right]);
    expect(await c.answer({ speech: 'हाँ' })).toEqual([L.hi.ask_symptoms]);
    expect(await c.answer({ speech: 'कुछ नहीं' })).toEqual([L.hi.rb_no_symptoms, L.hi.q_right]);
    expect(await c.answer({ speech: 'हाँ' })).toEqual([L.hi.logged]);
    expect(c.verbs[c.verbs.length - 1]).toEqual({ hangup: true });
  });

  it('a stroke sign said at the BP question goes straight to EMERGENCY, without waiting for a read-back', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=hi`);
    const out = await c.answer({ speech: 'BP 170 by 100, haath pair ek taraf kamzor, zubaan ladkhada rahi' });
    expect(out[0]).toBe(L.hi.emergency);
    expect(c.verbs.some((v) => 'dial' in v)).toBe(false); // no family number on file: no connect offer
    expect(c.verbs[c.verbs.length - 1]).toEqual({ hangup: true });
  });
});

describe('EMERGENCY offers to connect the family, and dials only when the patient presses 1', () => {
  const withFamily = () => {
    const st: CallState = { v: 1, ph: 'flow', tries: 0, lang: 'ta', t: Date.now(), s: demoSession('ta', '98765 43210') };
    return `${ORIGIN}/api/call/start?s=${encodeState(st)}`;
  };
  const stroke = 'BP 190 by 120, ஒரு பக்கம் கை கால் வரல, வாய் கோணிடுச்சு';

  it('speaks the 108 instruction, then offers 1 = family; pressing 1 dials the family number', async () => {
    const c = await call(withFamily());
    const out = await c.answer({ speech: stroke });
    expect(out).toEqual([L.ta.emergency, L.ta.emergency_family]);
    expect(gatherOf(c.verbs)!.gather).toMatchObject({ input: 'dtmf', numDigits: 1 });
    expect(c.verbs.some((v) => 'dial' in v)).toBe(false); // offered, not dialled
    const after = await c.answer({ digits: '1' });
    expect(after[0]).toBe(L.ta.connecting);
    expect(c.verbs).toContainEqual({ dial: '+919876543210', timeout: 30 });
  });

  it('the simulator can pass ?family= (validated) for the demo', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=ta&family=9876543210`);
    expect(await c.answer({ speech: stroke })).toEqual([L.ta.emergency, L.ta.emergency_family]);
    const bad = await call(`${ORIGIN}/api/call/start?lang=ta&family=%2B19005550000`);
    expect((await bad.answer({ speech: stroke }))).not.toContain(L.ta.emergency_family);
  });

  it('pressing nothing (or another key) never dials', async () => {
    for (const p of [{}, { digits: '2' }, { speech: 'ஆமா' }]) {
      const c = await call(withFamily());
      await c.answer({ speech: stroke });
      await c.answer(p);
      expect(c.verbs.some((v) => 'dial' in v)).toBe(false);
      expect(spoken(c.verbs)).toContain(L.ta.emergency);
      expect(c.verbs[c.verbs.length - 1]).toEqual({ hangup: true });
    }
  });

  it('a severe low sugar speaks the first-aid line before 108', async () => {
    const c = await call(withFamily());
    await c.answer({ speech: '150 by 90' });
    await c.answer({ speech: 'ஆமா' });
    const out = await c.answer({ speech: 'sugar 48' });
    expect(out.slice(0, 3)).toEqual([L.ta.hypo_aid, L.ta.emergency, L.ta.emergency_family]);
  });
});

describe('CHECK TODAY for a low sugar gives first aid first', () => {
  it('no "eat sugar" line when the patient is unconscious (nothing by mouth): straight to 108', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=en`);
    await c.answer({ speech: '140 by 85' });
    await c.answer({ speech: 'yes' });
    await c.answer({ speech: 'sugar 60' });
    await c.answer({ speech: 'yes' });
    const end = await c.answer({ speech: 'he is unconscious, not responding' });
    expect(end[0]).toBe(L.en.emergency);
    expect(c.log.flat()).not.toContain(L.en.hypo_aid);
  });
  it('sugar 60 → hypo first aid, then call your doctor', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=en`);
    await c.answer({ speech: '140 by 85' });
    await c.answer({ speech: 'yes' });
    await c.answer({ speech: 'sugar 60' });
    await c.answer({ speech: 'yes' });
    expect(await c.answer({ speech: 'nothing' })).toEqual([L.en.rb_no_symptoms, L.en.q_right]); // low sugar: symptoms asked before medicines
    await c.answer({ speech: 'yes' });
    await c.answer({ speech: 'yes' }); await c.answer({ speech: 'yes' }); await c.answer({ speech: 'yes' });
    const end = await c.answer({ speech: 'yes' });
    expect(end).toEqual([L.en.hypo_aid, L.en.check_today, L.en.bye]);
  });
});

describe('noisy lines: keypad, silence, rejection, low confidence', () => {
  it('reads keypad BP with a star, and without one', async () => {
    for (const d of ['180*90', '18090']) {
      const c = await call(`${ORIGIN}/api/call/start?lang=en`);
      expect(await c.answer({ digits: d })).toEqual(['BP 180 by 90.', L.en.q_right]);
    }
    expect(digitsToBP('120*80')).toBe('120 by 80');
    expect(digitsToBP('9060')).toBe('90 by 60');
    expect(digitsToBP('180110')).toBe('180 by 110');
    expect(digitsToBP('1')).toBeNull();
    expect(digitsToBP('12*')).toBeNull();
  });

  it('keypad sugar is a random reading', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=en`);
    await c.answer({ digits: '140*85' });
    await c.answer({ digits: '1' });
    expect(await c.answer({ digits: '210' })).toEqual(['Sugar 210.', L.en.q_right]);
  });

  it('silence twice re-asks with the keypad hint, the third time moves on', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=ta`);
    expect(await c.answer({})).toEqual([L.ta.didnt_catch, L.ta.ask_bp, L.ta.keys_bp]);
    expect(await c.answer({ speech: '' })).toEqual([L.ta.didnt_catch, L.ta.ask_bp, L.ta.keys_bp]);
    expect(await c.answer({})).toEqual([L.ta.move_on, L.ta.ask_sugar]);
  });

  it('"don\'t know" skips the step at once', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=hi`);
    expect(await c.answer({ speech: 'pata nahi' })).toEqual([L.hi.move_on, L.hi.ask_sugar]);
  });

  it('"no" to a read-back asks again, and the rejected value is gone', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=ta`);
    await c.answer({ speech: '180 by 90' });
    expect(await c.answer({ speech: 'இல்ல' })).toEqual([L.ta.didnt_catch, L.ta.ask_bp, L.ta.keys_bp]);
    expect(await c.answer({ speech: '170 by 90' })).toEqual(['BP 170 by 90.', L.ta.q_right]);
    const st = decodeState(new URL(gatherOf(c.verbs)!.gather.action).searchParams.get('s'))!;
    expect(st.s!.checkin.bp).toEqual({ sys: 170, dia: 90 });
    await c.answer({ digits: '2' });
    const st2 = decodeState(new URL(gatherOf(c.verbs)!.gather.action).searchParams.get('s'))!;
    expect(st2.s!.checkin.bp).toBeUndefined();
  });

  it('a low-confidence spoken "yes" does not confirm a reading; the read-back repeats', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=en`);
    await c.answer({ speech: '180 by 90' });
    expect(await c.answer({ speech: 'yes', confidence: 0.12 })).toEqual(['BP 180 by 90.', L.en.q_right]);
    expect(await c.answer({ speech: 'yes', confidence: 0.9 })).toEqual([L.en.ask_sugar]);
  });

  it('a malicious transcript stays out of the TwiML', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=en`);
    const res = await step(req(gatherOf(c.verbs)!.gather.action, { SpeechResult: '</Say><Dial>+19005550000</Dial><Say> 180 by 90' }));
    const text = await res.text();
    expect(text).not.toMatch(/<Dial>|9005550000/);
    expect(spoken(parseTwiml(text))).toEqual(['BP 180 by 90.', L.en.q_right]);
  });
});

describe('inbound calls with no profile: language menu', () => {
  it('offers Tamil/Hindi/English on the keypad, each in its own language, then greets in the chosen one', async () => {
    const c = await call(`${ORIGIN}/api/call/start`);
    expect(c.log[0]).toEqual([L.ta.lang_pick, L.hi.lang_pick, L.en.lang_pick]);
    expect(gatherOf(c.verbs)!.gather).toMatchObject({ input: 'dtmf', numDigits: 1 });
    expect(await c.answer({ digits: '2' })).toEqual([L.hi.hello, L.hi.ask_bp]);
  });
  it('repeats the menu on no input, and hangs up after three silences', async () => {
    const c = await call(`${ORIGIN}/api/call/start`);
    await c.answer({});
    expect(c.log[1]).toEqual(c.log[0]);
    await c.answer({});
    expect(await c.answer({})).toEqual([]);
    expect(c.verbs).toEqual([{ hangup: true }]);
  });
});

describe('human clips: <Play> when the voice manifest lists the clip, <Say> otherwise', () => {
  it('plays call_*.mp3 (hash-versioned) and assembles "BP 180 by 90" from number and joiner clips', async () => {
    manifest = { v: 1, langs: { ta: { lines: { call_hello: { h: 'h1' }, call_ask_bp: { h: 'h2' }, call_q_right: { h: 'h3' } }, joins: { bp: { h: 'j' }, by: { h: 'j' }, sugar: { h: 'j' } }, nums: { from: 0, to: 300, h: 'n' } } } };
    const c = await call(`${ORIGIN}/api/call/start?lang=ta`);
    expect(c.log[0]).toEqual(['/voice/ta/call_hello.mp3', '/voice/ta/call_ask_bp.mp3']);
    expect(gatherOf(c.verbs)!.prompts[0]).toEqual({ play: `${ORIGIN}/voice/ta/call_hello.mp3?v=h1` });
    expect(await c.answer({ speech: '180 by 90' })).toEqual(['/voice/ta/join/bp.mp3', '/voice/ta/num/180.mp3', '/voice/ta/join/by.mp3', '/voice/ta/num/90.mp3', '/voice/ta/call_q_right.mp3']);
    await c.answer({ digits: '1' });
    expect(await c.answer({ digits: '210' })).toEqual(['/voice/ta/join/sugar.mp3', '/voice/ta/num/210.mp3', '/voice/ta/call_q_right.mp3']);
  });
  it('a number outside the rendered range falls back to one <Say>, and a missing manifest to <Say> everywhere', async () => {
    manifest = { v: 1, langs: { en: { lines: {}, joins: { bp: { h: 'j' }, by: { h: 'j' } }, nums: { from: 0, to: 150, h: 'n' } } } };
    const c = await call(`${ORIGIN}/api/call/start?lang=en`);
    expect(await c.answer({ digits: '180*90' })).toEqual(['BP 180 by 90.', L.en.q_right]);
    manifest = null;
    _resetClipCache();
    const d = await call(`${ORIGIN}/api/call/start?lang=en`);
    expect(d.log[0]).toEqual([L.en.hello, L.en.ask_bp]);
  });
  it('a <Say> fallback carries the language and a natural Indian voice', async () => {
    const c = await call(`${ORIGIN}/api/call/start?lang=ta`);
    expect(gatherOf(c.verbs)!.prompts[0]).toMatchObject({ say: L.ta.hello, lang: 'ta-IN', voice: expect.stringMatching(/^Google\.ta-IN-/) });
  });
});

describe('call state: sealed, small, tamper-proof', () => {
  const mk = (): CallState => ({ v: 1, ph: 'flow', tries: 0, lang: 'ta', t: Date.now(), s: demoSession('ta', '9876543210') });

  it('round-trips the session (minus the name) and keeps only 3 days of history', () => {
    const st = mk();
    const back = decodeState(encodeState(st))!;
    expect(back.s!.profile.familyPhone).toBe('+919876543210');
    expect(back.s!.profile.name).toBeUndefined();
    expect(back.s!.profile.meds).toEqual(st.s!.profile.meds);
    expect(back.s!.history.length).toBeLessThanOrEqual(3);
    expect(back.s!.checkin.date).toBe(st.s!.checkin.date);
  });

  it('is encrypted: neither the family number nor the readings appear in the token', () => {
    const tok = encodeState(mk());
    for (const needle of ['9876543210', 'Amlong', 'amlodipine']) {
      expect(tok).not.toContain(needle);
      expect(Buffer.from(tok, 'base64url').toString('latin1')).not.toContain(needle);
    }
    expect(tok.length).toBeLessThan(3000);
  });

  it('refuses a token that was flipped, truncated, re-keyed or expired', () => {
    const tok = encodeState(mk());
    const flip = tok.slice(0, 40) + (tok[40] === 'A' ? 'B' : 'A') + tok.slice(41);
    expect(decodeState(flip)).toBeNull();
    expect(decodeState(tok.slice(0, -4))).toBeNull();
    expect(decodeState('not a token!')).toBeNull();
    expect(decodeState(null)).toBeNull();
    process.env.CALL_STATE_SECRET = 'another-secret';
    expect(decodeState(tok)).toBeNull();
    process.env.CALL_STATE_SECRET = 'test-secret-0123456789';
    expect(decodeState(tok)).not.toBeNull();
    expect(decodeState(tok, Date.now() + 3 * 3600_000)).toBeNull();
  });

  it('a tampered state on /step ends the call politely (no error, no question)', async () => {
    const res = await step(req(`${ORIGIN}/api/call/step?s=AAAA${encodeState(mk()).slice(4)}`, { SpeechResult: 'ஆமா' }));
    expect(await twimlOf(res)).toEqual([{ hangup: true }]);
  });

  it('a forged state cannot carry a Dial target: the family number is re-validated as an Indian mobile', () => {
    expect(indianMobile('+1 900 555 0000')).toBeNull();
    expect(indianMobile('sip:x@y')).toBeNull();
    expect(indianMobile('09876543210')).toBe('+919876543210');
    expect(indianMobile('919876543210')).toBe('+919876543210');
    expect(indianMobile('5876543210')).toBeNull();
  });
});

describe('X-Twilio-Signature', () => {
  const sign = (url: string, p: Record<string, string>) => twilioSignature('tok', url, new URLSearchParams(p));

  it('serves a correctly signed request, refuses a wrong signature, and treats unsigned as the simulator', async () => {
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    const url = `${ORIGIN}/api/call/start?lang=en`;
    const p = { CallSid: 'CA1', From: '+919876543210', To: '+15005550006' };
    expect((await start(req(url, p, { 'x-twilio-signature': sign(url, p) }))).status).toBe(200);
    expect((await start(req(url, p, { 'x-twilio-signature': sign(url, { ...p, From: '+910000000000' }) }))).status).toBe(403);
    expect((await start(req(url, p))).status).toBe(200);
  });

  it('accepts the signature Twilio computes without an explicit port', async () => {
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    const p = { Digits: '1' };
    const c = await call(`${ORIGIN}/api/call/start?lang=en`);
    const action = gatherOf(c.verbs)!.gather.action.replace('https://nabz.test', 'https://nabz.test:443');
    const res = await step(req(action, p, { 'x-twilio-signature': sign(action.replace(':443', ''), p) }));
    expect(res.status).toBe(200);
  });

  it('a signed request with no auth token configured is refused', async () => {
    expect((await start(req(`${ORIGIN}/api/call/start`, {}, { 'x-twilio-signature': 'abc=' }))).status).toBe(403);
  });

  it('signs the URL plus sorted params (Twilio algorithm)', () => {
    const { createHmac } = require('node:crypto') as typeof import('node:crypto');
    const want = createHmac('sha1', 'tok').update('https://x.test/a?b=1' + 'A1' + 'B2' + 'C3').digest('base64');
    expect(twilioSignature('tok', 'https://x.test/a?b=1', new URLSearchParams({ C: '3', A: '1', B: '2' }))).toBe(want);
  });
});

describe('POST /api/call/outbound', () => {
  const post = (body: unknown, key = 'demo-key', ip = '1.2.3.4') => new Request(`${ORIGIN}/api/call/outbound`, {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'x-forwarded-for': ip, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const configure = () => Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+15005550006', DEMO_CALL_KEY: 'demo-key' });

  it('503 {configured:false} while any Twilio env var or the demo key is missing', async () => {
    const res = await outbound(post({ to: '9876543210', lang: 'ta' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ configured: false });
  });

  it('401 with a wrong key, 400 for a non-Indian number or unsupported language', async () => {
    configure();
    expect((await outbound(post({ to: '9876543210', lang: 'ta' }, 'wrong'))).status).toBe(401);
    expect((await outbound(post({ to: '+19005550000', lang: 'ta' }))).status).toBe(400);
    expect((await outbound(post({ to: '9876543210', lang: 'bn' }))).status).toBe(400);
    expect((await outbound(post({ to: '9876543210', lang: 'ta', family: '+1900' }))).status).toBe(400);
  });

  it('places the call with Basic auth; its Url carries the sealed demo state with the family number', async () => {
    configure();
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ sid: 'CAabc' }), { status: 201 }));
    const res = await outbound(post({ to: '98765 43210', lang: 'hi', family: '9123456780' }));
    expect(await res.json()).toEqual({ ok: true, sid: 'CAabc' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Calls.json');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('AC123:tok').toString('base64')}`);
    const f = new URLSearchParams(String(init.body));
    expect(f.get('To')).toBe('+919876543210');
    expect(f.get('From')).toBe('+15005550006');
    const callUrl = new URL(f.get('Url')!);
    expect(callUrl.origin + callUrl.pathname).toBe(`${ORIGIN}/api/call/start`);
    const st = decodeState(callUrl.searchParams.get('s'))!;
    expect(st.lang).toBe('hi');
    expect(st.s!.profile.familyPhone).toBe('+919123456780');
  });

  it('reports a Twilio error without leaking the auth token', async () => {
    configure();
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ code: 21219, message: 'The number is unverified.' }), { status: 400 }));
    const res = await outbound(post({ to: '9876543210', lang: 'ta' }));
    expect(res.status).toBe(502);
    const body = await res.text();
    expect(body).toContain('21219');
    expect(body).not.toContain('tok');
  });

  it('rate-limits per IP', async () => {
    configure();
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ sid: 'CA' }), { status: 201 }));
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await outbound(post({ to: '9876543210', lang: 'ta' }))).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });
});

describe('call lines (SPEC §5)', () => {
  it('every line exists in every call language', () => {
    for (const l of CALL_LANGS) for (const k of LINE_KEYS) expect(L[l][k], `${l}.${k}`).toBeTruthy();
  });
  it('never says safe / normal / fine (any language), never advises a dose', () => {
    const banned = [/\bsafe\b/i, /\bnormal\b/i, /\bfine\b/i, /சரியாக உள்ளது/, /सुरक्षित/, /ठीक है/, /नॉर्मल/, /நார்மல்/, /\bdose\b/i, /\bmg\b/i];
    for (const l of CALL_LANGS) for (const k of LINE_KEYS) for (const b of banned) expect(L[l][k], `${l}.${k} ~ ${b}`).not.toMatch(b);
  });
  it('"No" to "all tablets?" reads back as "not all", never "none at all"', () => {
    const all = { ta: 'எல்லா', hi: 'सारी', en: 'all' } as const;
    for (const l of CALL_LANGS) {
      expect(L[l].ask_meds_all, `${l}.ask_meds_all`).toContain(all[l]);
      expect(L[l].rb_meds_all_no, `${l}.rb_meds_all_no`).toContain(all[l]);
    }
    expect(L.ta.rb_meds_all_no).not.toMatch(/எதுவும்/);
    expect(L.hi.rb_meds_all_no).not.toMatch(/कोई/);
  });
  it('the only medicine instruction is "ask your doctor before changing medicines"', () => {
    expect(L.en.check_today).toContain('Ask your doctor before changing medicines.');
  });
});
