import { describe, expect, it } from 'vitest';
import type { Checkin, Profile, SymptomHit } from '../src/types';
import {
  adherenceHtml, bpChartSvg, esc, flagsHtml, lastDays, plainEnglish, queueAdd, queueList, queueRemove, queueRename,
  saidPanelHtml, strikeFillers, sugarChartSvg, symptomDaysHtml,
} from '../src/doctor';

const profile: Profile = {
  v: 1, lang: 'ta', age: 72, sex: 'female', conditions: ['hypertension', 'diabetes'], createdAt: '2026-10-01T00:00:00Z',
  meds: [
    { id: 'm1', raw: 'amlong 5', generic: 'amlodipine', strength: '5 mg', drugClass: 'calcium channel blocker' },
    { id: 'm2', raw: 'glycomet 500', generic: 'metformin', strength: '500 mg' },
  ],
};
const hit = (id: string, en: string, negated = false, source: 'rules' | 'ai' = 'rules'): SymptomHit =>
  ({ id, en, family: 'neuro', span: id, negated, source });
const day = (date: string, o: Partial<Checkin> = {}): Checkin => ({
  v: 1, date, at: `${date}T08:00:00`, medsTaken: { m1: true, m2: true }, symptoms: [], utterances: [],
  triage: { level: 'logged', flags: [] }, done: true, ...o,
});
const history: Checkin[] = [
  day('2026-11-01', { bp: { sys: 150, dia: 92 }, sugar: { mgdl: 160, kind: 'fasting' } }),
  day('2026-11-02', { bp: { sys: 184, dia: 112 }, sugar: { mgdl: 66, kind: 'post_meal' }, medsTaken: { m1: true, m2: false } }),
  day('2026-11-05', {
    bp: { sys: 190, dia: 100 },
    symptoms: [hit('dizziness', 'Dizziness'), hit('chest_pain', 'Chest pain', true)],
    utterances: [{ step: 'symptoms', raw: 'Um adhu vandhu thalai suththudhu, nenju vali illa', at: '' }],
    triage: { level: 'check_today', flags: [{ id: 'bp_high', level: 'check_today', en: 'BP ≥180/110 without symptoms', because: ['bp>=180/110'] }] },
  }),
];

describe('esc and strikeFillers (payload text is untrusted)', () => {
  it('escapes markup', () => {
    expect(esc('<img src=x onerror=alert(1)>"&\'')).toBe('&lt;img src=x onerror=alert(1)&gt;&quot;&amp;&#39;');
  });
  it('wraps each removed filler in order, whole words only, and escapes the rest', () => {
    const html = strikeFillers('Um adhu vandhu thalai <b>suththudhu</b> um', ['um', 'adhu vandhu', 'um']);
    expect(html).toBe('<s class="filler">Um</s> <s class="filler">adhu vandhu</s> thalai &lt;b&gt;suththudhu&lt;/b&gt; <s class="filler">um</s>');
    expect(strikeFillers('umbrella', ['um'])).toBe('umbrella');
    expect(strikeFillers('மாத்திரை அது வந்து போட்டேன்', ['அது வந்து'])).toBe('மாத்திரை <s class="filler">அது வந்து</s> போட்டேன்');
    expect(strikeFillers('nothing here', ['matlab'])).toBe('nothing here');
  });
});

describe('plainEnglish (deterministic doctor English when no AI cleanEn)', () => {
  it('states readings, present and denied symptoms, missed medicines; never a verdict word', () => {
    const t = plainEnglish(day('2026-11-05', {
      bp: { sys: 180, dia: 90, pulse: 82 }, sugar: { mgdl: 210, kind: 'fasting' },
      symptoms: [hit('dizziness', 'Dizziness'), hit('headache', 'Headache', false, 'ai'), hit('chest_pain', 'Chest pain', true)],
      medsTaken: { m1: true, m2: false },
    }), profile);
    expect(t).toBe('BP 180/90, pulse 82. Fasting sugar 210 mg/dL. Reports dizziness, headache (AI). Denies chest pain. Missed metformin.');
    expect(t).not.toMatch(/\b(safe|normal|fine)\b/i);
  });
  it('all medicines taken, and an empty day', () => {
    expect(plainEnglish(day('2026-11-01'), profile)).toBe('Took all medicines.');
    expect(plainEnglish(day('2026-11-01', { medsTaken: {} }), profile)).toBe('Check-in logged.');
  });
});

describe('lastDays', () => {
  it('returns a 30-day window ending at the latest check-in, gaps included', () => {
    const d = lastDays(history, 30);
    expect(d).toHaveLength(30);
    expect(d[29].date).toBe('2026-11-05');
    expect(d[0].date).toBe('2026-10-07');
    expect(d.filter((x) => x.c).length).toBe(3);
    expect(d.find((x) => x.date === '2026-11-03')?.c).toBeUndefined();
  });
  it('crosses month and year boundaries', () => {
    const d = lastDays([day('2027-01-02')], 5);
    expect(d.map((x) => x.date)).toEqual(['2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
  it('empty history gives an empty window', () => expect(lastDays([], 30)).toEqual([]));
});

describe('charts', () => {
  const days = lastDays(history, 30);
  it('BP chart draws the 140/90 and 180/110 guides and marks every high day', () => {
    const svg = bpChartSvg(days, 720, 220);
    for (const g of [90, 110, 140, 180]) expect(svg).toContain(`data-guide="${g}"`);
    expect(svg.match(/class="hi"/g)?.length).toBe(2); // 184/112 and 190/100
    expect(svg).toContain('viewBox="0 0 720 220"');
    expect(svg).not.toContain('NaN');
  });
  it('sugar chart separates fasting and post-meal and marks lows', () => {
    const svg = sugarChartSvg(days, 720, 180);
    expect(svg.match(/class="dot fasting"/g)?.length).toBe(1);
    expect(svg.match(/class="dot post_meal"/g)?.length).toBe(1);
    expect(svg.match(/class="lo"/g)?.length).toBe(1);
    expect(svg).toContain('data-guide="70"');
    expect(svg).not.toContain('NaN');
  });
  it('charts with no readings say so instead of drawing empty axes', () => {
    const empty = lastDays([day('2026-11-05')], 30);
    expect(bpChartSvg(empty, 720, 220)).toContain('No BP readings');
    expect(sugarChartSvg(empty, 720, 180)).toContain('No sugar readings');
  });
});

describe('lists', () => {
  const days = lastDays(history, 30);
  it('adherence shows brand → generic with taken / missed / no-data cells', () => {
    const html = adherenceHtml(profile, days, { m1: 1, m2: 0.67 });
    expect(html).toContain('amlong 5');
    expect(html).toContain('amlodipine');
    expect(html).toContain('67%');
    expect(html.match(/class="cell miss"/g)?.length).toBe(1);
    expect(html.match(/class="cell taken"/g)?.length).toBe(5);
    expect(html.match(/class="cell none"/g)?.length).toBe(54);
  });
  it('symptom days list present symptoms with their dates, never denied ones', () => {
    const html = symptomDaysHtml(days);
    expect(html).toContain('Dizziness');
    expect(html).toContain('5 Nov');
    expect(html).not.toContain('Chest pain');
  });
  it('flags list dated rule flags and trend flags', () => {
    const html = flagsHtml(days, [{ id: 'adherence_low', en: 'Adherence below 80%: metformin', since: '2026-11-02' }]);
    expect(html).toContain('5 Nov');
    expect(html).toContain('BP ≥180/110 without symptoms');
    expect(html).toContain('Adherence below 80%');
  });
  it('empty lists say what is absent', () => {
    const quiet = lastDays([day('2026-11-05')], 30);
    expect(symptomDaysHtml(quiet)).toContain('No symptoms reported');
    expect(flagsHtml(quiet, [])).toContain('No flags');
  });
});

describe('said panel', () => {
  it('pairs the raw words (fillers struck) with clean English; cleanEn wins when present and is labelled AI', () => {
    const days = lastDays(history, 30);
    const strip = (t: string) => ({ clean: t.replace(/^Um adhu vandhu /, ''), removed: t.startsWith('Um') ? ['Um', 'adhu vandhu'] : [] });
    const html = saidPanelHtml(days, profile, strip);
    expect(html).toContain('<s class="filler">Um</s>');
    expect(html).toContain('Reports dizziness. Denies chest pain.');
    expect(html).toContain('2 fillers removed');
    const withAi = lastDays([{ ...history[2], cleanEn: 'Dizzy since morning. <i>No</i> chest pain.' }], 30);
    const h2 = saidPanelHtml(withAi, profile, strip);
    expect(h2).toContain('Dizzy since morning. &lt;i&gt;No&lt;/i&gt; chest pain.');
    expect(h2).toContain('AI');
  });
  it('a stripFillers failure still shows the raw words', () => {
    const html = saidPanelHtml(lastDays(history, 30), profile, () => { throw new Error('TODO'); });
    expect(html).toContain('thalai suththudhu');
  });
});

describe('doctor queue (localStorage list)', () => {
  const mem = (): Storage => {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, get length() { return m.size; } };
  };
  it('adds, dedupes by payload, renames, removes; newest first', () => {
    const s = mem();
    queueAdd({ payload: 'AAA', summary: '72F · HTN', lastDate: '2026-11-05' }, s, new Date('2026-11-06T10:00:00Z'));
    queueAdd({ payload: 'BBB', summary: '60M · T2DM', lastDate: '2026-11-04' }, s, new Date('2026-11-06T11:00:00Z'));
    queueAdd({ payload: 'AAA', summary: '72F · HTN', lastDate: '2026-11-05' }, s, new Date('2026-11-06T12:00:00Z'));
    const l = queueList(s);
    expect(l.map((x) => x.payload)).toEqual(['AAA', 'BBB']);
    queueRename(l[0].id, 'Bed 4', s);
    expect(queueList(s)[0].label).toBe('Bed 4');
    queueRemove(l[1].id, s);
    expect(queueList(s)).toHaveLength(1);
  });
  it('corrupt storage reads as an empty queue', () => {
    const s = mem();
    s.setItem('nabz.doctorQueue', '{not json');
    expect(queueList(s)).toEqual([]);
    s.setItem('nabz.doctorQueue', '[{"bogus":1}]');
    expect(queueList(s)).toEqual([]);
  });
});
