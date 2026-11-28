// Regression tests for the round-1 engine review: each block names the finding it covers.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { newProfile, startCheckin, nextStep, applyAnswer, confirm, skip, finish } from '../src/checkin';
import { parseBP, parseSugar, parseYesNo, parseNumber } from '../src/parse';
import { extractSymptoms } from '../src/symptoms';
import { assess } from '../src/flags';
import { familyMessage } from '../src/summary';
import { loadProfile, loadHistory } from '../src/history';
import { SYMPTOMS } from '../src/lexicon';
import type { BP, Checkin, Lang, Level, Profile, Sugar } from '../src/types';

const NOW = new Date(2026, 10, 24, 7, 30);
const prof = (lang: Lang): Profile => ({ ...newProfile(lang, NOW), age: 70, sex: 'female', conditions: ['hypertension', 'diabetes'] });

/** Answer every step in order (unlisted steps: "don't know"), confirm each read-back, finish. */
function run(lang: Lang, answers: Partial<Record<string, string>>): Checkin {
  let s = startCheckin(prof(lang), [], NOW);
  for (let i = 0; i < 12; i++) {
    const st = nextStep(s);
    if (!st) break;
    const r = applyAnswer(s, st, answers[st.id] ?? "don't know", NOW);
    s = r.session === s ? skip(s, st) : confirm(r.session);
  }
  return finish(s, NOW).checkin;
}
const present = (text: string, lang: Lang) => extractSymptoms(text, lang).filter((h) => !h.negated).map((h) => h.id);
const levelOf = (text: string, lang: Lang, bp?: BP, sugar?: Sugar): Level =>
  assess({ bp, sugar, symptoms: extractSymptoms(text, lang), profile: prof(lang), history: [], medsTaken: {}, today: '2026-11-24' }).level;
const BP_OK: BP = { sys: 140, dia: 85 };
const SUGAR_OK: Sugar = { mgdl: 130, kind: 'fasting' };

describe('#1 a BP answer that also names a fasting sugar keeps both readings', () => {
  it.each<[Lang, string, number, Level]>([
    ['en', 'BP 150 by 95, fasting sugar 45', 45, 'emergency'],
    ['en', 'BP 150 by 95, fasting sugar 320', 320, 'check_today'],
    ['hi', 'BP 150 by 95, khali pet sugar 48', 48, 'emergency'],
    ['ta', 'BP 150 by 95, verum vayithula sugar 45', 45, 'emergency'],
  ])('[%s] %s', (lang, text, mg, level) => {
    const c = run(lang, { bp: text });
    expect(c.bp).toEqual({ sys: 150, dia: 95 });
    expect(c.sugar?.mgdl).toBe(mg);
    expect(c.sugar?.kind).toBe('fasting');
    expect(c.triage.level).toBe(level);
  });
  it('parseBP keeps the pair; "210 fasting" after a pair is still sugar', () => {
    expect(parseBP('BP 150 by 95, fasting sugar 320')).toEqual({ sys: 150, dia: 95 });
    expect(parseBP('150 by 90, 210 fasting')).toEqual({ sys: 150, dia: 90 });
    expect(run('en', { bp: '150 by 90, 210 fasting' }).sugar).toEqual({ mgdl: 210, kind: 'fasting' });
  });
});

describe('#2 chest pain / breathlessness phrasings', () => {
  it.each<[Lang, string, string[]]>([
    ['hi', 'seene mein bhaari pan aur pasina', ['chest_pain', 'sweating']],
    ['en', 'pressure on my chest and i am sweating', ['chest_pain', 'sweating']],
    ['en', 'chest feels tight, cant catch breath', ['chest_pain', 'breathless']],
    ['hi', 'saans nahi le pa raha, seene mein jakdan', ['breathless', 'chest_pain']],
    ['ta', 'mooch vida mudiyala, nenju adaikkudhu', ['breathless', 'chest_pain']],
    ['ta', 'swasam vaangudhu, nenju vali', ['breathless', 'chest_pain']],
  ])('[%s] %s', (lang, text, ids) => {
    expect(present(text, lang)).toEqual(expect.arrayContaining(ids));
    expect(levelOf(text, lang, BP_OK, SUGAR_OK)).toBe('emergency');
  });
});

describe('#3 #12 #18 stroke signs in everyday words', () => {
  it.each<[Lang, string]>([
    ['en', 'cant move my right arm'], ['en', 'my left arm is weak'], ['en', 'left hand is not working'], ['en', 'I cant lift my right arm'],
    ['hi', 'ek taraf ka haath pair kaam nahi kar raha'], ['hi', 'daayan haath aur pair kaam nahi kar rahe'],
    ['hi', 'awaaz saaf nahi aa rahi'], ['hi', 'baat karte hue zubaan atak rahi hai'],
    ['hi', 'दाएँ हाथ पैर में कमज़ोरी है'], ['hi', 'daayen haath pair mein kamzori'], ['hi', 'आधे शरीर में कमज़ोरी'], ['hi', 'बाएँ तरफ़ कमज़ोरी'],
    ['hi', 'एक साइड का हाथ पैर काम नहीं कर रहा'],
    ['ta', 'mugam oru pakkam konalaa irukku'], ['ta', 'வாய் ஒரு பக்கம் போயிடுச்சு'], ['ta', 'pechu sariya varala'], ['ta', 'பேச்சு சரியா வரல'],
    ['ta', 'vaai kularuthu'], ['ta', 'kai kaal oru pakkam izhukkudhu'], ['ta', 'valadhu kai kaal varala'],
    ['ta', 'இடது கை கால் மரத்துப் போச்சு'], ['ta', 'வலது பக்கம் கை கால் வரல'], ['ta', 'ஒரு பக்கம் கை கால் தளர்ந்து போச்சு'],
    ['ta', 'இடது கை பலம் இல்ல'], ['ta', 'இடது கை பலம் இல்லை'], ['ta', 'pechu sariya varalai'],
  ])('[%s] %s -> EMERGENCY', (lang, text) => {
    expect(levelOf(text, lang, { sys: 150, dia: 90 })).toBe('emergency');
    expect(run(lang, { bp: '140 by 85', sugar: '130', symptoms: text }).triage.flags.map((f) => f.id)).toContain('stroke_sign');
  });
  it('does not over-call', () => {
    expect(present('dimaag kaam nahi kar raha', 'hi')).not.toContain('one_side_weakness');
    expect(extractSymptoms('दाएँ हाथ पैर में कमज़ोरी नहीं है', 'hi').filter((h) => !h.negated)).toEqual([]);
    expect(present('कमज़ोरी', 'hi')).toEqual(['weakness']);
    expect(present('கால் மரத்துப் போச்சு', 'ta')).toEqual(['numbness_feet']);
    expect(present('दाएं हाथ में दर्द', 'hi')).toEqual(['arm_jaw_pain']);
  });
});

describe('#4 caregiver reports of unresponsiveness / fainting', () => {
  it.each<[Lang, string]>([
    ['ta', 'amma ezhundhirikkala, pesala'], ['ta', 'pesa maatraanga, kann thirakkala'], ['en', 'not opening eyes'],
    ['ta', 'amma mayangi vizhundhutaanga, ezhundhirikka maatraanga'], ['ta', 'அம்மா எழுந்திரிக்கல'], ['ta', 'கண் திறக்கல'],
  ])('[%s] %s -> unconscious', (lang, text) => {
    expect(present(text, lang)).toContain('unconscious');
    expect(levelOf(text, lang, BP_OK, SUGAR_OK)).toBe('emergency');
  });
  it('a bare "pesala" is not unconscious', () => expect(present('pesala', 'ta')).not.toContain('unconscious'));
  it('sugar 62 + "mayakkam vandhu vizhundhutten" is a symptomatic hypo', () => {
    expect(present('mayakkam vandhu vizhundhutten', 'ta')).toContain('fainting');
    expect(levelOf('mayakkam vandhu vizhundhutten', 'ta', BP_OK, { mgdl: 62, kind: 'random' })).toBe('emergency');
  });
});

describe('#5 #19 Hindi "very strong headache" in natural word order', () => {
  it.each<[Lang, string]>([
    ['hi', 'sir mein bahut tez dard hai'], ['hi', 'sar dard bahut zyada hai'], ['hi', 'sar mein bahut dard hai, sahan nahi ho raha'],
    ['hi', 'sar mein bahut tez dard hai'], ['hi', 'सिर में बहुत तेज़ दर्द है'], ['hi', 'bahut sar dard'],
    ['hi', 'sar me bahut zor se dard'], ['hi', 'सिर में बहुत ज़ोर से दर्द'], ['en', 'my head is pounding really bad'],
  ])('[%s] %s', (lang, text) => {
    expect(present(text, lang)).toContain('severe_headache');
    expect(levelOf(text, lang, { sys: 190, dia: 125 })).toBe('emergency');
    expect(levelOf(text, lang, { sys: 190, dia: 100 })).toBe('emergency');
  });
});

describe('#6 negation in both directions', () => {
  it('"was not there, now it is" re-affirms chest pain', () => {
    expect(present('seene mein dard nahi tha, ab ho raha hai, pasina bhi', 'hi')).toEqual(expect.arrayContaining(['chest_pain', 'sweating']));
    expect(levelOf('seene mein dard nahi tha, ab ho raha hai, pasina bhi', 'hi', BP_OK)).toBe('emergency');
    expect(present("chest pain wasn't there, now it is", 'en')).toContain('chest_pain');
    expect(present('thalai vali illa, ippo irukku', 'ta')).toContain('headache');
    expect(present('thalai vali irundhuchu, ippo illa', 'ta')).not.toContain('headache');
  });
  it('quantity negations mean present-but-mild', () => {
    expect(present('not much chest pain, sweating', 'en')).toEqual(expect.arrayContaining(['chest_pain', 'sweating']));
    expect(levelOf('not much chest pain, sweating', 'en', BP_OK)).toBe('emergency');
    expect(present('sir dard zyada nahi hai', 'hi')).toContain('headache');
    expect(present('thalai vali romba illa', 'ta')).toContain('headache');
    expect(present('no chest pain', 'en')).toEqual([]);
  });
  it('Hindi "na X, na Y" denies both', () => {
    expect(present('na sir dard, na seene mein dard', 'hi')).toEqual([]);
    expect(present('na sir dard hai na seene mein dard', 'hi')).toEqual([]);
    expect(levelOf('na sir dard, na seene mein dard', 'hi', { sys: 185, dia: 95 })).toBe('check_today');
    expect(present('sir dard hai na', 'hi')).toContain('headache');
  });
});

describe('#7 fasting + post-meal pair keeps the dangerous value with its own kind', () => {
  it.each<[string, Sugar, Level]>([
    ['fasting 95, after food 320', { mgdl: 320, kind: 'post_meal' }, 'check_today'],
    ['PP 200, fasting 45', { mgdl: 45, kind: 'fasting' }, 'emergency'],
    ['sugar 95 khane ke baad 320', { mgdl: 320, kind: 'post_meal' }, 'check_today'],
  ])('%s', (text, sugar, level) => {
    const c = run('hi', { bp: '140 by 85', sugar: text });
    expect(c.sugar).toEqual(sugar);
    expect(c.triage.level).toBe(level);
  });
});

describe('#8 coffee-ground / black vomit is vomiting blood', () => {
  it.each<[Lang, string]>([['en', 'vomit looks like coffee grounds'], ['en', 'black vomit'], ['hi', 'kaali ulti hui'], ['hi', 'काली उल्टी'], ['ta', 'karuppa vaanthi'], ['ta', 'கருப்பு வாந்தி']])(
    '[%s] %s', (lang, text) => {
      expect(present(text, lang)).toContain('vomit_blood');
      expect(levelOf(text, lang, BP_OK)).toBe('emergency');
    });
});

describe('#9 extreme sugars can be entered', () => {
  it('accepts 10-1000 mg/dL', () => {
    expect(parseSugar('sugar 750')).toEqual({ mgdl: 750, kind: 'random' });
    expect(parseSugar('sugar 15')).toEqual({ mgdl: 15, kind: 'random' });
    expect(parseSugar('sugar 1200')).toBeUndefined();
    expect(parseSugar('sugar 5')).toBeUndefined();
  });
});

describe('#10 digits mixed with "hundred"', () => {
  it.each<[string, number]>([['3 hundred 50', 350], ['4 hundred 50', 450], ['2 sau 10', 210], ['ek sau 50', 150], ['2 sau', 200]])(
    '%s', (text, n) => expect(parseNumber(text)).toBe(n));
  it('feeds the verdict', () => {
    expect(parseSugar('sugar 3 hundred 50')?.mgdl).toBe(350);
    expect(run('en', { bp: '140 by 85', sugar: 'sugar 4 hundred 50', symptoms: 'vomiting' }).triage.flags.map((f) => f.id)).toContain('hyper_crisis');
  });
});

describe('#11 "ulti seedhi baatein" is confusion, not vomiting', () => {
  it.each([['ulti seedhi baatein kar rahe hain'], ['उल्टी सीधी बातें कर रहे हैं'], ['ulta seedha bol rahe']])('%s', (text) => {
    expect(present(text, 'hi')).toEqual(['confusion']);
    expect(levelOf(text, 'hi', BP_OK, { mgdl: 60, kind: 'random' })).toBe('emergency');
  });
});

describe('#13 #14 Tamil / Hindi labels are nouns and match what was said', () => {
  const native = (id: string, l: Lang) => SYMPTOMS.find((s) => s.id === id)?.native?.[l];
  it('uses noun labels in Tamil', () => {
    expect(native('breathless', 'ta')).toBe('மூச்சுத் திணறல்');
    expect(native('fainting', 'ta')).toBe('மயங்கி விழுதல்');
    expect(native('fall', 'ta')).toBe('கீழே விழுதல்');
    expect(native('loss_of_appetite', 'ta')).toBe('பசியின்மை');
    expect(native('sleep_problem', 'ta')).toBe('தூக்கமின்மை');
  });
  it('black stool label names both', () => {
    expect(native('black_stool', 'hi')).toBe('काला मल / मल में खून');
    expect(native('black_stool', 'ta')).toBe('கருப்பு மலம் / மலத்தில் ரத்தம்');
    expect(present('கருப்பா மலம் போகுது', 'ta')).toEqual(['black_stool']);
  });
});

describe('#15 family header with sex unknown', () => {
  it.each<[Lang, string]>([['ta', 'உங்க அம்மா/அப்பா'], ['hi', 'आपके माता/पिता']])('%s', (lang, who) => {
    const c = run(lang, { bp: '140 by 85', sugar: '130' });
    const p = { ...prof(lang), sex: undefined };
    expect(familyMessage(p, c, lang).split('\n')[0]).toContain(`Nabz · ${who}`);
  });
});

describe('#16 corrupt or old-schema storage never reaches the app', () => {
  class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }
  let ls: Mem;
  beforeEach(() => { ls = new Mem(); vi.stubGlobal('localStorage', ls); });
  afterEach(() => vi.unstubAllGlobals());
  const good = { ...prof('ta'), meds: [{ id: 'm1', raw: 'Amlong 5' }] };
  it('drops a profile with an unknown language or bad meds', () => {
    ls.setItem('nabz.profile', JSON.stringify(good));
    expect(loadProfile()).toEqual(good);
    for (const bad of [{ ...good, lang: 'xx' }, { ...good, meds: [null] }, { ...good, meds: [{ id: 'm1' }] }, { ...good, meds: [{ raw: 'x' }] }]) {
      ls.setItem('nabz.profile', JSON.stringify(bad));
      expect(loadProfile()).toBeNull();
    }
  });
  it('drops half-written check-ins', () => {
    const ok = { v: 1, date: '2026-11-22', at: 'x', medsTaken: {}, symptoms: [], utterances: [], triage: { level: 'logged', flags: [] }, done: true };
    const bad = [
      { v: 1, date: '2026-11-21', medsTaken: {} },
      { ...ok, date: '2026-11-20', symptoms: undefined },
      { ...ok, date: '2026-11-19', utterances: 'x' },
      { ...ok, date: '2026-11-18', triage: null },
      { ...ok, date: '2026-11-17', triage: { level: 'logged' } },
      { ...ok, date: '2026-11-16', medsTaken: null },
      { ...ok, date: '2026-11-15', medsTaken: [] },
    ];
    ls.setItem('nabz.history', JSON.stringify([ok, ...bad]));
    expect(loadHistory().map((c) => c.date)).toEqual(['2026-11-22']);
  });
});

describe('#17 "no" with the honorific ji', () => {
  it.each<[string, 'yes' | 'no']>([
    ['nahi ji', 'no'], ['नहीं जी', 'no'], ['illa ji', 'no'], ['no ji', 'no'], ['na ji', 'no'], ['nahi, bhool gaya ji', 'no'],
    ['ji', 'yes'], ['जी', 'yes'], ['haan ji', 'yes'], ['जी हां', 'yes'], ['nahi ji, le li', 'yes'],
  ])('%s -> %s', (text, want) => expect(parseYesNo(text)).toBe(want));
});

describe('#20 Hinglish "aur" / "slash" between BP numbers', () => {
  it.each([['160 aur 95', 160, 95], ['BP 150 aur 90 hai', 150, 90], ['ek sau saath aur nabbe', 160, 90], ['150 slash 90', 150, 90], ['160 और 95', 160, 95]])(
    '%s', (text, sys, dia) => expect(parseBP(text as string)).toEqual({ sys, dia }));
});
