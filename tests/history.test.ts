import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadProfile, saveProfile, loadHistory, saveCheckin, clearAll, stats, seedDemo, ymd, addDays } from '../src/history';
import type { Checkin, Profile, SymptomHit } from '../src/types';

const NOW = new Date(2026, 10, 24, 9, 0); // local, 24 Nov 2026
const TODAY = '2026-11-24';

class MemStorage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

const profile: Profile = {
  v: 1, lang: 'ta', name: 'Meenakshi', age: 72, sex: 'female', conditions: ['hypertension', 'diabetes'],
  meds: [{ id: 'm1', raw: 'Amlong 5', generic: 'amlodipine' }, { id: 'm2', raw: 'Glycomet 500', generic: 'metformin' }],
  createdAt: '2026-10-01T00:00:00.000Z',
};

const hit = (id: string, negated = false): SymptomHit => ({ id, en: id, family: 'general', span: id, negated, source: 'rules' });
function mk(date: string, o: Partial<Checkin> = {}): Checkin {
  return { v: 1, date, at: `${date}T02:00:00.000Z`, medsTaken: {}, symptoms: [], utterances: [], triage: { level: 'logged', flags: [] }, done: true, ...o };
}

describe('date helpers', () => {
  it('ymd is the local calendar date; addDays crosses months and years', () => {
    expect(ymd(NOW)).toBe(TODAY);
    expect(addDays('2026-11-24', -30)).toBe('2026-10-25');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });
});

describe('storage', () => {
  let ls: MemStorage;
  beforeEach(() => { ls = new MemStorage(); vi.stubGlobal('localStorage', ls); });
  afterEach(() => vi.unstubAllGlobals());

  it('round-trips the profile; empty or corrupt storage gives null', () => {
    expect(loadProfile()).toBeNull();
    saveProfile(profile);
    expect(loadProfile()).toEqual(profile);
    ls.setItem('nabz.profile', '{not json');
    expect(loadProfile()).toBeNull();
    ls.setItem('nabz.profile', JSON.stringify({ v: 2 }));
    expect(loadProfile()).toBeNull();
  });

  it('upserts one check-in per day, keeps date order, drops corrupt entries', () => {
    saveCheckin(mk('2026-11-22', { bp: { sys: 150, dia: 90 } }));
    saveCheckin(mk('2026-11-20'));
    saveCheckin(mk('2026-11-22', { bp: { sys: 160, dia: 95 } }));
    const h = loadHistory();
    expect(h.map((c) => c.date)).toEqual(['2026-11-20', '2026-11-22']);
    expect(h[1].bp?.sys).toBe(160);
    ls.setItem('nabz.history', JSON.stringify([mk('2026-11-01'), { junk: true }, null]));
    expect(loadHistory().map((c) => c.date)).toEqual(['2026-11-01']);
    ls.setItem('nabz.history', 'garbage');
    expect(loadHistory()).toEqual([]);
  });

  it('keeps only the last 180 days', () => {
    for (let i = 0; i < 200; i++) saveCheckin(mk(addDays(TODAY, -i)));
    const h = loadHistory();
    expect(h.length).toBe(180);
    expect(h[0].date).toBe(addDays(TODAY, -179));
    expect(h[h.length - 1].date).toBe(TODAY);
  });

  it('clearAll removes only Nabz keys', () => {
    ls.setItem('other', 'x');
    saveProfile(profile); saveCheckin(mk(TODAY));
    clearAll();
    expect(loadProfile()).toBeNull();
    expect(loadHistory()).toEqual([]);
    expect(ls.getItem('other')).toBe('x');
  });
});

describe('storage outside a browser', () => {
  it('is a quiet no-op when localStorage is missing or throws', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadProfile()).toBeNull();
    expect(loadHistory()).toEqual([]);
    expect(() => { saveProfile(profile); saveCheckin(mk(TODAY)); clearAll(); }).not.toThrow();
    vi.stubGlobal('localStorage', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('denied'); } });
    expect(loadProfile()).toBeNull();
    expect(() => saveCheckin(mk(TODAY))).not.toThrow();
    vi.unstubAllGlobals();
  });
});

describe('stats', () => {
  const h: Checkin[] = [
    mk(addDays(TODAY, -40), { bp: { sys: 200, dia: 120 } }), // outside the 30-day window
    mk(addDays(TODAY, -20), { bp: { sys: 140, dia: 90 }, sugar: { mgdl: 140, kind: 'fasting' }, medsTaken: { m1: true, m2: false }, symptoms: [hit('dizziness')] }),
    mk(addDays(TODAY, -6), { bp: { sys: 182, dia: 100 }, sugar: { mgdl: 65, kind: 'random' }, medsTaken: { m1: true, m2: true }, symptoms: [hit('headache', true)] }),
    mk(addDays(TODAY, -2), { bp: { sys: 150, dia: 112 }, sugar: { mgdl: 160, kind: 'fasting' }, medsTaken: { m1: false }, symptoms: [hit('dizziness'), hit('headache')] }),
    mk(addDays(TODAY, -1), { sugar: { mgdl: 250, kind: 'post_meal' }, medsTaken: { m1: true, m2: true } }),
    mk(TODAY, { bp: { sys: 161, dia: 95 } }),
  ];
  const s = stats(h, profile, 30, NOW);

  it('averages, high readings, sugar by kind, hypos', () => {
    expect(s.checkins).toBe(5);
    expect(s.days).toBe(21); // first check-in in the window to today, inclusive
    expect(s.bpAvg).toEqual({ sys: 158, dia: 99 }); // (140+182+150+161)/4=158.25, (90+100+112+95)/4=99.25
    expect(s.bpAvg7).toEqual({ sys: 164, dia: 102 }); // (182+150+161)/3=164.3, (100+112+95)/3=102.3
    expect(s.bpHighCount).toBe(2); // 182/100 and 150/112
    expect(s.sugarAvgFasting).toBe(150);
    expect(s.sugarAvgPost).toBe(250);
    expect(s.hypoCount).toBe(1);
  });
  it('adherence counts only days the medicine was answered; symptom days count present only', () => {
    expect(s.adherence.m1).toBeCloseTo(3 / 4);
    expect(s.adherence.m2).toBeCloseTo(2 / 3);
    expect(s.symptomDays).toEqual({ dizziness: 2, headache: 1 });
  });
  it('streak: consecutive days ending today, or yesterday if today is not done yet', () => {
    expect(s.streak).toBe(3); // -2, -1, today
    expect(stats(h.slice(0, -1), profile, 30, NOW).streak).toBe(2);
    expect(stats(h.slice(0, 3), profile, 30, NOW).streak).toBe(0);
  });
  it('has trend flags from the rules engine and handles an empty history', () => {
    expect(Array.isArray(s.trendFlags)).toBe(true);
    const e = stats([], profile, 30, NOW);
    expect(e).toMatchObject({ days: 0, checkins: 0, streak: 0, bpHighCount: 0, hypoCount: 0, adherence: {}, symptomDays: {} });
    expect(e.bpAvg).toBeUndefined();
  });
});

describe('seedDemo', () => {
  const YESTERDAY = addDays(TODAY, -1);
  for (const lang of ['ta', 'hi', 'en'] as const) {
    describe(lang, () => {
      const { profile: p, history } = seedDemo(lang, NOW);
      const st = stats(history, p, 30, new Date(2026, 10, 23, 9)); // window = exactly the 30 seeded days

      it('is 30 consecutive finished days ending yesterday', () => {
        expect(history.length).toBe(30);
        expect(history[0].date).toBe(addDays(YESTERDAY, -29));
        expect(history[29].date).toBe(YESTERDAY);
        history.forEach((c, i) => { expect(c.date).toBe(addDays(history[0].date, i)); expect(c.done).toBe(true); });
        expect(p.lang).toBe(lang);
        expect(p.conditions).toEqual(['hypertension', 'diabetes']);
        expect(p.meds.length).toBe(2);
      });
      it('tells the SPEC story: 4 readings ≥180/110, rising BP, FBS 130–220, adherence ~83% / ~70%, 2 dizzy days, 1 headache day', () => {
        expect(st.bpHighCount).toBe(4);
        const ordinary = history.filter((c) => c.bp && c.bp.sys < 180 && c.bp.dia < 110);
        expect(ordinary.length).toBe(26);
        for (const c of ordinary) {
          expect(c.bp!.sys).toBeGreaterThanOrEqual(140); expect(c.bp!.sys).toBeLessThanOrEqual(165);
          expect(c.bp!.dia).toBeGreaterThanOrEqual(85); expect(c.bp!.dia).toBeLessThanOrEqual(98);
        }
        expect(history.slice(20).filter((c) => c.bp!.sys >= 180).length).toBeGreaterThanOrEqual(3); // the trend sits in the last 10 days
        expect(st.bpAvg7!.sys).toBeGreaterThanOrEqual(st.bpAvg!.sys + 5);
        for (const c of history) { expect(c.sugar?.kind).toBe('fasting'); expect(c.sugar!.mgdl).toBeGreaterThanOrEqual(130); expect(c.sugar!.mgdl).toBeLessThanOrEqual(220); }
        expect(st.adherence[p.meds[0].id]).toBeCloseTo(25 / 30, 2);
        expect(st.adherence[p.meds[1].id]).toBeCloseTo(21 / 30, 2);
        expect(st.symptomDays.dizziness).toBe(2);
        expect(st.symptomDays.headache).toBe(1);
        expect(Object.keys(st.symptomDays).sort()).toEqual(['dizziness', 'headache']);
      });
      it('triages each day with the rules: high days are never just logged; no 3-day missed-meds run', () => {
        for (const c of history.filter((x) => x.bp!.sys >= 180)) expect(c.triage.level).not.toBe('logged');
        expect(history.some((c) => c.triage.flags.some((f) => f.id.startsWith('missed')))).toBe(false);
      });
      it('carries raw utterances whose numbers match the readings', () => {
        const withUtt = history.filter((c) => c.utterances.length);
        expect(withUtt.length).toBeGreaterThanOrEqual(6);
        for (const c of withUtt) {
          const bpU = c.utterances.find((u) => u.step === 'bp');
          if (bpU) { expect(bpU.raw).toContain(String(c.bp!.sys)); expect(bpU.raw).toContain(String(c.bp!.dia)); }
          const sU = c.utterances.find((u) => u.step === 'sugar');
          if (sU) expect(sU.raw).toContain(String(c.sugar!.mgdl));
        }
        for (const c of history.filter((x) => x.symptoms.some((h) => !h.negated))) expect(c.utterances.some((u) => u.step === 'symptoms')).toBe(true);
      });
      it('is deterministic for a date, varies across dates, and never touches storage', () => {
        const ls = new MemStorage(); vi.stubGlobal('localStorage', ls);
        expect(seedDemo(lang, NOW)).toEqual(seedDemo(lang, new Date(2026, 10, 24, 22, 0)));
        expect(ls.length).toBe(0);
        vi.unstubAllGlobals();
        const other = seedDemo(lang, new Date(2026, 11, 2, 9));
        expect(other.history.map((c) => c.bp!.sys)).not.toEqual(history.map((c) => c.bp!.sys));
        expect(stats(other.history, other.profile, 30, new Date(2026, 11, 1, 9)).bpHighCount).toBe(4);
      });
    });
  }
  it('Tamil story is Meenakshi Paati with Tamil-script and Tanglish speech; Hindi is Ramesh ji, 66', () => {
    const ta = seedDemo('ta', NOW);
    expect(ta.profile).toMatchObject({ name: 'Meenakshi', age: 72, sex: 'female', familyName: 'Karthik' });
    expect(ta.profile.meds.map((m) => m.generic)).toEqual(['amlodipine', 'metformin']);
    const said = ta.history.flatMap((c) => c.utterances.map((u) => u.raw)).join(' ');
    expect(said).toMatch(/[஀-௿]/);
    expect(said).toMatch(/\b(adhu vandhu|konjam|irukku)\b/);
    const hi = seedDemo('hi', NOW);
    expect(hi.profile).toMatchObject({ name: 'Ramesh', age: 66, sex: 'male', lang: 'hi' });
    expect(hi.history.flatMap((c) => c.utterances.map((u) => u.raw)).join(' ')).toMatch(/[ऀ-ॿ]/);
  });
});
