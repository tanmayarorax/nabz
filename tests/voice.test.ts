// Tests for src/voice.ts, src/stt.ts, api/tts.ts, api/stt.ts and scripts/render-voice.mjs.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Lang } from '../src/types';
import type { Manifest, LangClips } from '../src/voice';
// @ts-expect-error plain ESM script without type declarations
import * as render from '../scripts/render-voice.mjs';

const ROOT = join(import.meta.dirname, '..');

// ---------- browser fakes (installed before speech.ts / voice.ts load) ----------
const played: string[] = [];
const failUrls = new Set<string>();
let blockPlay = false;
class FakeAudio {
  static made = 0;
  preload = '';
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = '';
  paused = true;
  constructor() { FakeAudio.made++; }
  set src(v: string) { this._src = v; }
  get src(): string { return this._src; }
  play(): Promise<void> {
    if (blockPlay) return Promise.reject(new Error('NotAllowedError'));
    const src = this._src;
    if (!src.startsWith('data:')) played.push(src);
    this.paused = false;
    setTimeout(() => { if (this._src !== src || this.paused) return; if (failUrls.has(src)) this.onerror?.(); else this.onended?.(); }, 1);
    return Promise.resolve();
  }
  pause(): void { this.paused = true; }
}

const spoken: { text: string; lang: string; voice: string }[] = [];
let deviceVoices: { lang: string; name: string; localService: boolean }[] = [];
const fakeSynth = {
  speaking: false,
  getVoices: () => deviceVoices,
  addEventListener: () => {},
  removeEventListener: () => {},
  cancel: () => {},
  pause: () => {},
  resume: () => {},
  speak: (u: { text: string; lang: string; voice: { name: string }; onend: (() => void) | null }) => {
    if (u.text) spoken.push({ text: u.text, lang: u.lang, voice: u.voice?.name });
    setTimeout(() => u.onend?.(), 1);
  },
};
class FakeUtterance { text: string; lang = ''; voice: unknown = null; rate = 1; volume = 1; onend: (() => void) | null = null; onerror: (() => void) | null = null; constructor(t: string) { this.text = t; } }

const MANIFEST: Manifest = {
  v: 1,
  langs: {
    ta: {
      lines: { greet_f: { text: 'வணக்கம் பாட்டி!', h: 'g1' }, ask_bp: { text: 'BP சொல்லுங்க', h: 'b1' } },
      joins: { by: { text: 'by', h: 'j1' }, ok: { text: 'சரியா?', h: 'j2' }, sugar: { text: 'sugar', h: 'j3' } },
      nums: { from: 0, to: 300, h: 'n1' },
    },
    hi: { lines: {}, joins: { by: { text: 'by', h: 'j1' }, ok: { text: 'सही है?', h: 'j2' } }, nums: { from: 0, to: 300, h: 'n2' } },
  },
};
let manifestBody: unknown = MANIFEST;
let ttsMode: 'audio' | '204' | 'down' = '204';
const fetchCalls: { url: string; init?: RequestInit }[] = [];
async function fakeFetch(url: string, init?: RequestInit): Promise<Response> {
  fetchCalls.push({ url, init });
  if (url.startsWith('/voice/manifest.json')) {
    return manifestBody ? new Response(JSON.stringify(manifestBody), { status: 200 }) : new Response('nope', { status: 404 });
  }
  if (url === '/api/tts' && init?.method === 'GET') return new Response(JSON.stringify({ tts: ttsMode === 'audio' }), { status: 200 });
  if (url === '/api/tts') {
    if (ttsMode === 'audio') return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    if (ttsMode === 'down') throw new TypeError('network');
    return new Response(null, { status: 204 });
  }
  return new Response('missing', { status: 404 });
}

let voice: typeof import('../src/voice');
beforeAll(async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = { speechSynthesis: fakeSynth } as unknown;
  g.Audio = FakeAudio;
  g.SpeechSynthesisUtterance = FakeUtterance;
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile' });
  vi.stubGlobal('fetch', fakeFetch);
  URL.createObjectURL = () => 'blob:tts-1';
  URL.revokeObjectURL = () => {};
  voice = await import('../src/voice');
});
beforeEach(() => {
  voice._reset();
  played.length = 0; spoken.length = 0; fetchCalls.length = 0; failUrls.clear();
  blockPlay = false; manifestBody = MANIFEST; ttsMode = '204';
  deviceVoices = [];
});

// ---------- render script ----------
describe('render-voice number words', () => {
  it('speaks Tamil numbers as words', () => {
    expect(render.numberWords('ta', 180)).toBe('நூற்றி எண்பது');
    expect(render.numberWords('ta', 90)).toBe('தொண்ணூறு');
    expect(render.numberWords('ta', 21)).toBe('இருபத்தி ஒன்று');
    expect(render.numberWords('ta', 100)).toBe('நூறு');
    expect(render.numberWords('ta', 210)).toBe('இருநூற்றி பத்து');
    expect(render.numberWords('ta', 300)).toBe('முன்னூறு');
  });
  it('speaks Hindi numbers as words', () => {
    expect(render.numberWords('hi', 180)).toBe('एक सौ अस्सी');
    expect(render.numberWords('hi', 90)).toBe('नब्बे');
    expect(render.numberWords('hi', 99)).toBe('निन्यानवे');
    expect(render.numberWords('hi', 200)).toBe('दो सौ');
    expect(render.numberWords('hi', 210)).toBe('दो सौ दस');
  });
  it('covers 0..300 with distinct words in every first-class language', () => {
    for (const lang of ['ta', 'hi', 'en']) {
      const all = Array.from({ length: 301 }, (_, n) => render.numberWords(lang, n));
      expect(new Set(all).size).toBe(301);
      expect(all.every((w: string) => w && !w.includes('undefined'))).toBe(true);
    }
    expect(() => render.numberWords('ta', 301)).toThrow();
  });
  it('plans lines for every language and numbers+joiners for ta/hi/en', () => {
    const jobs = render.planJobs({ ta: { greet: 'வணக்கம்' }, bn: { greet: 'নমস্কার' } }, {});
    expect(jobs.filter((j: { kind: string }) => j.kind === 'num')).toHaveLength(301 * 3);
    expect(jobs.find((j: { path: string }) => j.path === 'bn/greet.mp3')).toBeTruthy();
    expect(jobs.find((j: { path: string }) => j.path === 'bn/num/1.mp3')).toBeFalsy();
  });
  it('manifest number range is contiguous from 0 (a gap would 404 mid-sentence)', () => {
    const r: Record<string, unknown> = {};
    for (const n of [0, 1, 2, 4]) r[`ta/num/${n}.mp3`] = { lang: 'ta', kind: 'num', id: String(n), text: String(n), h: 'x', provider: 'edge' };
    expect(render.buildManifest(r).langs.ta.nums.to).toBe(2);
  });
});

describe('rendered clips on disk', () => {
  const file = join(ROOT, 'public', 'voice', 'manifest.json');
  const m: Manifest | null = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  it.skipIf(!m)('every manifest entry exists, and no clip says stale text', async () => {
    // Same source the renderer uses: app VOICE_LINES plus the phone-call lines (call_<key>).
    const VOICE_LINES = (await render.loadVoiceLines()) as Record<string, Record<string, string>>;
    for (const [lang, L] of Object.entries((m as Manifest).langs) as [Lang, LangClips][]) {
      for (const [key, c] of Object.entries(L.lines)) {
        expect(existsSync(join(ROOT, 'public', 'voice', lang, `${key}.mp3`)), `${lang}/${key}`).toBe(true);
        expect(c.text, `stale clip ${lang}/${key}: re-run scripts/render-voice.mjs`).toBe(VOICE_LINES[lang]?.[key]?.trim());
      }
      for (const id of Object.keys(L.joins)) expect(existsSync(join(ROOT, 'public', 'voice', lang, 'join', `${id}.mp3`))).toBe(true);
      if (L.nums) for (const n of [L.nums.from, 180, L.nums.to]) expect(existsSync(join(ROOT, 'public', 'voice', lang, 'num', `${n}.mp3`))).toBe(true);
    }
    for (const lang of ['ta', 'hi', 'en'] as Lang[]) expect((m as Manifest).langs[lang]?.nums?.to).toBe(300);
  });
});

describe('demo read-backs play as rendered clips (no device-voice switch mid-video)', () => {
  const file = join(ROOT, 'public', 'voice', 'manifest.json');
  const m: Manifest | null = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  it.skipIf(!m)('every read-back each ?demo= script speaks assembles from the manifest', async () => {
    const [content, checkin, history] = await Promise.all([import('../src/content'), import('../src/checkin'), import('../src/history')]);
    const rbs: { lang: Lang; text: string }[] = render.demoReadbacks({ content, checkin, history });
    // The three lines heard as a device voice on the live ?demo=ta before this fix.
    const ta = rbs.filter((r) => r.lang === 'ta').map((r) => r.text);
    expect(ta).toContain('Amlong 5: போட்டாச்சு, சரியா?');
    expect(ta).toContain('Glycomet 500: போடல, சரியா?');
    expect(ta.some((t) => t.includes('தலை வலி இல்ல'))).toBe(true); // round 2: negation after the noun
    for (const id of ['ta', 'hi', 'en'] as const) expect(rbs.some((r) => r.lang === id)).toBe(true);
    for (const r of rbs) expect(voice.assemble(r.text, r.lang, (m as Manifest).langs[r.lang]), `${r.lang}: ${r.text}`).not.toBeNull();
  });
});

// ---------- voice.ts ----------
describe('assemble', () => {
  const L = MANIFEST.langs.ta as LangClips;
  it('builds a read-back from number and joiner clips', () => {
    expect(voice.assemble('180 by 90, சரியா?', 'ta', L)).toEqual([
      '/voice/ta/num/180.mp3?v=n1', '/voice/ta/join/by.mp3?v=j1', '/voice/ta/num/90.mp3?v=n1', '/voice/ta/join/ok.mp3?v=j2',
    ]);
    expect(voice.assemble('180/90', 'ta', L)).toHaveLength(3);
    expect(voice.assemble('Sugar 210, சரியா?', 'ta', L)).toEqual(['/voice/ta/join/sugar.mp3?v=j3', '/voice/ta/num/210.mp3?v=n1', '/voice/ta/join/ok.mp3?v=j2']);
  });
  it('matches whole voice lines inside dynamic text', () => {
    expect(voice.assemble('வணக்கம் பாட்டி! 120', 'ta', L)).toEqual(['/voice/ta/greet_f.mp3?v=g1', '/voice/ta/num/120.mp3?v=n1']);
  });
  it('refuses anything it cannot cover', () => {
    expect(voice.assemble('180 by 90, ok?', 'ta', L)).toBeNull();
    expect(voice.assemble('sugar 450', 'ta', L)).toBeNull();
    expect(voice.assemble('', 'ta', L)).toBeNull();
    expect(voice.assemble('180', 'ta', undefined)).toBeNull();
  });
});

describe('say(): priority clip -> assembled -> api -> device -> none', () => {
  it('plays the human clip for a key', async () => {
    expect(await voice.say({ key: 'greet_f' }, 'ta')).toBe('clip');
    expect(played).toEqual(['/voice/ta/greet_f.mp3?v=g1']);
    expect(fetchCalls.some((c) => c.url === '/api/tts')).toBe(false);
  });
  it('assembles a read-back from human clips without any API call', async () => {
    expect(await voice.say({ text: '180 by 90, சரியா?' }, 'ta')).toBe('clip');
    expect(played).toHaveLength(4);
    expect(fetchCalls.some((c) => c.url === '/api/tts')).toBe(false);
  });
  it('uses /api/tts for other dynamic text', async () => {
    ttsMode = 'audio';
    expect(await voice.say({ text: 'நீங்க சொன்னது புரிஞ்சுது' }, 'ta')).toBe('api');
    expect(played).toEqual(['blob:tts-1']);
    const call = fetchCalls.find((c) => c.url === '/api/tts');
    expect(JSON.parse(String(call?.init?.body))).toEqual({ text: 'நீங்க சொன்னது புரிஞ்சுது', lang: 'ta' });
  });
  it('falls back to an exact-language device voice when the API returns 204', async () => {
    deviceVoices = [{ lang: 'en-IN', name: 'Rishi', localService: true }, { lang: 'ta-IN', name: 'Google தமிழ்', localService: false }];
    expect(await voice.say({ text: 'நீங்க சொன்னது புரிஞ்சுது' }, 'ta')).toBe('device');
    expect(spoken[0].voice).toBe('Google தமிழ்');
  });
  it('never reads the family name and number with a remote (network) voice', async () => {
    const readBack = 'Karthik · 98400 12345, सही है?';
    deviceVoices = [{ lang: 'hi-IN', name: 'Lekha', localService: true }, { lang: 'hi-IN', name: 'Google हिन्दी', localService: false }];
    await voice.say({ text: readBack }, 'hi');
    expect(spoken.filter((s) => s.voice === 'Google हिन्दी')).toHaveLength(0);
    expect(spoken.map((s) => s.voice)).toContain('Lekha'); // the on-device voice still reads it aloud
    spoken.length = 0;
    deviceVoices = [{ lang: 'hi-IN', name: 'Google हिन्दी', localService: false }];
    expect(await voice.say({ text: readBack }, 'hi')).toBe('none');
    expect(spoken).toHaveLength(0);
    expect(await voice.say({ text: 'BP 120 by 80, सही है?' }, 'hi')).toBe('device'); // ordinary lines may still use it
  });
  it('never uses an English voice for Indic text: no exact voice means none', async () => {
    deviceVoices = [{ lang: 'en-IN', name: 'Rishi', localService: true }, { lang: 'en-US', name: 'Samantha', localService: true }];
    expect(await voice.say({ text: 'नमस्ते अम्मा जी' }, 'hi')).toBe('none');
    expect(await voice.say({ text: 'नमस्ते अम्मा जी' }, 'en')).toBe('none');
    expect(spoken).toHaveLength(0);
  });
  it('falls through when a clip fails to load, and backs off the API after a failure', async () => {
    failUrls.add('/voice/ta/greet_f.mp3?v=g1');
    deviceVoices = [{ lang: 'ta-IN', name: 'Tamil', localService: true }];
    expect(await voice.say({ key: 'greet_f' }, 'ta')).toBe('device');
    expect(spoken[0].text.startsWith('வணக்கம் பாட்டி!')).toBe(true); // content.ts text wins over the manifest copy
    const apiCalls = fetchCalls.filter((c) => c.url === '/api/tts').length;
    await voice.say({ text: 'வேற ஒண்ணு' }, 'ta');
    expect(fetchCalls.filter((c) => c.url === '/api/tts').length).toBe(apiCalls); // backed off, no second wait
  });
  it('never speaks the on-screen "·" separator', async () => {
    deviceVoices = [{ lang: 'ta-IN', name: 'Vani', localService: true }];
    expect(await voice.say({ text: 'தலை சுற்றல் · இல்லாதது: தலை வலி, சரியா?' }, 'ta')).toBe('device');
    expect(spoken[0].text).toBe('தலை சுற்றல், இல்லாதது: தலை வலி, சரியா?');
  });
  it('works without a manifest (dev server, offline)', async () => {
    manifestBody = null;
    deviceVoices = [{ lang: 'hi-IN', name: 'Lekha', localService: true }];
    expect(await voice.say({ text: '120 by 80' }, 'hi')).toBe('device');
  });
  it('returns none when autoplay is blocked and nothing else can speak', async () => {
    blockPlay = true;
    expect(await voice.say({ key: 'greet_f' }, 'ta')).toBe('none');
  });
});

describe('stop() and prime()', () => {
  it('stop() resolves a playing say() and halts an assembled sequence', async () => {
    const p = voice.say({ text: '180 by 90, சரியா?' }, 'ta');
    await new Promise((r) => setTimeout(r, 0));
    voice.stop();
    expect(await p).toBe('clip');
    expect(played.length).toBeLessThan(4);
  });
  it('a new say() cancels the previous one', async () => {
    const first = voice.say({ text: '180 by 90, சரியா?' }, 'ta');
    const second = voice.say({ key: 'greet_f' }, 'ta');
    await Promise.all([first, second]);
    expect(played[played.length - 1]).toBe('/voice/ta/greet_f.mp3?v=g1');
    expect(played).not.toContain('/voice/ta/join/ok.mp3?v=j2');
  });
  it('prime() is idempotent and plays only silence', () => {
    voice.prime(); voice.prime();
    expect(played).toHaveLength(0);
  });
});

describe('voiceAvailability / clipStats', () => {
  it('reports clip, api, device or none', async () => {
    expect(await voice.voiceAvailability('ta')).toBe('clip');
    expect(await voice.voiceAvailability('hi')).toBe('none'); // numbers only, no lines; api off; no device voice
    voice._reset(); ttsMode = 'audio';
    expect(await voice.voiceAvailability('bn')).toBe('api');
    voice._reset(); ttsMode = '204'; deviceVoices = [{ lang: 'bn-IN', name: 'Bangla', localService: true }];
    expect(await voice.voiceAvailability('bn')).toBe('device');
  });
  it('counts clips per language', async () => {
    expect(await voice.clipStats('ta')).toMatchObject({ lines: 2, numbers: 301, joiners: 3 });
    expect(await voice.clipStats('kn')).toMatchObject({ lines: 0, numbers: 0 });
  });
});

// ---------- api/tts.ts ----------
describe('api/tts', () => {
  let tts: typeof import('../api/tts');
  let upstream: ReturnType<typeof vi.fn>;
  const post = (body: unknown, headers: Record<string, string> = {}): Request =>
    new Request('http://x/api/tts', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  beforeAll(async () => { tts = await import('../api/tts'); });
  beforeEach(() => {
    tts._reset();
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    upstream = vi.fn(async () => new Response(JSON.stringify({ audio: Buffer.alloc(200, 7).toString('base64') }), { status: 200 }));
    vi.stubGlobal('fetch', upstream);
  });
  afterEach(() => { vi.stubGlobal('fetch', fakeFetch); delete process.env.AI_GATEWAY_API_KEY; });

  it('returns audio/mpeg with cache headers for valid text', async () => {
    const res = await tts.handle(post({ text: '180 by 90, சரியா?', lang: 'ta' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(res.headers.get('etag')).toMatch(/^"[0-9a-f]{32}"$/);
    expect(res.headers.get('cache-control')).toContain('max-age');
    const sent = JSON.parse(String((upstream.mock.calls[0] as [string, RequestInit])[1].body));
    expect(sent).toMatchObject({ text: '180 by 90, சரியா?', voice: tts.VOICES.ta.voice, outputFormat: 'mp3' });
    expect((upstream.mock.calls[0] as [string, RequestInit])[1].headers).toMatchObject({ 'ai-model-id': tts.VOICES.ta.model });
  });
  it('rejects bad input with 204', async () => {
    for (const b of [{ text: '', lang: 'ta' }, { text: 'x'.repeat(301), lang: 'ta' }, { text: 'hi', lang: 'fr' }, { lang: 'ta' }, 'not json']) {
      expect((await tts.handle(post(b))).status).toBe(204);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
  it('serves repeats from cache and answers If-None-Match with 304', async () => {
    const a = await tts.handle(post({ text: 'வணக்கம்', lang: 'ta' }));
    const b = await tts.handle(post({ text: 'வணக்கம்', lang: 'ta' }));
    expect(b.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    const c = await tts.handle(post({ text: 'வணக்கம்', lang: 'ta' }, { 'if-none-match': String(a.headers.get('etag')) }));
    expect(c.status).toBe(304);
  });
  it('returns 204 on gateway refusal, backs off, and GET reports tts:false', async () => {
    upstream.mockImplementation(async () => new Response(JSON.stringify({ error: { type: 'customer_verification_required' } }), { status: 403 }));
    const r = await tts.handle(post({ text: 'one', lang: 'en' }));
    expect(r.status).toBe(204);
    expect(r.headers.get('x-nabz-tts')).toBe('customer_verification_required');
    expect((await tts.handle(post({ text: 'two', lang: 'en' }))).status).toBe(204);
    expect(upstream).toHaveBeenCalledTimes(1); // no fallback model, no retry while down
    expect(await (await tts.handle(new Request('http://x/api/tts'))).json()).toEqual({ tts: false });
  });
  it('tries the fallback model once on a provider error', async () => {
    upstream.mockImplementationOnce(async () => new Response('{}', { status: 500 }));
    expect((await tts.handle(post({ text: 'hello', lang: 'en' }))).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });
  it('rate-limits per IP', async () => {
    let last = 200;
    for (let i = 0; i < 31; i++) last = (await tts.handle(post({ text: `n ${i}`, lang: 'en' }))).status;
    expect(last).toBe(204);
  });
  it('never logs the text', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    upstream.mockImplementation(async () => { throw new Error('boom'); });
    await tts.handle(post({ text: 'secret symptom words', lang: 'en' }));
    for (const s of spies) { expect(s).not.toHaveBeenCalled(); s.mockRestore(); }
  });
});

// ---------- api/stt.ts ----------
describe('api/stt', () => {
  let stt: typeof import('../api/stt');
  let upstream: ReturnType<typeof vi.fn>;
  const post = (bytes: number, type = 'audio/webm', lang = 'ta'): Request =>
    new Request(`http://x/api/stt?lang=${lang}`, { method: 'POST', headers: { 'content-type': type, 'x-forwarded-for': '9.9.9.9' }, body: new Uint8Array(bytes) });
  beforeAll(async () => { stt = await import('../api/stt'); });
  beforeEach(() => {
    stt._reset();
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    upstream = vi.fn(async () => new Response(JSON.stringify({ text: 'நூத்தி எண்பது by தொண்ணூறு (cough)' }), { status: 200 }));
    vi.stubGlobal('fetch', upstream);
  });
  afterEach(() => { vi.stubGlobal('fetch', fakeFetch); delete process.env.AI_GATEWAY_API_KEY; });

  it('transcribes with Scribe v2 and the language hint, dropping audio-event tags', async () => {
    const res = await stt.handle(post(5000, 'audio/webm;codecs=opus'));
    expect(await res.json()).toEqual({ text: 'நூத்தி எண்பது by தொண்ணூறு' });
    const [, init] = upstream.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toMatchObject({ 'ai-model-id': 'elevenlabs/scribe-v2' });
    expect(JSON.parse(String(init.body))).toMatchObject({ mediaType: 'audio/webm', providerOptions: { elevenlabs: { languageCode: 'ta' } } });
  });
  it('validates language, type and size (1.5 MB cap)', async () => {
    expect(await (await stt.handle(post(5000, 'audio/webm', 'fr'))).json()).toMatchObject({ text: null, reason: 'input' });
    expect(await (await stt.handle(post(5000, 'video/mp4'))).json()).toMatchObject({ text: null, reason: 'input' });
    expect(await (await stt.handle(post(1_500_001))).json()).toMatchObject({ text: null, reason: 'too_large' });
    expect(await (await stt.handle(post(10))).json()).toMatchObject({ text: null, reason: 'empty' });
    expect(upstream).not.toHaveBeenCalled();
  });
  it('returns text:null on gateway refusal and backs off', async () => {
    upstream.mockImplementation(async () => new Response('{}', { status: 403 }));
    expect(await (await stt.handle(post(5000))).json()).toMatchObject({ text: null });
    expect(await (await stt.handle(post(5000))).json()).toMatchObject({ text: null, reason: 'down' });
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

// ---------- src/stt.ts ----------
describe('stt routing and recording', () => {
  let s: typeof import('../src/stt');
  const w = (globalThis as unknown as { window: Record<string, unknown> });
  beforeAll(async () => { s = await import('../src/stt'); });
  beforeEach(() => { s._reset(); delete w.window.webkitSpeechRecognition; delete w.window.MediaRecorder; });
  const ua = (u: string): void => { vi.stubGlobal('navigator', { userAgent: u, mediaDevices: { getUserMedia: async () => fakeStream } }); };
  const fakeStream = { getTracks: () => [{ stop: () => {} }] };

  it('uses Web Speech on Chrome, records on iOS / Firefox / after a failure, none without MediaRecorder', () => {
    w.window.webkitSpeechRecognition = function Rec() {};
    ua('Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile');
    expect(s.sttRoute('ta')).toBe('webspeech');
    s.noteWebSpeechFailure('ta');
    expect(s.sttRoute('ta')).toBe('none');
    w.window.MediaRecorder = function MR() {};
    expect(s.sttRoute('ta')).toBe('cloud');
    expect(s.sttRoute('hi')).toBe('webspeech');
    ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1');
    expect(s.sttRoute('hi')).toBe('cloud');
    delete w.window.webkitSpeechRecognition;
    ua('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0');
    expect(s.sttRoute('en')).toBe('cloud');
  });

  it('records, uploads to /api/stt with the language, and returns the text', async () => {
    class MR {
      static isTypeSupported = (t: string) => t === 'audio/webm;codecs=opus';
      state = 'inactive'; mimeType: string;
      ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror: (() => void) | null = null;
      constructor(_s: unknown, o: { mimeType?: string }) { this.mimeType = o.mimeType ?? ''; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob([new Uint8Array(4000)], { type: this.mimeType }) }); this.onstop?.(); }
    }
    w.window.MediaRecorder = MR;
    ua('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0');
    const up = vi.fn(async (_url: string, init: RequestInit) => init.method === 'GET'
      ? new Response(JSON.stringify({ stt: true }), { status: 200 })
      : new Response(JSON.stringify({ text: 'ek sau assi by nabbe' }), { status: 200 }));
    vi.stubGlobal('fetch', up);
    const ctrl = new AbortController();
    const states: string[] = [];
    const p = s.recordAndTranscribe('hi', { signal: ctrl.signal, onState: (x) => states.push(x) });
    await new Promise((r) => setTimeout(r, 5));
    ctrl.abort();
    expect(await p).toBe('ek sau assi by nabbe');
    const postCall = up.mock.calls.find((c) => c[1].method === 'POST') as [string, RequestInit];
    expect(postCall[0]).toBe('/api/stt?lang=hi');
    expect((postCall[1].headers as Record<string, string>)['content-type']).toBe('audio/webm');
    expect(states).toEqual(['recording', 'uploading']);
    vi.stubGlobal('fetch', fakeFetch);
  });

  it('does not open the mic when the server cannot transcribe', async () => {
    const gum = vi.fn(async () => fakeStream);
    w.window.MediaRecorder = function MR() {};
    vi.stubGlobal('navigator', { userAgent: 'Firefox/140.0', mediaDevices: { getUserMedia: gum } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ stt: false }), { status: 200 })));
    expect(await s.recordAndTranscribe('ta')).toBeNull();
    expect(gum).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', fakeFetch);
  });

  it('a refused upload (403) marks cloud STT unavailable, so the next turn opens Type instead of "didn\'t hear you"', async () => {
    class MR {
      static isTypeSupported = () => true;
      state = 'inactive'; mimeType = 'audio/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror: (() => void) | null = null;
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob([new Uint8Array(4000)], { type: this.mimeType }) }); this.onstop?.(); }
    }
    w.window.MediaRecorder = MR;
    ua('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0');
    const take = async (): Promise<string | null> => {
      const ctrl = new AbortController();
      const p = s.recordAndTranscribe('hi', { signal: ctrl.signal });
      await new Promise((r) => setTimeout(r, 5));
      ctrl.abort();
      return p;
    };
    const reply = (post: unknown) => vi.fn(async (_u: string, init: RequestInit) => new Response(JSON.stringify(init.method === 'GET' ? { stt: true } : post), { status: 200 }));
    vi.stubGlobal('fetch', reply({ text: null, reason: 'empty' }));
    expect(await take()).toBeNull();
    expect(await s.cloudSttAvailable()).toBe(true); // silence is the patient's, not the server's
    vi.stubGlobal('fetch', reply({ text: null, reason: '403' }));
    expect(await take()).toBeNull();
    expect(await s.cloudSttAvailable()).toBe(false);
    s._reset();
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      if (init.method === 'GET') return new Response(JSON.stringify({ stt: true }), { status: 200 });
      throw new TypeError('Failed to fetch');
    }));
    expect(await take()).toBeNull();
    expect(await s.cloudSttAvailable()).toBe(false);
    vi.stubGlobal('fetch', fakeFetch);
  });

  it('returns null when the microphone is denied', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ stt: true }), { status: 200 })));
    w.window.MediaRecorder = function MR() {};
    vi.stubGlobal('navigator', { userAgent: 'Firefox/140.0', mediaDevices: { getUserMedia: async () => { throw new Error('NotAllowedError'); } } });
    expect(await s.recordAndTranscribe('ta')).toBeNull();
    vi.stubGlobal('fetch', fakeFetch);
  });
});
