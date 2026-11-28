import { describe, expect, it } from 'vitest';
import type { Lang, SymptomDef, SymptomHit } from '../src/types';
import { byteRatio, cueStats, fixtureCounts, nativeDigits, numberCoverage, symptomFixturesPassing } from '../src/label';

describe('number corpora', () => {
  it('native digits per script; English and Latin have none', () => {
    expect(nativeDigits('ta', 180)).toBe('௧௮௦');
    expect(nativeDigits('hi', 90)).toBe('९०');
    expect(nativeDigits('mr', 90)).toBe('९०');
    expect(nativeDigits('bn', 210)).toBe('২১০');
    expect(nativeDigits('te', 7)).toBe('౭');
    expect(nativeDigits('kn', 300)).toBe('೩೦೦');
    expect(nativeDigits('en', 5)).toBeNull();
  });
});

describe('numberCoverage', () => {
  // A fake parser that only reads ASCII digits and the word "ninety".
  const parse = (t: string): number | undefined => (/^\d+$/.test(t) ? Number(t) : t === 'ninety' ? 90 : undefined);
  it('counts each corpus separately over 1..300', () => {
    expect(numberCoverage('en', parse)).toEqual({ digits: 300, native: null, words: null, total: 300 });
    expect(numberCoverage('en', parse, (_l, n) => (n === 90 ? 'ninety' : 'x')).words).toBe(1);
    expect(numberCoverage('ta', parse)).toEqual({ digits: 300, native: 0, words: null, total: 300 });
    expect(numberCoverage('ta', parse, (_l, n) => String(n)).words).toBe(300);
  });
  it('a throwing parser counts as zero, never crashes the label', () => {
    expect(numberCoverage('hi', () => { throw new Error('TODO'); })).toEqual({ digits: 0, native: 0, words: null, total: 300 });
  });
  it('a words corpus that throws for a language means no test set', () => {
    expect(numberCoverage('bn', parse, () => { throw new Error('no words for bn'); }).words).toBeNull();
  });
});

const defs: SymptomDef[] = [
  { id: 'headache', en: 'Headache', family: 'neuro', cues: { ta: ['thalai vali', 'தலை வலி'], hi: ['sir dard'] } },
  { id: 'dizziness', en: 'Dizziness', family: 'neuro', cues: { ta: ['thalai suththudhu'], en: ['dizzy', 'giddy'] } },
];

describe('cueStats and fixtures', () => {
  it('counts cues and covered symptoms per language', () => {
    expect(cueStats(defs, 'ta')).toEqual({ cues: 3, covered: 2, total: 2 });
    expect(cueStats(defs, 'bn')).toEqual({ cues: 0, covered: 0, total: 2 });
  });
  it('fixture counts per language', () => {
    const fx = { symptoms: [{ lang: 'ta' }, { lang: 'ta' }, { lang: 'hi' }], assess: [{ lang: 'ta' }] };
    expect(fixtureCounts(fx, 'ta')).toEqual({ symptoms: 2, assess: 1 });
    expect(fixtureCounts(fx, 'kn')).toEqual({ symptoms: 0, assess: 0 });
  });
  it('re-runs symptom fixtures with the same rule as CI (exact present and denied sets)', () => {
    const hit = (id: string, negated: boolean): SymptomHit => ({ id, en: id, family: 'neuro', span: id, negated, source: 'rules' });
    const extract = (t: string): SymptomHit[] => (t.includes('vali illa') ? [hit('headache', true)] : t.includes('vali') ? [hit('headache', false)] : []);
    const fx = [
      { lang: 'ta' as Lang, text: 'thalai vali', present: ['headache'], denied: [] },
      { lang: 'ta' as Lang, text: 'thalai vali illa', present: [], denied: ['headache'] },
      { lang: 'ta' as Lang, text: 'nenju vali', present: ['chest_pain'], denied: [] },
      { lang: 'hi' as Lang, text: 'x', present: [], denied: [] },
    ];
    expect(symptomFixturesPassing(fx, 'ta', extract)).toEqual({ pass: 2, total: 3 });
    expect(symptomFixturesPassing(fx, 'ta', () => { throw new Error('TODO'); })).toEqual({ pass: 0, total: 3 });
  });
});

describe('byteRatio', () => {
  it('UTF-8 bytes of the same lines vs English', () => {
    expect(byteRatio({ a: 'வணக்கம்' }, { a: 'Hello' })).toBeCloseTo(21 / 5, 5);
    expect(byteRatio({}, { a: 'x' })).toBeNull();
  });
});
