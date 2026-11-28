import { describe, it, expect, vi, beforeAll } from 'vitest';
type R = { length: number; isFinal: boolean; [i: number]: { transcript: string } };
const res = (isFinal: boolean, ...ts: string[]): R => Object.assign(ts.map((t) => ({ transcript: t })), { isFinal }) as unknown as R;
class Fake {
  static all: Fake[] = [];
  lang = ''; continuous = false; interimResults = false; maxAlternatives = 1;
  onresult: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; onend: (() => void) | null = null;
  started = 0; stopped = 0;
  constructor() { Fake.all.push(this); }
  start() { this.started++; } stop() { this.stopped++; }
  emit(...r: R[]) { this.onresult?.({ results: r }); }
}
let m: typeof import('../src/speech');
beforeAll(async () => {
  (globalThis as unknown as { window: unknown }).window = { webkitSpeechRecognition: Fake };
  vi.stubGlobal('navigator', { userAgent: 'Mozilla Instagram 300' });
  m = await import('../src/speech');
});
describe('speech', () => {
  it('chunks <=160 on boundaries', () => {
    const s = 'यह एक धोखा है। पैसे मत भेजिए, OTP किसी को मत बताइए। '.repeat(8);
    const c = m.chunkText(s);
    expect(c.every((x) => x.length <= 160)).toBe(true);
    expect(c.join(' ').replace(/\s+/g, '')).toBe(s.replace(/\s+/g, ''));
    expect(c[0].endsWith('।') || c[0].endsWith(',')).toBe(true);
    const long = 'a'.repeat(400);
    expect(m.chunkText(long).map((x) => x.length)).toEqual([160, 160, 80]);
    expect(m.chunkText('')).toEqual([]);
  });
  it('alts concatenate per index', () => {
    expect(m.altsOf([res(true, 'aap ka', 'apka'), res(false, ' parcel')])).toEqual(['aap ka parcel', 'apka parcel']);
    expect(m.joinAlts(['a'], ['b', 'c'])).toEqual(['a b', 'a c']);
  });
  it('voice never crosses language', () => {
    const v = (lang: string, name: string) => ({ lang, name, localService: false }) as SpeechSynthesisVoice;
    const vs = [v('en-IN', 'Google English'), v('hi_IN', 'Lekha'), v('hi-IN', 'Google हिन्दी')];
    expect(m.pickVoice(vs, 'hi')?.name).toBe('Google हिन्दी');
    expect(m.pickVoice(vs, 'ta')).toBeNull();
    expect(m.pickVoice([v('en-US', 'Google US English'), v('en-IN', 'Rishi')], 'en')?.name).toBe('Rishi');
  });
  it('private text (a phone-length number) picks only an on-device voice, or none', () => {
    const v = (lang: string, name: string, localService: boolean) => ({ lang, name, localService }) as SpeechSynthesisVoice;
    const remote = v('hi-IN', 'Google हिन्दी', false);
    expect(m.pickVoice([v('hi-IN', 'Lekha', true), remote], 'hi', true)?.name).toBe('Lekha');
    expect(m.pickVoice([remote], 'hi', true)).toBeNull();
    expect(m.PRIVATE_DIGITS.test('Karthik · 98400 12345')).toBe(true);
    expect(m.PRIVATE_DIGITS.test('BP 120 by 80')).toBe(false);
  });
  it('detects in-app browser and stt', () => {
    expect(m.inAppBrowser()).toBe(true);
    expect(m.sttSupported()).toBe(true);
  });
  it('one-shot: final + 1.5s silence stops, onEnd once', () => {
    vi.useFakeTimers(); Fake.all = [];
    const ev: string[] = [];
    m.listen({ lang: 'hi', continuous: false, onInterim: (a) => ev.push('i:' + a[0]), onFinal: (a) => ev.push('f:' + a[0]), onError: (c) => ev.push('e:' + c), onEnd: () => ev.push('end') });
    const r = Fake.all[0];
    expect(r.lang).toBe('hi-IN'); expect(r.maxAlternatives).toBe(3); expect(r.interimResults).toBe(true);
    r.emit(res(false, 'digital'));
    r.emit(res(true, 'digital arrest'));
    vi.advanceTimersByTime(1000);
    r.emit(res(true, 'digital arrest'), res(false, 'CBI'));  // speaker resumed: timer reset
    vi.advanceTimersByTime(1000); expect(r.stopped).toBe(0);
    r.emit(res(true, 'digital arrest'), res(true, 'CBI officer'));
    vi.advanceTimersByTime(1500); expect(r.stopped).toBe(1);
    r.onend?.();
    expect(ev).toEqual(['i:digital', 'f:digital arrest', 'i:digital arrest CBI', 'f:digital arrest CBI officer', 'end']);
    expect(Fake.all.length).toBe(1);
    vi.useRealTimers();
  });
  it('continuous: watchdog restarts, keeps transcript, caps at 20, fatal errors surface', () => {
    vi.useFakeTimers(); Fake.all = [];
    const ev: string[] = [];
    const stop = m.listen({ lang: 'en', continuous: true, onInterim: () => {}, onFinal: (a) => ev.push('f:' + a[0]), onError: (c) => ev.push('e:' + c), onEnd: () => ev.push('end') });
    Fake.all[0].emit(res(true, 'your parcel'));
    Fake.all[0].onerror?.({ error: 'no-speech' });
    Fake.all[0].onend?.();
    vi.advanceTimersByTime(300);
    expect(Fake.all.length).toBe(2);
    Fake.all[1].emit(res(true, 'has drugs'));
    expect(ev).toEqual(['f:your parcel', 'f:your parcel has drugs']);
    for (let i = 0; i < 25; i++) { Fake.all.at(-1)!.onend?.(); vi.advanceTimersByTime(3000); }
    expect(Fake.all.length).toBe(2 + 20);
    expect(ev.at(-1)).toBe('end');
    // fatal error path
    Fake.all = []; ev.length = 0;
    m.listen({ lang: 'hi', continuous: true, onInterim: () => {}, onFinal: () => {}, onError: (c) => ev.push('e:' + c), onEnd: () => ev.push('end') });
    Fake.all[0].onerror?.({ error: 'not-allowed' }); Fake.all[0].onend?.(); vi.advanceTimersByTime(5000);
    expect(ev).toEqual(['e:not-allowed', 'end']); expect(Fake.all.length).toBe(1);
    // user stop: no restart
    Fake.all = []; ev.length = 0;
    const s2 = m.listen({ lang: 'hi', continuous: true, onInterim: () => {}, onFinal: () => {}, onError: (c) => ev.push('e:' + c), onEnd: () => ev.push('end') });
    s2(); Fake.all[0].onerror?.({ error: 'aborted' }); Fake.all[0].onend?.(); vi.advanceTimersByTime(5000);
    expect(ev).toEqual(['end']); expect(Fake.all.length).toBe(1);
    stop();
    vi.useRealTimers();
  });
});
describe('speak', () => {
  it('no voice resolves immediately; voice speaks all chunks and resolves on last end; stop resolves', async () => {
    const spoken: { text: string; voice: unknown; onend?: () => void; onerror?: () => void }[] = [];
    let voices: unknown[] = [];
    const synth = { getVoices: () => voices, speaking: false, cancel: () => { spoken.splice(0).forEach((u) => u.onerror?.()); },
      speak: (u: { text: string; voice: unknown }) => spoken.push(u), pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} };
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = synth;
    vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(t: string) { this.text = t; } });
    voices = [{ lang: 'en-IN', name: 'Google English', localService: false }];
    const t0 = Date.now();
    await m.speak(['यह धोखा है।'], 'hi');           // hi has no voice -> immediate, nothing spoken
    expect(spoken.length).toBe(0); expect(Date.now() - t0).toBeLessThan(100);
    expect(m.hasVoice('hi')).toBe(false); expect(m.hasVoice('en')).toBe(true);
    voices.push({ lang: 'hi-IN', name: 'Google हिन्दी', localService: false });
    let done = false;
    const p = m.speak(['क'.repeat(200), 'ठीक है।'], 'hi').then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 10));
    expect(spoken.map((u) => u.text.length)).toEqual([160, 40, 7]);
    spoken[0].onend?.(); await new Promise((r) => setTimeout(r, 5)); expect(done).toBe(false);
    spoken[2].onend?.(); await p; expect(done).toBe(true);
    const p2 = m.speak(['नमस्ते'], 'hi'); await new Promise((r) => setTimeout(r, 10));
    m.stopSpeaking(); await p2;
  });
});
