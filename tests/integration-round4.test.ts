// Round-4 integration: a sugar bound ("above 400") is read back and shown as a bound; "not well" is not "no trouble".
import { describe, it, expect } from 'vitest';
import { newProfile, startCheckin, applyAnswer } from '../src/checkin';
import { readbackText, spokenReadback } from '../src/content';
import { plainEnglish } from '../src/doctor';
import type { Checkin, Lang, Profile, Readback, Step } from '../src/types';

const NOW = new Date(2026, 10, 24, 7, 30);
const prof = (lang: Lang): Profile => ({ ...newProfile(lang, NOW), age: 70, sex: 'female', conditions: ['hypertension', 'diabetes'] });
const once = (lang: Lang, id: Step['id'], text: string) => applyAnswer(startCheckin(prof(lang), [], NOW), { id, kind: id === 'symptoms' ? 'free' : 'number' } as Step, text, NOW);

describe('sugar bound read-back', () => {
  const above: Readback = { kind: 'sugar', sugar: { mgdl: 400, kind: 'random', cmp: 'above' } };
  const below: Readback = { kind: 'sugar', sugar: { mgdl: 70, kind: 'random', cmp: 'below' } };
  it.each<[Lang, Readback, string]>([['en', above, 'Sugar above 400'], ['en', below, 'Sugar below 70'], ['hi', above, 'शुगर 400 से ज़्यादा'], ['ta', below, 'சுகர் 70-க்கு கீழ']])('[%s] screen text', (lang, rb, text) => {
    expect(readbackText(rb, lang, prof(lang))).toBe(text);
  });
  it('a bound is spoken in full, not as clip words for a plain number', () => {
    expect(spokenReadback([above], 'en', prof('en'))).toContain('above 400');
    expect(spokenReadback([{ kind: 'sugar', sugar: { mgdl: 180, kind: 'random' } }], 'en', prof('en'))).toBe('sugar 180, right?');
  });
  it('"sugar 400 ku mela" from the app reads back as a bound', () => {
    const r = once('en', 'sugar', 'sugar more than 400');
    expect(r.readback && readbackText(r.readback, 'en', prof('en'))).toBe('Sugar above 400');
  });
  it('doctor view shows the bound', () => {
    const c = { sugar: { mgdl: 400, kind: 'random', cmp: 'above' }, symptoms: [], medsTaken: {} } as unknown as Checkin;
    expect(plainEnglish(c, prof('en'))).toContain('Random sugar >400 mg/dL.');
  });
});

describe('"not well" at "Any trouble today?" reads as feels unwell, not as no trouble', () => {
  it.each<[Lang, string]>([['ta', 'nalla illa'], ['ta', 'நல்லா இல்ல'], ['ta', 'udambu sari illa'], ['hi', 'theek nahi hoon'], ['hi', 'sab theek nahi hai'], ['en', 'not fine'], ['en', 'i am not feeling well']])('[%s] %s', (lang, text) => {
    expect(once(lang, 'symptoms', text).readback).toMatchObject({ kind: 'symptoms', present: ['unwell'] });
  });
  it('"nalla irukken", "illa" and "theek hoon" are still no trouble', () => {
    expect(once('hi', 'symptoms', 'theek hoon').readback).toEqual({ kind: 'symptoms', present: [], denied: [] });
    expect(once('ta', 'symptoms', 'nalla irukken').readback).toEqual({ kind: 'symptoms', present: [], denied: [] });
    expect(once('ta', 'symptoms', 'illa').readback).toEqual({ kind: 'symptoms', present: [], denied: [] });
  });
});
