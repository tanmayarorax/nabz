import { describe, it, expect } from 'vitest';
import { oneLiner, doctorSummary, familyMessage } from '../src/summary';
import { seedDemo, stats } from '../src/history';
import { LANGS } from '../src/types';
import type { Checkin, Flag, Profile, Stats } from '../src/types';

const NOW = new Date(2026, 10, 24, 9, 0);

const p: Profile = {
  v: 1, lang: 'ta', name: 'Meenakshi', age: 72, sex: 'female', conditions: ['hypertension', 'diabetes'],
  meds: [
    { id: 'm1', raw: 'Amlong 5', generic: 'amlodipine', drugClass: 'calcium channel blocker (antihypertensive)', strength: '5 mg', forCondition: 'hypertension' },
    { id: 'm2', raw: 'Glycomet 500', generic: 'metformin', drugClass: 'biguanide (antidiabetic)', strength: '500 mg', forCondition: 'diabetes' },
  ],
  familyPhone: '9876543210', familyName: 'Karthik', createdAt: '2026-10-01T00:00:00.000Z',
};

// SPEC §5: never a reassurance verdict, in any language.
const BANNED = [
  /\bsafe\b/i, /\bnormal\b/i, /\bfine\b/i, /\ball good\b/i, /\bokay\b/i, /\bok\b/i,
  /சரியாக உள்ளது/, /சரியா இருக்கு/, /நார்மல்/, /பாதுகாப்பா/,
  /सुरक्षित/, /ठीक है/, /सामान्य/, /नॉर्मल/,
  /নিরাপদ/, /স্বাভাবিক/, /ঠিক আছে/,
  /సురక్షిత/, /సాధారణ/, /బాగానే/,
  /ಸುರಕ್ಷಿತ/, /ಸಾಮಾನ್ಯ/, /ಚೆನ್ನಾಗಿದೆ/,
  /ठीक आहे/,
];
const ADVICE = [/\bdose\b/i, /\bincrease\b/i, /\breduce\b/i, /\bstop taking\b/i, /\bdouble\b/i];
const clean = (s: string) => { for (const b of [...BANNED, ...ADVICE]) expect(s, `${b} in: ${s}`).not.toMatch(b); };

const flag = (id: string, level: Flag['level'], en: string): Flag => ({ id, level, en, because: [] });
function today(o: Partial<Checkin>): Checkin {
  return { v: 1, date: '2026-11-24', at: '2026-11-24T02:00:00.000Z', medsTaken: { m1: true, m2: true }, symptoms: [], utterances: [], triage: { level: 'logged', flags: [] }, done: true, ...o };
}

describe('oneLiner', () => {
  it('matches the SPEC shape exactly for known stats', () => {
    const s: Stats = {
      days: 30, checkins: 30, streak: 30, bpAvg: { sys: 152, dia: 94 }, bpAvg7: { sys: 161, dia: 97 }, bpHighCount: 4,
      sugarAvgFasting: 168, hypoCount: 0, adherence: { m1: 0.833, m2: 0.7 }, symptomDays: {}, trendFlags: [],
    };
    expect(oneLiner(p, s)).toBe('72F · HTN + DM · 30 d: BP avg 152/94 (↑) · 4 readings ≥180/110 · FBS avg 168 · Adherence: amlodipine 83%, metformin 70%');
  });
  it('adds symptom days, hypos, post-meal sugar and a falling arrow; singular forms', () => {
    const s: Stats = {
      days: 14, checkins: 12, streak: 3, bpAvg: { sys: 150, dia: 90 }, bpAvg7: { sys: 140, dia: 86 }, bpHighCount: 1,
      sugarAvgPost: 210, hypoCount: 2, adherence: {}, symptomDays: { dizziness: 2, headache: 1 }, trendFlags: [],
    };
    const line = oneLiner({ ...p, sex: 'male', age: 66, conditions: ['hypertension'], meds: [] }, s);
    expect(line).toMatch(/^66M · HTN · 14 d: BP avg 150\/90 \(↓\) · 1 reading ≥180\/110 · PPBS avg 210 · 2 readings <70 · /);
    expect(line).toMatch(/2 dizziness days/i);
    expect(line).toMatch(/1 headache day\b/i);
  });
  it('says so when there is nothing to report, and never names the patient', () => {
    const empty = stats([], p, 30, NOW);
    expect(oneLiner(p, empty)).toBe('72F · HTN + DM · no check-ins in the last 30 d');
    expect(oneLiner({ ...p, age: undefined, sex: undefined, conditions: [] }, empty)).toBe('no check-ins in the last 30 d');
  });
  it('reads the demo story', () => {
    const { profile, history } = seedDemo('ta', NOW);
    const line = oneLiner(profile, stats(history, profile, 30, new Date(2026, 10, 23, 9)));
    expect(line).toMatch(/^72F · HTN \+ DM · 30 d: BP avg \d{3}\/\d{2} \(↑\) · 4 readings ≥180\/110 · FBS avg \d{3} · Adherence: amlodipine 83%, metformin 70% · /);
    expect(line).not.toContain('Meenakshi');
  });
});

describe('doctorSummary', () => {
  const { profile, history } = seedDemo('ta', NOW);
  const s = stats(history, profile, 30, NOW);
  const text = doctorSummary(profile, history, s);
  it('is plain clinical English with sections, dates and brand → generic', () => {
    expect(text).toContain(oneLiner(profile, s));
    expect(text).toMatch(/Amlong 5 → amlodipine 5 mg/);
    expect(text).toMatch(/Glycomet 500 → metformin 500 mg/);
    for (const c of history.filter((x) => x.bp && x.bp.sys >= 180 && x.date >= '2026-10-26')) expect(text).toContain(`${c.date} ${c.bp!.sys}/${c.bp!.dia}`);
    expect(text).toMatch(/Dizziness/i);
  });
  it('carries no name, no phone, no family name, and ends with the disclaimer', () => {
    expect(text).not.toMatch(/Meenakshi|Karthik|9876543210/);
    expect(text.trimEnd().endsWith('Patient-reported. Not a diagnosis.')).toBe(true);
    clean(text);
  });
  it('handles an empty history', () => {
    const t = doctorSummary(p, [], stats([], p, 30, NOW));
    expect(t.trimEnd().endsWith('Patient-reported. Not a diagnosis.')).toBe(true);
    expect(t).not.toMatch(/Meenakshi|9876543210/);
  });
});

describe('familyMessage', () => {
  it('no "eat sugar" first aid when the patient is unconscious or fitting (nothing by mouth), but yes when that is denied', () => {
    const hit = (id: 'unconscious' | 'seizure', negated: boolean) => ({ id, en: id, family: 'neuro' as const, span: id, negated, source: 'rules' as const });
    for (const lang of LANGS) {
      const T = (c: Checkin) => familyMessage(p, c, lang);
      const base = { sugar: { mgdl: 40, kind: 'random' as const }, triage: { level: 'emergency' as const, flags: [flag('hypo_severe', 'emergency', 'Sugar < 54')] } };
      const aid = T(today(base)).split('\n').find((l) => /15/.test(l) && /3/.test(l));
      expect(aid).toBeTruthy();
      for (const id of ['unconscious', 'seizure'] as const) {
        expect(T(today({ ...base, symptoms: [hit(id, false)] }))).not.toContain(aid!);
        expect(T(today({ ...base, symptoms: [hit(id, true)] }))).toContain(aid!);
      }
    }
  });

  const emergency = today({ bp: { sys: 190, dia: 120 }, symptoms: [{ id: 'one_side_weakness', en: 'Weakness on one side', family: 'neuro', span: 'oru pakkam', negated: false, source: 'rules' }], triage: { level: 'emergency', flags: [flag('stroke_sign', 'emergency', 'Stroke sign')] } });
  const check = today({ bp: { sys: 184, dia: 112 }, sugar: { mgdl: 210, kind: 'fasting' }, triage: { level: 'check_today', flags: [flag('bp_severe', 'check_today', 'BP ≥180/110')] } });
  const hypo = today({ sugar: { mgdl: 62, kind: 'random' }, triage: { level: 'check_today', flags: [flag('hypo', 'check_today', 'Sugar 54–69')] } });
  const missed = today({ bp: { sys: 150, dia: 92 }, medsTaken: { m1: false, m2: false }, triage: { level: 'check_today', flags: [flag('missed_meds_3d', 'check_today', 'Missed medicines 3 days')] } });
  const logged = today({ bp: { sys: 148, dia: 90 }, sugar: { mgdl: 160, kind: 'fasting' }, medsTaken: { m1: true, m2: false } });

  for (const lang of LANGS) {
    it(`${lang}: every level is short, carries the reading, and has no verdict words or advice`, () => {
      for (const c of [emergency, check, hypo, missed, logged]) {
        const m = familyMessage(p, c, lang);
        expect(m.length).toBeLessThan(600);
        clean(m);
        expect(m).not.toMatch(/Meenakshi|9876543210/);
        if (c.bp) expect(m).toContain(`${c.bp.sys}/${c.bp.dia}`);
        if (c.sugar) expect(m).toContain(String(c.sugar.mgdl));
      }
      expect(familyMessage(p, emergency, lang)).toContain('108');
      expect(familyMessage(p, hypo, lang)).toContain('15');
      expect(familyMessage(p, hypo, lang)).toContain('3');
      expect(familyMessage(p, logged, lang)).toContain('Glycomet 500');
      const levels = new Set([emergency, check, logged].map((c) => familyMessage(p, c, lang)));
      expect(levels.size).toBe(3);
    });
  }

  it('English wording: who to call, and what she was asked to do', () => {
    expect(familyMessage(p, emergency, 'en')).toMatch(/She was asked to call 108\./);
    expect(familyMessage(p, emergency, 'en')).toMatch(/Please call Amma now\./);
    expect(familyMessage(p, check, 'en')).toMatch(/She was asked to call her doctor today\./);
    expect(familyMessage(p, check, 'en')).toMatch(/Call Amma today\./);
    expect(familyMessage(p, missed, 'en')).toMatch(/3 days in a row/);
    expect(familyMessage(p, missed, 'en')).not.toMatch(/doctor/);
    expect(familyMessage({ ...p, sex: 'male' }, check, 'en')).toMatch(/He was asked to call his doctor today\./);
    expect(familyMessage(p, emergency, 'en')).toMatch(/Said: .*one side/i);
  });

  it('Tamil and Hindi use the family\'s words for the patient', () => {
    expect(familyMessage(p, check, 'ta')).toContain('அம்மா');
    expect(familyMessage(p, check, 'hi')).toContain('माँ');
    expect(familyMessage({ ...p, sex: 'male' }, check, 'hi')).toContain('पापा');
  });
});

