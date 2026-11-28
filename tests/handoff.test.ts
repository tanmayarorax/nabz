import { describe, it, expect } from 'vitest';
import { encodeHandoff, decodeHandoff } from '../src/handoff';
import { seedDemo } from '../src/history';
import type { Checkin, Profile } from '../src/types';

const NOW = new Date(2026, 10, 24, 9, 0);

async function deflateB64url(text: string): Promise<string> {
  const buf = await new Response(new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const strip = (p: Profile): Profile => { const { name: _n, familyPhone: _f, familyName: _k, ...rest } = p; return rest; };

describe('handoff', () => {
  for (const lang of ['ta', 'hi', 'en'] as const) {
    it(`${lang} 30-day demo round-trips, stays URL-safe and fits in ≤ 2,500 characters`, async () => {
      const { profile, history } = seedDemo(lang, NOW);
      const s = await encodeHandoff(profile, history);
      console.log(`[handoff] ${lang} 30-day demo encodes to ${s.length} characters`);
      expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(s.length).toBeLessThanOrEqual(2500);
      const back = await decodeHandoff(s);
      expect(back).not.toBeNull();
      expect(back!.profile).toEqual(strip(profile));
      expect(back!.history).toEqual(history);
    });
  }

  it('never carries the name, family phone or family name', async () => {
    const { profile, history } = seedDemo('ta', NOW);
    const s = await encodeHandoff({ ...profile, familyPhone: '9876543210' }, history);
    const back = (await decodeHandoff(s))!;
    expect(back.profile.name).toBeUndefined();
    expect(back.profile.familyPhone).toBeUndefined();
    expect(back.profile.familyName).toBeUndefined();
    const raw = new TextDecoder().decode(await new Response(new Blob([Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    expect(raw).not.toMatch(/Meenakshi|9876543210|Karthik/);
  });

  it('round-trips every optional field: pulse, cleanEn, AI symptoms, flags, utterance times, unanswered meds', async () => {
    const p: Profile = { v: 1, lang: 'hi', age: 66, sex: 'male', conditions: ['hypertension', 'kidney_disease'], meds: [{ id: 'm1', raw: 'BP ki goli', drugClass: 'antihypertensive' }, { id: 'm7', raw: 'Telma 40', generic: 'telmisartan', strength: '40 mg', forCondition: 'hypertension' }], createdAt: '2026-11-01T10:11:12.000Z' };
    const c: Checkin = {
      v: 1, date: '2026-11-24', at: '2026-11-24T03:04:05.000Z', bp: { sys: 190, dia: 120, pulse: 88 }, sugar: { mgdl: 45, kind: 'random' },
      medsTaken: { m7: false }, cleanEn: 'Says the left arm feels weak since morning.',
      symptoms: [
        { id: 'one_side_weakness', en: 'Weakness on one side (custom label)', family: 'neuro', span: 'baayan haath', negated: false, source: 'rules' },
        { id: 'made_up_ai_symptom', en: 'Something new', family: 'general', span: 'kuch', negated: true, source: 'ai' },
      ],
      utterances: [{ step: 'bp', raw: 'ek sau nabbe by ek sau bees', at: '2026-11-24T03:03:00.000Z' }, { step: 'symptoms', raw: 'बायाँ हाथ काम नहीं कर रहा', at: '2026-11-24T03:04:30.000Z' }],
      triage: { level: 'emergency', flags: [{ id: 'stroke_sign', level: 'emergency', en: 'Stroke sign', because: ['one_side_weakness'] }, { id: 'hypo_severe', level: 'emergency', en: 'Sugar <54', because: ['sugar<54'] }] },
      done: true,
    };
    const half: Checkin = { ...c, date: '2026-11-23', at: '2026-11-23T05:00:00.000Z', bp: undefined, sugar: undefined, cleanEn: undefined, symptoms: [], utterances: [], medsTaken: {}, triage: { level: 'logged', flags: [] }, done: false };
    delete half.bp; delete half.sugar; delete half.cleanEn;
    const back = await decodeHandoff(await encodeHandoff(p, [half, c]));
    expect(back).toEqual({ profile: p, history: [half, c] });
  });

  it('an empty history round-trips', async () => {
    const p: Profile = { v: 1, lang: 'en', conditions: [], meds: [], createdAt: '2026-11-01T00:00:00.000Z' };
    expect(await decodeHandoff(await encodeHandoff(p, []))).toEqual({ profile: p, history: [] });
  });

  it('returns null for corrupt, truncated, empty, non-JSON and future-version input', async () => {
    const { profile, history } = seedDemo('ta', NOW);
    const good = await encodeHandoff(profile, history);
    expect(await decodeHandoff('')).toBeNull();
    expect(await decodeHandoff('!!!not base64!!!')).toBeNull();
    expect(await decodeHandoff(good.slice(0, good.length / 2))).toBeNull();
    expect(await decodeHandoff(await deflateB64url('hello'))).toBeNull();
    expect(await decodeHandoff(await deflateB64url('[2,{},[]]'))).toBeNull();
    expect(await decodeHandoff(await deflateB64url('[1,"x"]'))).toBeNull();
    expect(await decodeHandoff(await deflateB64url('{"profile":{},"history":[]}'))).toBeNull();
  });

  it('accepts a leading "#d=" or "d=" copied with the fragment', async () => {
    const p: Profile = { v: 1, lang: 'en', conditions: [], meds: [], createdAt: '2026-11-01T00:00:00.000Z' };
    const s = await encodeHandoff(p, []);
    expect(await decodeHandoff(`#d=${s}`)).toEqual({ profile: p, history: [] });
    expect(await decodeHandoff(`d=${s}`)).toEqual({ profile: p, history: [] });
  });
});
