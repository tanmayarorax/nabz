// Pure helpers of src/landing.ts plus copy rules for index.html (SPEC §5).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Checkin } from '../src/types';
import { HERO, monthCells, rowsForFlags, describeHeard } from '../src/landing';

const html = readFileSync(resolve(import.meta.dirname, '../index.html'), 'utf8');
const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');

function ck(date: string, over: Partial<Checkin> = {}): Checkin {
  return { v: 1, date, at: date + 'T07:40:00Z', medsTaken: {}, symptoms: [], utterances: [], triage: { level: 'logged', flags: [] }, done: true, ...over };
}

describe('landing copy (SPEC §5)', () => {
  it('never says safe, normal or fine, in any shipped string', () => {
    const all = text + ' ' + JSON.stringify(HERO);
    expect(all).not.toMatch(/\b(safe|safely|normal|fine)\b/i);
    expect(all).not.toMatch(/சரியாக உள்ளது|सुरक्षित|ठीक है/);
  });
  it('has the required footer lines', () => {
    expect(text).toContain('Not a medical device. In an emergency call 108 / 112.');
    expect(text).toContain('Built for India Runs on Voice (Scaler × Wispr Flow)');
  });
  it('every hero language has fillers, kept words and a clean English line', () => {
    for (const lang of ['ta', 'hi', 'en'] as const) {
      const h = HERO[lang];
      expect(h.said.some(([, f]) => f)).toBe(true);
      expect(h.said.some(([, f]) => !f)).toBe(true);
      expect(h.clean).toMatch(/^BP 180\/90\./);
      expect(h.h1.length).toBeLessThanOrEqual(18);
    }
  });
  it('links to the live demo, the doctor view and the label', () => {
    expect(html).toContain('href="/app?demo=ta"');
    expect(html).toContain('data-doctor-link');
    expect(html).toContain('href="/app#label"');
  });
});

describe('monthCells', () => {
  it('returns 30 days for each of the four rows, ending at the last check-in', () => {
    const h = [
      ck('2026-11-01', { bp: { sys: 150, dia: 92 }, sugar: { mgdl: 160, kind: 'fasting' }, medsTaken: { m1: true, m2: false } }),
      ck('2026-11-02', {
        bp: { sys: 184, dia: 112 }, medsTaken: { m1: true },
        symptoms: [{ id: 'dizziness', en: 'Dizziness', family: 'neuro', span: 'mayakkam', negated: false, source: 'rules' }],
        triage: { level: 'check_today', flags: [{ id: 'bp_high', level: 'check_today', en: 'BP ≥180/110', because: [] }] },
      }),
    ];
    const m = monthCells(h);
    for (const row of [m.bp, m.sugar, m.meds, m.symptoms]) expect(row).toHaveLength(30);
    expect(m.bp[29]).toBe('flag');
    expect(m.bp[28]).toBe('log');
    expect(m.bp[0]).toBe('none');
    expect(m.sugar[28]).toBe('log');
    expect(m.sugar[29]).toBe('none');
    expect(m.meds[28]).toBe('miss');
    expect(m.meds[29]).toBe('log');
    expect(m.symptoms[29]).toBe('flag');
    expect(m.symptoms[28]).toBe('none');
  });
  it('treats a denied symptom as no symptom and an empty history as an empty month', () => {
    const h = [ck('2026-11-05', { symptoms: [{ id: 'headache', en: 'Headache', family: 'neuro', span: 'thalai vali illa', negated: true, source: 'rules' }] })];
    expect(monthCells(h).symptoms[29]).toBe('none');
    expect(monthCells([]).bp.every((c) => c === 'none')).toBe(true);
  });
});

describe('rowsForFlags', () => {
  const rows = ['bp_crisis|bp_emerg', 'stroke', 'hypo_severe', 'hypo_mild|hypo$', 'missed_meds'];
  it('maps flag ids to the matching table rows', () => {
    expect(rowsForFlags(['stroke_sign', 'bp_crisis_symptomatic'], rows)).toEqual([0, 1]);
    expect(rowsForFlags(['hypo'], rows)).toEqual([3]);
    expect(rowsForFlags(['hypo_severe'], rows)).toEqual([2]);
    expect(rowsForFlags(['something_new'], rows)).toEqual([]);
  });
});

describe('describeHeard', () => {
  it('lists readings and present and denied symptoms in plain English', () => {
    const s = describeHeard({
      bp: { sys: 190, dia: 120 }, sugar: { mgdl: 50, kind: 'random' },
      symptoms: [
        { id: 'slurred_speech', en: 'Slurred speech', family: 'neuro', span: 'vaai kozharudhu', negated: false, source: 'rules' },
        { id: 'headache', en: 'Headache', family: 'neuro', span: 'thalai vali illa', negated: true, source: 'rules' },
      ],
    });
    expect(s).toBe('Heard: BP 190/120 · sugar 50 mg/dL · slurred speech · no headache');
    expect(describeHeard({ symptoms: [] })).toBe('Heard: no reading or symptom');
  });
});
