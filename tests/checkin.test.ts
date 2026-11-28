import { describe, it, expect } from 'vitest';
import {
  newProfile, startOnboarding, startCheckin, nextStep, applyAnswer, confirm, reject, skip, finish, readbacks,
} from '../src/checkin';
import type { Applied, Med, Profile, Session } from '../src/types';

const NOW = new Date(2026, 10, 24, 7, 30); // local time, 24 Nov 2026

const AMLONG: Med = { id: 'm1', raw: 'Amlong 5', generic: 'amlodipine', drugClass: 'calcium channel blocker (antihypertensive)', strength: '5 mg', forCondition: 'hypertension' };
const GLYCOMET: Med = { id: 'm2', raw: 'Glycomet 500', generic: 'metformin', drugClass: 'biguanide (antidiabetic)', strength: '500 mg', forCondition: 'diabetes' };
const TELMA: Med = { id: 'm1', raw: 'Telma 40', generic: 'telmisartan', drugClass: 'angiotensin receptor blocker (antihypertensive)', strength: '40 mg', forCondition: 'hypertension' };

const paati = (): Profile => ({ ...newProfile('ta', NOW), name: 'Meenakshi', age: 72, sex: 'female', conditions: ['hypertension', 'diabetes'], meds: [AMLONG, GLYCOMET] });
const rameshJi = (): Profile => ({ ...newProfile('hi', NOW), name: 'Ramesh', age: 66, sex: 'male', conditions: ['hypertension', 'diabetes'], meds: [TELMA, { ...GLYCOMET }] });

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Ask the next step and answer it, with the input session frozen so any mutation throws. */
function answer(s: Session, text: string): Applied {
  const step = nextStep(s);
  expect(step, `a step should be pending before answering "${text}"`).not.toBeNull();
  return applyAnswer(deepFreeze(s), step!, text, NOW);
}

describe('newProfile / startCheckin', () => {
  it('builds an empty v1 profile stamped with now', () => {
    expect(newProfile('ta', NOW)).toEqual({ v: 1, lang: 'ta', conditions: [], meds: [], createdAt: NOW.toISOString() });
  });
  it('starts a check-in for today with only previous days in history', () => {
    const old = { ...startCheckin(paati(), [], new Date(2026, 10, 20, 8)).checkin, done: true };
    const today = { ...startCheckin(paati(), [], NOW).checkin, done: true };
    const s = startCheckin(paati(), [today, old], NOW);
    expect(s.mode).toBe('checkin');
    expect(s.checkin.date).toBe('2026-11-24');
    expect(s.checkin.done).toBe(false);
    expect(s.history.map((c) => c.date)).toEqual(['2026-11-20']);
    expect(s.pending).toBeNull();
    expect(s.skipped).toEqual([]);
  });
});

describe('SPEC §3 Tamil demo, end to end (Meenakshi Paati)', () => {
  it('BP → sugar → each med → symptoms → CHECK TODAY', () => {
    let s = startCheckin(paati(), [], NOW);
    expect(nextStep(s)).toEqual({ id: 'bp', kind: 'number' });

    let r = answer(s, 'nooththi enbadhu by thoNNooru');
    expect(r.readback).toEqual({ kind: 'bp', bp: { sys: 180, dia: 90 } });
    expect(r.session.pending?.step.id).toBe('bp');
    s = confirm(r.session); // "ஆமா"
    expect(s.pending).toBeNull();

    expect(nextStep(s)).toEqual({ id: 'sugar', kind: 'number' });
    r = answer(s, 'Sugar 210, saapdradhukku munnaadi');
    expect(r.readback).toEqual({ kind: 'sugar', sugar: { mgdl: 210, kind: 'fasting' } });
    s = confirm(r.session);

    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm1' });
    r = answer(s, 'ஆமா, போட்டாச்சு');
    expect(r.readback).toEqual({ kind: 'med', medId: 'm1', taken: true });
    s = confirm(r.session);

    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm2' });
    r = answer(s, 'illa, marandhuten');
    expect(r.readback).toEqual({ kind: 'med', medId: 'm2', taken: false });
    s = confirm(r.session);

    expect(nextStep(s)).toEqual({ id: 'symptoms', kind: 'free' });
    r = answer(s, 'thalai vali illa, aana konjam mayakkam irukku');
    expect(r.readback).toEqual({ kind: 'symptoms', present: ['dizziness'], denied: ['headache'] });
    s = confirm(r.session);

    expect(nextStep(s)).toBeNull();
    s = finish(s, NOW);
    const c = s.checkin;
    expect(c.done).toBe(true);
    expect(c.bp).toEqual({ sys: 180, dia: 90 });
    expect(c.sugar).toEqual({ mgdl: 210, kind: 'fasting' });
    expect(c.medsTaken).toEqual({ m1: true, m2: false });
    expect(c.symptoms.find((h) => h.id === 'headache')?.negated).toBe(true);
    expect(c.symptoms.find((h) => h.id === 'dizziness')?.negated).toBe(false);
    expect(c.triage.level).toBe('check_today'); // 180 systolic, no red-flag symptom
    expect(c.utterances.map((u) => u.step)).toEqual(['bp', 'sugar', 'meds', 'meds', 'symptoms']);
    expect(c.utterances[0].raw).toBe('nooththi enbadhu by thoNNooru');
  });

  it('ta-red: BP 190/120 with a stroke sign is EMERGENCY and stops asking', () => {
    const s = startCheckin(paati(), [], NOW);
    const r = answer(s, 'BP 190 by 120, oru pakkam kai kaal varala');
    expect(r.readback).toEqual({ kind: 'bp', bp: { sys: 190, dia: 120 } });
    expect(r.session.checkin.triage.level).toBe('emergency');
    expect(r.session.checkin.symptoms.some((h) => h.id === 'one_side_weakness' && !h.negated)).toBe(true);
    expect(nextStep(confirm(r.session))).toBeNull();
  });
});

describe('SPEC §3 Hindi demo, end to end (Ramesh ji)', () => {
  it('Hinglish readings, Devanagari symptoms → CHECK TODAY', () => {
    let s = startCheckin(rameshJi(), [], NOW);
    let r = answer(s, 'upar ek sau assi neeche nabbe');
    expect(r.readback).toEqual({ kind: 'bp', bp: { sys: 180, dia: 90 } });
    s = confirm(r.session);

    r = answer(s, 'sugar do sau das, khaali pet');
    expect(r.readback).toEqual({ kind: 'sugar', sugar: { mgdl: 210, kind: 'fasting' } });
    s = confirm(r.session);

    r = answer(s, 'haan le li');
    expect(r.readback).toEqual({ kind: 'med', medId: 'm1', taken: true });
    s = confirm(r.session);

    r = answer(s, 'nahi, bhool gaya');
    expect(r.readback).toEqual({ kind: 'med', medId: 'm2', taken: false });
    s = confirm(r.session);

    r = answer(s, 'सिर में दर्द नहीं है, बस थोड़ा चक्कर आ रहा है');
    expect(r.readback).toEqual({ kind: 'symptoms', present: ['dizziness'], denied: ['headache'] });
    s = finish(confirm(r.session), NOW);
    expect(nextStep(s)).toBeNull();
    expect(s.checkin.triage.level).toBe('check_today');
    expect(s.checkin.medsTaken).toEqual({ m1: true, m2: false });
  });
});

describe('one free answer fills several fields; ask only what is missing', () => {
  it('BP + sugar + meds in the first answer skips straight to symptoms', () => {
    const s = startCheckin(paati(), [], NOW);
    const r = answer(s, 'BP 150 by 90, sugar 180, maathirai pottachu');
    expect(r.readback).toEqual({ kind: 'bp', bp: { sys: 150, dia: 90 } });
    const c = r.session.checkin;
    expect(c.sugar?.mgdl).toBe(180);
    expect(c.medsTaken).toEqual({ m1: true, m2: true });
    expect(readbacks(r.session)).toEqual([
      { kind: 'bp', bp: { sys: 150, dia: 90 } },
      { kind: 'sugar', sugar: c.sugar },
      { kind: 'meds_all', taken: true },
    ]);
    expect(nextStep(confirm(r.session))).toEqual({ id: 'symptoms', kind: 'free' });
  });

  it('per-medicine answers inside one sentence go to the right medicine', () => {
    const s = startCheckin(paati(), [], NOW);
    const r = answer(s, 'BP 150 by 90, BP maathirai pottachu, sugar maathirai podala');
    expect(r.session.checkin.medsTaken).toEqual({ m1: true, m2: false });
    expect(r.session.checkin.sugar).toBeUndefined();
  });

  it('a symptom volunteered at the BP step is kept, and the symptom question is still asked', () => {
    const s = startCheckin(paati(), [], NOW);
    const r = answer(s, '160 by 95, konjam mayakkamaa irukku');
    expect(r.readback).toEqual({ kind: 'bp', bp: { sys: 160, dia: 95 } });
    expect(r.session.checkin.symptoms.some((h) => h.id === 'dizziness' && !h.negated)).toBe(true);
    let t = confirm(r.session);
    t = confirm(answer(t, '200 saapdradhukku munnaadi').session);
    t = confirm(answer(t, 'aamaa').session);
    t = confirm(answer(t, 'aamaa').session);
    expect(nextStep(t)).toEqual({ id: 'symptoms', kind: 'free' });
  });
});

describe('real-speech variants through the full stack', () => {
  it('no commas (ASR output): BP, sugar and tablets still split by topic', () => {
    const r = answer(startCheckin(paati(), [], NOW), 'BP 150 by 90 sugar 180 maathirai pottachu');
    expect(r.session.checkin).toMatchObject({ bp: { sys: 150, dia: 90 }, sugar: { mgdl: 180 }, medsTaken: { m1: true, m2: true } });
  });
  it('Tamil-script topic words', () => {
    const r = answer(startCheckin(paati(), [], NOW), 'பிபி 150 by 90, சுகர் 180 சாப்பிடறதுக்கு முன்னாடி, மாத்திரை போட்டாச்சு');
    expect(r.session.checkin).toMatchObject({ bp: { sys: 150, dia: 90 }, sugar: { mgdl: 180, kind: 'fasting' }, medsTaken: { m1: true, m2: true } });
  });
  it('brand names in their own clauses, before the reading', () => {
    const r = answer(startCheckin(paati(), [], NOW), 'Amlong pottachu, Glycomet podala, BP 140 by 88');
    expect(r.readback).toEqual({ kind: 'bp', bp: { sys: 140, dia: 88 } });
    expect(r.session.checkin.medsTaken).toEqual({ m1: true, m2: false });
  });
  it('Hindi "BP ki goli … sugar ki goli nahi" maps by the head word', () => {
    let s = startCheckin(rameshJi(), [], NOW);
    s = confirm(answer(s, '150 by 90').session);
    s = confirm(answer(s, '180 khaali pet').session);
    expect(answer(s, 'BP ki goli le li, sugar ki goli nahi li').session.checkin.medsTaken).toEqual({ m1: true, m2: false });
  });
  it('a negated symptom after the yes does not flip the medicine answer', () => {
    let s = startCheckin(paati(), [], NOW);
    s = confirm(answer(s, '150 by 90').session);
    s = confirm(answer(s, '180 fasting').session);
    const r = answer(s, 'maathirai pottachu, thalai vali illa');
    expect(r.readback).toEqual({ kind: 'med', medId: 'm1', taken: true });
    expect(r.session.checkin.symptoms).toMatchObject([{ id: 'headache', negated: true }]);
  });
  it('"BP paakala, thalai suthudhu" skips BP but keeps the symptom; reject undoes both', () => {
    const s0 = startCheckin(paati(), [], NOW);
    const r = answer(s0, 'BP paakala, thalai suthudhu');
    expect(r.session.skipped).toEqual(['bp']);
    expect(r.readback).toEqual({ kind: 'symptoms', present: ['dizziness'], denied: [] });
    expect(reject(r.session)).toEqual(s0);
  });
  it('chest pain with sweating at the symptom step is EMERGENCY; a volunteered sugar of 45 is EMERGENCY at once', () => {
    let s = startCheckin({ ...paati(), meds: [] }, [], NOW);
    s = confirm(answer(s, '150 by 90').session);
    s = confirm(answer(s, '180 fasting').session);
    expect(answer(s, 'nenju vali irukku, viyarvai kottudhu').session.checkin.triage.level).toBe('emergency');
    const low = answer(startCheckin(paati(), [], NOW), 'sugar 45');
    expect(low.readback).toEqual({ kind: 'sugar', sugar: { mgdl: 45, kind: 'random' } });
    expect(nextStep(low.session)).toBeNull();
  });
});

describe('adversarial review findings (verifier, 2026-11-24)', () => {
  const TELMA3: Med = { ...TELMA, id: 'm3' };
  const atMeds = (p: Profile) => { let s = startCheckin(p, [], NOW); s = confirm(answer(s, '150 by 90').session); return confirm(answer(s, '150 fasting').session); };

  it('#1 "no" to a misheard number never erases a red-flag symptom said in the same breath', () => {
    const s0 = startCheckin(paati(), [], NOW);
    const r = answer(s0, 'BP 190 by 120, oru pakkam kai kaal varala');
    const back = reject(r.session);
    expect(back.checkin.bp).toBeUndefined();
    expect(back.checkin.symptoms.some((h) => h.id === 'one_side_weakness' && !h.negated)).toBe(true);
    expect(back.checkin.triage.level).toBe('emergency');
    expect(back.pending).toBeNull();
  });
  it('#2 a second reading without its keyword goes to the right field', () => {
    const s = startCheckin(paati(), [], NOW); // at the BP step
    const atSugar = confirm(answer(startCheckin(paati(), [], NOW), '140 by 85').session);
    expect(answer(atSugar, '210 fasting, 150 by 90').session.checkin).toMatchObject({ sugar: { mgdl: 210, kind: 'fasting' }, bp: { sys: 150, dia: 90 } });
    expect(answer(atSugar, '210 saapdradhukku munnaadi, 150 by 90').session.checkin.sugar).toEqual({ mgdl: 210, kind: 'fasting' });
    const noBP = startCheckin({ ...paati(), conditions: ['diabetes'] }, [], NOW);
    expect(applyAnswer(noBP, { id: 'sugar', kind: 'number' }, 'sugar 210 fasting, 150 by 90', NOW).session.checkin.bp).toEqual({ sys: 150, dia: 90 });
    const r = answer(s, '150 by 90, 210 fasting');
    expect(r.readback).toEqual({ kind: 'bp', bp: { sys: 150, dia: 90 } });
    expect(r.session.checkin.sugar).toEqual({ mgdl: 210, kind: 'fasting' });
    expect(answer(s, '150 by 90, 80 pulse').readback).toEqual({ kind: 'bp', bp: { sys: 150, dia: 90 } });
    expect(answer(s, '150 by 90, 80 pulse').session.checkin.sugar).toBeUndefined();
  });
  it('#3 a denied symptom alone at a medicine step is not a "no" to the medicine', () => {
    const r = answer(atMeds(paati()), 'thalai vali illa');
    expect(r.session.checkin.medsTaken.m1).toBeUndefined();
    expect(r.session.checkin.symptoms).toMatchObject([{ id: 'headache', negated: true }]);
  });
  it('#4 a denied symptom alone at the BP step does not skip BP', () => {
    const r = answer(startCheckin(paati(), [], NOW), 'thalai vali illa');
    expect(r.session.skipped).toEqual([]);
    expect(nextStep(confirm(r.session))).toEqual({ id: 'bp', kind: 'number' });
  });
  it('#5 a skipped medicine answered later does not swallow the next one', () => {
    let s = atMeds({ ...paati(), meds: [AMLONG, GLYCOMET, TELMA3] });
    s = skip(s, nextStep(s)!);
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm2' });
    s = confirm(answer(s, 'Amlong pottachu').session);
    expect(s.checkin.medsTaken).toEqual({ m1: true });
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm2' });
  });
  it('#6 a named medicine or group not in the profile is recorded nowhere', () => {
    expect(answer(atMeds({ ...paati(), meds: [GLYCOMET] }), 'BP maathirai pottachu').session.checkin.medsTaken).toEqual({});
    expect(answer(atMeds(paati()), 'Telma pottachu').session.checkin.medsTaken).toEqual({});
  });
  it('#7 Tamil "pillai" (son) is not a medicine word', () => {
    expect(answer(startCheckin(paati(), [], NOW), 'BP 150 by 90, en pillai illa').session.checkin.medsTaken).toEqual({});
  });
  it('#8 a general tablet remark later does not overwrite confirmed medicine answers', () => {
    let s = atMeds(paati());
    s = confirm(answer(s, 'aamaa').session);
    s = confirm(answer(s, 'aamaa').session);
    expect(answer(s, 'maathirai podala, mayakkam irukku').session.checkin.medsTaken).toEqual({ m1: true, m2: true });
  });
  it('odd input: duplicate med ids, no meds, an unknown step neither crash nor loop', () => {
    let s = atMeds({ ...paati(), meds: [AMLONG, { ...GLYCOMET, id: 'm1' }] });
    let n = 0;
    while (nextStep(s) && n++ < 10) {
      const st = nextStep(s)!;
      const r = applyAnswer(s, st, 'aamaa', NOW);
      // a bare "yes" to "Any trouble today?" names no symptom, so it is asked again (round 4 #14); the app and call skip after retries
      if (!r.readback) { expect(st.id).toBe('symptoms'); s = skip(s, st); } else s = confirm(r.session);
    }
    expect(n).toBeLessThan(10);
    expect(() => applyAnswer(startCheckin({ ...paati(), meds: [] }, [], NOW), { id: 'done', kind: 'free' }, 'xyz', NOW)).not.toThrow();
  });
});

describe('sugar only for diabetics, unless volunteered', () => {
  const htnOnly = (): Profile => ({ ...paati(), conditions: ['hypertension'], meds: [AMLONG] });
  it('skips the sugar step for a non-diabetic', () => {
    const s = confirm(answer(startCheckin(htnOnly(), [], NOW), '140 by 85').session);
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm1' });
  });
  it('records a volunteered sugar for a non-diabetic', () => {
    const r = answer(startCheckin(htnOnly(), [], NOW), 'BP 140 by 85, sugar 250 saapta apram');
    expect(r.session.checkin.sugar).toEqual({ mgdl: 250, kind: 'post_meal' });
  });
});

describe('a low sugar asks about symptoms before medicines', () => {
  it('sugar under 70 → symptoms next (hypo with confusion or fainting is an emergency, SPEC §6)', () => {
    let s = confirm(answer(startCheckin(paati(), [], NOW), '140 by 85').session);
    s = confirm(answer(s, 'sugar 62 fasting').session);
    expect(nextStep(s)).toEqual({ id: 'symptoms', kind: 'free' });
    s = confirm(answer(s, 'onnum illa').session);
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm1' });
  });
  it('sugar 70 or more keeps the usual order', () => {
    let s = confirm(answer(startCheckin(paati(), [], NOW), '140 by 85').session);
    s = confirm(answer(s, 'sugar 70 fasting').session);
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm1' });
  });
});

describe('medicines: one by one (≤3) or together (>3)', () => {
  const four: Med[] = [
    AMLONG,
    { id: 'm2', raw: 'Telma 40', generic: 'telmisartan', forCondition: 'hypertension' },
    { id: 'm3', raw: 'Glycomet 500', generic: 'metformin', forCondition: 'diabetes' },
    { id: 'm4', raw: 'Amaryl 1', generic: 'glimepiride', forCondition: 'diabetes' },
  ];
  const many = (): Profile => ({ ...paati(), meds: four });
  const atMeds = (p: Profile) => {
    let s = startCheckin(p, [], NOW);
    s = confirm(answer(s, '150 by 90').session);
    return confirm(answer(s, '150 fasting').session);
  };
  it('asks all medicines together when there are more than 3', () => {
    const s = atMeds(many());
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno' });
    const r = answer(s, 'ellaa maathiraiyum pottachu');
    expect(r.readback).toEqual({ kind: 'meds_all', taken: true });
    expect(r.session.checkin.medsTaken).toEqual({ m1: true, m2: true, m3: true, m4: true });
    expect(nextStep(confirm(r.session))).toEqual({ id: 'symptoms', kind: 'free' });
  });
  it('splits a mixed answer by medicine group', () => {
    const r = answer(atMeds(many()), 'BP maathirai pottachu, sugar maathirai podala');
    expect(r.session.checkin.medsTaken).toEqual({ m1: true, m2: true, m3: false, m4: false });
  });
  it('skips the medicine step entirely when there are no medicines', () => {
    const s = atMeds({ ...paati(), meds: [] });
    expect(nextStep(s)).toEqual({ id: 'symptoms', kind: 'free' });
  });
});

describe('reject, skip, don\'t know, nothing understood', () => {
  it('reject restores the exact state before the last answer', () => {
    const s0 = confirm(answer(startCheckin(paati(), [], NOW), '150 by 90').session);
    const r = answer(s0, 'sugar 250 saapta apram, BP maathirai podala');
    expect(r.session.checkin.sugar).toBeDefined();
    const back = reject(r.session);
    expect(back).toEqual(s0);
    expect(nextStep(back)).toEqual({ id: 'sugar', kind: 'number' });
  });
  it('reject with nothing pending is a no-op', () => {
    const s = startCheckin(paati(), [], NOW);
    expect(reject(s)).toEqual(s);
  });
  it('recomputes triage on every answer, and reject undoes it', () => {
    const s0 = startCheckin(paati(), [], NOW);
    const r = answer(s0, '185 by 112');
    expect(r.session.checkin.triage.level).toBe('check_today');
    expect(reject(r.session).checkin.triage.level).toBe('logged');
  });
  it('skip moves on; skipping one medicine keeps the next', () => {
    let s = startCheckin(paati(), [], NOW);
    s = skip(s, nextStep(s)!);
    expect(nextStep(s)).toEqual({ id: 'sugar', kind: 'number' });
    s = skip(s, nextStep(s)!);
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm1' });
    s = skip(s, nextStep(s)!);
    expect(nextStep(s)).toEqual({ id: 'meds', kind: 'yesno', medId: 'm2' });
    s = skip(s, nextStep(s)!);
    expect(nextStep(s)).toEqual({ id: 'symptoms', kind: 'free' });
    s = skip(s, nextStep(s)!);
    expect(nextStep(s)).toBeNull();
  });
  it('"don\'t know" skips the step with no read-back', () => {
    const s = startCheckin(paati(), [], NOW);
    const r = answer(s, 'theriyala');
    expect(r.readback).toBeNull();
    expect(r.session.skipped).toEqual(['bp']);
    expect(nextStep(r.session)).toEqual({ id: 'sugar', kind: 'number' });
  });
  it('"no" at the BP step (did not measure) skips it', () => {
    const r = answer(startCheckin(paati(), [], NOW), 'illa, paakala');
    expect(r.session.skipped).toContain('bp');
  });
  it('nothing understood returns the same session and a null read-back', () => {
    const s = startCheckin(paati(), [], NOW);
    const r = answer(s, 'hmm');
    expect(r.readback).toBeNull();
    expect(r.session).toEqual(s);
    expect(nextStep(r.session)).toEqual({ id: 'bp', kind: 'number' });
  });
  it('an empty symptom answer ("nothing") is accepted', () => {
    let s = startCheckin({ ...paati(), conditions: [], meds: [] }, [], NOW);
    s = confirm(answer(s, '130 by 80').session);
    const r = answer(s, 'onnum illa');
    expect(r.readback).toEqual({ kind: 'symptoms', present: [], denied: [] });
    expect(nextStep(confirm(r.session))).toBeNull();
  });
});

describe('onboarding (SPEC §4)', () => {
  it('Tamil: conditions and meds in one answer, then family, then age/sex', () => {
    let s = startOnboarding(newProfile('ta', NOW));
    expect(s.mode).toBe('onboard');
    expect(nextStep(s)).toEqual({ id: 'onb_conditions', kind: 'free' });

    let r = answer(s, 'sugar irukku, BP irukku, Amlong 5 um Glycomet 500 um saapduren');
    expect(r.readback?.kind).toBe('conditions');
    expect([...r.session.profile.conditions].sort()).toEqual(['diabetes', 'hypertension']);
    expect(r.session.profile.meds.map((m) => m.generic)).toEqual(['amlodipine', 'metformin']);
    expect(r.session.profile.meds.map((m) => m.id)).toEqual(['m1', 'm2']);
    s = confirm(r.session);

    expect(nextStep(s)).toEqual({ id: 'onb_family', kind: 'free' });
    r = answer(s, 'en paiyan Karthik, nine eight seven six five four three two one zero');
    expect(r.readback).toEqual({ kind: 'phone', phone: '9876543210', name: 'Karthik' });
    s = confirm(r.session);
    expect(JSON.stringify(s.checkin.utterances)).not.toMatch(/nine eight|9876/);

    expect(nextStep(s)).toEqual({ id: 'onb_age_sex', kind: 'free' });
    r = answer(s, 'enakku 72 vayasu, naan pombala');
    expect(r.readback).toEqual({ kind: 'age_sex', age: 72, sex: 'female' });
    s = finish(confirm(r.session), NOW);
    expect(nextStep(s)).toBeNull();
    expect(s.profile).toMatchObject({ lang: 'ta', age: 72, sex: 'female', familyPhone: '9876543210', familyName: 'Karthik' });
  });

  it('Hindi: medicines asked when not volunteered; "no family number" skips', () => {
    let s = startOnboarding(newProfile('hi', NOW));
    let r = answer(s, 'mujhe sugar aur BP hai');
    expect(r.readback).toEqual({ kind: 'conditions', conditions: expect.arrayContaining(['diabetes', 'hypertension']), none: false });
    s = confirm(r.session);
    expect(nextStep(s)).toEqual({ id: 'onb_meds', kind: 'free' });
    r = answer(s, 'Telma 40 aur Glycomet');
    expect(r.readback?.kind).toBe('med_list');
    expect(r.session.profile.meds.map((m) => m.generic)).toEqual(['telmisartan', 'metformin']);
    s = confirm(r.session);
    r = answer(s, 'nahi');
    expect(r.session.skipped).toContain('onb_family');
    s = r.session;
    expect(nextStep(s)).toEqual({ id: 'onb_age_sex', kind: 'free' });
  });

  it('"no conditions" and "no medicines" are answers, not re-asks', () => {
    let s = startOnboarding(newProfile('en', NOW));
    let r = answer(s, 'nothing, no problems');
    expect(r.readback).toEqual({ kind: 'conditions', conditions: [], none: true });
    s = confirm(r.session);
    r = answer(s, 'no medicines');
    expect(r.readback).toEqual({ kind: 'med_list', meds: [], none: true });
    expect(nextStep(confirm(r.session))).toEqual({ id: 'onb_family', kind: 'free' });
  });

  it('onb_lang (a tap or a spoken language name) sets the language', () => {
    const s = startOnboarding(newProfile('en', NOW));
    const r = applyAnswer(s, { id: 'onb_lang', kind: 'choice' }, 'தமிழ்', NOW);
    expect(r.session.profile.lang).toBe('ta');
    expect(applyAnswer(s, { id: 'onb_lang', kind: 'choice' }, 'hi', NOW).session.profile.lang).toBe('hi');
  });
});
