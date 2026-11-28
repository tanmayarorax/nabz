import { describe, it, expect } from 'vitest';
import type { Checkin, Profile, Triage } from '../src/types';
import { routeOf, weekTiles, verdictKind, progressPlan, waLink, localDate, isDemoId, skipAsDontKnow, ageInRange, cloudAudioAllowed } from '../src/main';
import { applyAnswer, nextStep, startCheckin } from '../src/checkin';

const profile: Profile = {
  v: 1, lang: 'ta', conditions: ['hypertension', 'diabetes'], createdAt: '2026-11-01T00:00:00.000Z',
  meds: [{ id: 'm1', raw: 'amlong 5' }, { id: 'm2', raw: 'glycomet' }],
};
const tri = (level: Triage['level'], ...ids: string[]): Triage => ({
  level, flags: ids.map((id) => ({ id, level: level === 'emergency' ? 'emergency' : 'check_today', en: id, because: [] })),
});
const ci = (date: string, extra: Partial<Checkin> = {}): Checkin => ({
  v: 1, date, at: `${date}T08:00:00.000Z`, medsTaken: {}, symptoms: [], utterances: [], triage: tri('logged'), done: true, ...extra,
});

describe('routeOf', () => {
  it('routes doctor, label, onboard, demo and home', () => {
    expect(routeOf('#d=abc123', '')).toEqual({ kind: 'doctor', payload: 'abc123' });
    expect(routeOf('#label', '')).toEqual({ kind: 'label' });
    expect(routeOf('#onboard', '')).toEqual({ kind: 'onboard' });
    expect(routeOf('', '?demo=ta-red')).toEqual({ kind: 'demo', id: 'ta-red' });
    expect(routeOf('', '?demo=hi')).toEqual({ kind: 'demo', id: 'hi' });
    expect(routeOf('', '?demo=xx')).toEqual({ kind: 'home' });
    expect(routeOf('', '')).toEqual({ kind: 'home' });
    expect(routeOf('#d=', '')).toEqual({ kind: 'doctor', payload: '' });
  });
  it('routes the doctor queue and the phone-call simulator', () => {
    expect(routeOf('#doctor', '')).toEqual({ kind: 'queue' });
    expect(routeOf('#call', '')).toEqual({ kind: 'call', demo: false });
    expect(routeOf('#call&lang=hi', '')).toEqual({ kind: 'call', lang: 'hi', demo: false });
    expect(routeOf('#call&lang=ta&demo=1', '')).toEqual({ kind: 'call', lang: 'ta', demo: true });
    expect(routeOf('#call&lang=ta&demo=red', '')).toEqual({ kind: 'call', lang: 'ta', demo: 'red' });
    expect(routeOf('#call&lang=xx', '')).toEqual({ kind: 'call', demo: false });
    expect(routeOf('#doctorx', '')).toEqual({ kind: 'home' });
    expect(routeOf('', '?demo=call')).toEqual({ kind: 'call', demo: true });
    expect(routeOf('', '?demo=call-red')).toEqual({ kind: 'call', demo: 'red' });
  });
  it('isDemoId', () => {
    expect(isDemoId('ta')).toBe(true);
    expect(isDemoId('bn')).toBe(false);
  });
});

describe('weekTiles', () => {
  it('returns the last 7 local dates oldest first, with the check-in of each day when present', () => {
    const now = new Date(2026, 10, 24, 9, 0); // 24 Nov 2026, local
    const h = [ci('2026-11-17'), ci('2026-11-20', { bp: { sys: 150, dia: 92 } }), ci('2026-11-24', { sugar: { mgdl: 168, kind: 'fasting' } })];
    const t = weekTiles(h, now);
    expect(t.map((x) => x.date)).toEqual(['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24']);
    expect(t[2].checkin?.bp?.sys).toBe(150);
    expect(t[6].checkin?.sugar?.mgdl).toBe(168);
    expect(t[6].today).toBe(true);
    expect(t[0].checkin).toBeUndefined();
  });
  it('localDate uses the local calendar day, not UTC', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDate(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05');
  });
});

describe('verdictKind', () => {
  it('maps triage to the screen, with hypo first aid and missed-meds family nudge', () => {
    expect(verdictKind(ci('2026-11-24', { triage: tri('emergency', 'stroke_sign') }))).toEqual({ screen: 'emergency', hypo: false });
    expect(verdictKind(ci('2026-11-24', { triage: tri('check_today', 'bp_high') }))).toEqual({ screen: 'check', hypo: false });
    expect(verdictKind(ci('2026-11-24', { triage: tri('check_today', 'hypo'), sugar: { mgdl: 62, kind: 'random' } }))).toEqual({ screen: 'check', hypo: true });
    expect(verdictKind(ci('2026-11-24', { triage: tri('emergency', 'hypo_severe'), sugar: { mgdl: 48, kind: 'random' } }))).toEqual({ screen: 'emergency', hypo: true });
    expect(verdictKind(ci('2026-11-24', { triage: tri('check_today', 'missed_meds_3d') }))).toEqual({ screen: 'missed', hypo: false });
    expect(verdictKind(ci('2026-11-24', { triage: tri('check_today', 'missed_meds_3d', 'bp_high') }))).toEqual({ screen: 'check', hypo: false });
    expect(verdictKind(ci('2026-11-24'))).toEqual({ screen: 'logged', hypo: false });
  });
});

describe('progressPlan', () => {
  it('lists the steps a check-in will ask: bp, sugar for diabetics, each med (<=3) or all, symptoms', () => {
    expect(progressPlan(profile)).toEqual(['bp', 'sugar', 'med:m1', 'med:m2', 'symptoms']);
    const noDm: Profile = { ...profile, conditions: ['hypertension'] };
    expect(progressPlan(noDm)).toEqual(['bp', 'med:m1', 'med:m2', 'symptoms']);
    const many: Profile = { ...profile, meds: ['a', 'b', 'c', 'd'].map((id) => ({ id, raw: id })) };
    expect(progressPlan(many)).toEqual(['bp', 'sugar', 'meds', 'symptoms']);
    expect(progressPlan({ ...profile, meds: [] })).toEqual(['bp', 'sugar', 'symptoms']);
  });
});

describe('waLink', () => {
  it('builds a wa.me link with the family number (India code added) or none', () => {
    expect(waLink('hello amma', '9840012345')).toBe('https://wa.me/919840012345?text=hello%20amma');
    expect(waLink('x', '+91 98400 12345')).toBe('https://wa.me/919840012345?text=x');
    expect(waLink('x', '919840012345')).toBe('https://wa.me/919840012345?text=x');
    expect(waLink('x')).toBe('https://wa.me/?text=x');
  });
});

describe('a "don\'t know" word never hides a symptom (round 2)', () => {
  it('skips only a pure don\'t-know at the symptom step', () => {
    expect(skipAsDontKnow('symptoms', 'theriyala', 'ta')).toBe(true);
    expect(skipAsDontKnow('symptoms', 'pata nahi', 'hi')).toBe(true);
    expect(skipAsDontKnow('symptoms', 'kann theriyala', 'ta')).toBe(false);
    expect(skipAsDontKnow('symptoms', 'pata nahi kya hua, seene mein dard aur pasina', 'hi')).toBe(false);
    expect(skipAsDontKnow('symptoms', 'not sure, chest pain and sweating', 'en')).toBe(false);
    // other steps: the engine reads don't-know itself and keeps any reading or symptom said with it
    expect(skipAsDontKnow('bp', 'BP paakala, nenju vali, vervai kottudhu', 'ta')).toBe(false);
  });
  it('"kann theriyala" at the symptom step reaches EMERGENCY', () => {
    let s = startCheckin({ ...profile, meds: [] }, []);
    s = applyAnswer(s, { id: 'bp', kind: 'number' } as never, '140 by 90').session;
    const step = nextStep(s);
    const r = applyAnswer(s, { id: 'symptoms', kind: 'free' } as never, 'kann theriyala');
    expect(step).not.toBeNull();
    expect(r.session.checkin.triage.level).toBe('emergency');
  });
});

describe('verdictKind: no food by mouth when unconscious or fitting (round 2)', () => {
  const hit = (id: string, negated = false) => ({ id, en: id, family: 'neuro' as const, span: id, negated, source: 'rules' as const });
  it('low sugar with an unconscious or seizing patient shows no sugar-by-mouth first aid', () => {
    const low = { sugar: { mgdl: 60, kind: 'random' as const }, triage: tri('emergency', 'unconscious', 'hypo_symptomatic') };
    expect(verdictKind(ci('2026-11-24', { ...low, symptoms: [hit('unconscious')] }))).toEqual({ screen: 'emergency', hypo: false });
    expect(verdictKind(ci('2026-11-24', { ...low, symptoms: [hit('seizure')] }))).toEqual({ screen: 'emergency', hypo: false });
    expect(verdictKind(ci('2026-11-24', { ...low, symptoms: [hit('unconscious', true)] }))).toEqual({ screen: 'emergency', hypo: true });
  });
});

describe('round 4: typed age range and family audio stays on the phone', () => {
  it('ageInRange: blank is fine (sex alone), 18-110 is fine, a missed key like 7 is not', () => {
    expect(ageInRange('')).toBe(true);
    expect(ageInRange('72')).toBe(true);
    expect(ageInRange('18')).toBe(true);
    expect(ageInRange('110')).toBe(true);
    expect(ageInRange('7')).toBe(false);
    expect(ageInRange('720')).toBe(false);
    expect(ageInRange('17')).toBe(false);
  });
  it('cloudAudioAllowed: never on the family step (name and number never leave the phone)', () => {
    expect(cloudAudioAllowed('onb_family')).toBe(false);
    expect(cloudAudioAllowed('bp')).toBe(true);
    expect(cloudAudioAllowed('symptoms')).toBe(true);
    expect(cloudAudioAllowed('onb_age_sex')).toBe(true);
  });
});
