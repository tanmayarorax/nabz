// Safety loop round 3: each block names the finding it covers. Utterances are driven through the real engine.
import { describe, it, expect } from 'vitest';
import { newProfile, startCheckin, nextStep, applyAnswer, confirm, skip, finish } from '../src/checkin';
import { extractSymptoms } from '../src/symptoms';
import { assess } from '../src/flags';
import { parseSugar } from '../src/parse';
import type { BP, Checkin, Lang, Profile, Sugar } from '../src/types';

const NOW = new Date(2026, 10, 24, 7, 30);
const prof = (lang: Lang): Profile => ({ ...newProfile(lang, NOW), age: 70, sex: 'female', conditions: ['hypertension', 'diabetes'], meds: [] });

/** Answer every step in order (unlisted steps: "don't know"), confirm each read-back, finish. */
function run(lang: Lang, answers: Partial<Record<string, string>>): Checkin {
  let s = startCheckin(prof(lang), [], NOW);
  for (let i = 0; i < 12; i++) {
    const st = nextStep(s);
    if (!st) break;
    const r = applyAnswer(s, st, answers[st.id] ?? "don't know", NOW);
    s = r.session === s ? skip(s, st) : r.readback ? confirm(r.session) : r.session;
  }
  return finish(s, NOW).checkin;
}
const OK = { bp: '130 by 80', sugar: 'sugar 120' };
const present = (text: string, lang: Lang) => extractSymptoms(text, lang).filter((h) => !h.negated).map((h) => h.id);
const tri = (text: string, lang: Lang, extra: { bp?: BP; sugar?: Sugar } = {}) =>
  assess({ ...extra, symptoms: extractSymptoms(text, lang), profile: prof(lang), history: [], medsTaken: {}, today: '2026-11-24' });
const level = (text: string, lang: Lang, extra: { bp?: BP; sugar?: Sugar } = {}) => tri(text, lang, extra).level;
const ids = (text: string, lang: Lang, extra: { bp?: BP; sugar?: Sugar } = {}) => tri(text, lang, extra).flags.map((f) => f.id);
const flagIds = (c: Checkin) => c.triage.flags.map((f) => f.id);
const HI_BP = { bp: { sys: 200, dia: 120 } };
const BP190 = { bp: { sys: 190, dia: 100 } };
const BP150 = { bp: { sys: 150, dia: 90 } };
const S60 = { sugar: { mgdl: 60, kind: 'random' as const } };
const S62 = { sugar: { mgdl: 62, kind: 'random' as const } };
type X = { bp?: BP; sugar?: Sugar };

describe('#1 a trailing negator about someone or something else does not deny the danger sign', () => {
  it.each([
    ['hi', 'papa behosh ho gaye ambulance nahi aayi', {}, 'unconscious'],
    ['hi', 'mummy ko daura pada ghar pe koi nahi', {}, 'seizure'],
    ['ta', 'amma ku valippu vandhuchu yaarum illa', {}, 'seizure'],
    ['ta', 'ratha vaanthi eduthaanga yaarum veetla illa', {}, 'vomit_blood'],
    ['hi', 'khoon ki ulti hui doctor nahi mile', {}, 'vomit_blood'],
    ['hi', 'seene mein dard hua dawai nahi li', HI_BP, 'bp_crisis_symptomatic'],
    ['hi', 'सीने में दर्द हुआ दवाई नहीं ली', HI_BP, 'bp_crisis_symptomatic'],
    ['ta', 'moochu vaangudhu inhaler illa', HI_BP, 'bp_crisis_symptomatic'],
    ['hi', 'seene mein dard pasina aa raha dawai nahi li', {}, 'chest_pain_plus'],
    ['ta', 'mayakkam pottu vizhundhutaanga saapadu edukkala', S60, 'hypo_symptomatic'],
    ['hi', 'papa ulta pulta bol rahe khana nahi khaya', S60, 'hypo_symptomatic'],
  ] as [Lang, string, X, string][])('%s %s', (lang, t, extra, flag) => {
    expect(ids(t, lang, extra)).toContain(flag);
    expect(level(t, lang, extra)).toBe('emergency');
  });
  it.each([['ta', 'nenju vali onnum illa'], ['hi', 'chest pain to nahi hai'], ['hi', 'seene mein dard bilkul nahi hai'], ['hi', 'seene mein dard zara bhi nahi']] as [Lang, string][])(
    'a real denial stays denied: %s %s', (lang, t) => expect(present(t, lang)).not.toContain('chest_pain'));
});

describe('#2 a reassurance tail does not deny the symptom', () => {
  it.each([
    ['hi', 'papa behosh hain koi baat nahi', {}, 'unconscious'],
    ['hi', 'thoda sa seene mein dard koi baat nahi', HI_BP, 'bp_crisis_symptomatic'],
    ['ta', 'konjam nenju vali paravaayilla', HI_BP, 'bp_crisis_symptomatic'],
    ['hi', 'seene mein dard pasina bhi aa raha koi baat nahi', {}, 'chest_pain_plus'],
    ['hi', 'सीने में दर्द और पसीना कोई बात नहीं', {}, 'chest_pain_plus'],
    ['hi', 'seene mein dard aur pasina fikar ki baat nahi', {}, 'chest_pain_plus'],
    ['hi', 'seene mein dard aur pasina ghabrane ki baat nahi', {}, 'chest_pain_plus'],
    ['hi', 'seene mein dard aur pasina zyada kuch nahi', {}, 'chest_pain_plus'],
    ['ta', 'nenju vali vervai paravaayilla', {}, 'chest_pain_plus'],
    ['ta', 'nenju vali vervai parvaillai', {}, 'chest_pain_plus'],
    ['ta', 'நெஞ்சு வலி வியர்வை பரவாயில்ல', {}, 'chest_pain_plus'],
    ['ta', 'nenju vali vervai onnum aagala', {}, 'chest_pain_plus'],
    ['ta', 'konjam kuzhappama irukkanga paravaayilla', S60, 'hypo_symptomatic'],
  ] as [Lang, string, X, string][])('%s %s', (lang, t, extra, flag) => {
    expect(ids(t, lang, extra)).toContain(flag);
    expect(level(t, lang, extra)).toBe('emergency');
  });
  it('"koi baat nahi chest pain nahi hai" keeps chest pain denied', () => expect(present('koi baat nahi chest pain nahi hai', 'hi')).not.toContain('chest_pain'));
});

describe('#3 clipped Tamil, ordinal and reversed BP shapes still reach triage', () => {
  it.each([
    ['ta', 'mel 200 keezh 120', 'nenju vali'], ['ta', 'mel 200 keel 120', 'nenju vali'], ['en', 'first 200 second 120', 'chest pain'],
    ['hi', 'pehla number 200 doosra 120', 'seene mein dard'], ['en', 'BP 2 0 0 by 1 2 0', 'chest pain'],
  ] as [Lang, string, string][])('%s %s + %s -> EMERGENCY', (lang, bp, symptoms) => {
    const c = run(lang, { ...OK, bp, symptoms });
    expect(c.bp).toMatchObject({ sys: 200, dia: 120 });
    expect(flagIds(c)).toContain('bp_crisis_symptomatic');
  });
  // reversed order stays no BP (parse.test: "90 by 180" is implausible), but the larger number reaches the systolic rules
  it.each([['en', 'its 120 by 200', 'chest pain'], ['en', 'BP 120 200', 'chest pain']] as [Lang, string, string][])('%s %s + %s -> systolic 200 -> EMERGENCY', (lang, bp, symptoms) => {
    const c = run(lang, { ...OK, bp, symptoms });
    expect(flagIds(c)).toContain('bp_crisis_symptomatic');
  });
  it('a normal BP still reads the same', () => expect(run('en', { ...OK, symptoms: 'nothing' }).bp).toMatchObject({ sys: 130, dia: 80 }));
});

describe('#4 "talking irrelevant" and "does not know who people are" are confusion', () => {
  it.each([
    ['en', 'she is talking irrelevant', S60, 'hypo_symptomatic'], ['ta', 'irrelevant ah pesuraanga', S60, 'hypo_symptomatic'],
    ['hi', 'irrelevant baatein kar rahi hai', S60, 'hypo_symptomatic'], ['hi', 'papa irrelevant baat kar rahe hain', HI_BP, 'bp_crisis_symptomatic'],
    ['ta', 'amma irrelevant ah pesuraanga', HI_BP, 'bp_crisis_symptomatic'], ['ta', 'amma ku edhuvum puriyala yaaru nu theriyala', HI_BP, 'bp_crisis_symptomatic'],
    ['hi', 'mujhe pehchaan nahi rahe', HI_BP, 'bp_crisis_symptomatic'], ['en', 'she is not recognising us', S60, 'hypo_symptomatic'],
  ] as [Lang, string, X, string][])('%s %s', (lang, t, extra, flag) => {
    expect(present(t, lang)).toContain('confusion');
    expect(ids(t, lang, extra)).toContain(flag);
  });
});

describe('#5 more danger-sign words', () => {
  it.each([
    ['ta', 'appa ku nenaivu illa', 'unconscious'], ['ta', 'appa mayakkama kedakkaar ennanu theriyala', 'unconscious'],
    ['ta', 'idadhu kaal izhukkudhu nadakka mudiyala', 'stroke_sign'], ['ta', 'idhayam valikkudhu vervai', 'chest_pain_plus'],
    ['hi', 'seene mein dard baayi baah tak', 'chest_pain_plus'],
  ] as [Lang, string, string][])('%s %s', (lang, t, flag) => {
    expect(ids(t, lang)).toContain(flag);
    expect(level(t, lang)).toBe('emergency');
  });
  it('dum phool raha hai at 200/120 -> bp_crisis_symptomatic', () => expect(ids('dum phool raha hai', 'hi', HI_BP)).toContain('bp_crisis_symptomatic'));
  it('"seene mein dard hai, bahar nahi gaye" is not arm pain', () => expect(present('seene mein dard hai, bahar nahi gaye', 'hi')).not.toContain('arm_jaw_pain'));
});

describe('#6 a spoken decimal mmol reading', () => {
  it.each(['sugar is 2 point 5', 'sugar 2 point 8'])('%s -> hypo_severe', (sugar) => {
    const c = run('en', { ...OK, sugar, symptoms: 'nothing' });
    expect(c.sugar?.mgdl).toBeLessThan(54);
    expect(flagIds(c)).toContain('hypo_severe');
  });
  it('"sugar is 2 point 5" is 45 mg/dL', () => expect(parseSugar('sugar is 2 point 5')?.mgdl).toBe(45));
  it('"sugar 120" stays 120', () => expect(parseSugar('sugar 120')?.mgdl).toBe(120));
});

describe('#7 a symptom list closed by one collective denial denies every item', () => {
  it.each([
    ['en', 'chest pain, sweating, breathlessness? none of these'], ['en', 'chest pain or sweating or breathlessness, none of that'],
    ['en', 'chest pain and sweating, nothing of that sort'], ['hi', 'seene mein dard, pasina, saans - inme se kuch nahi'],
    ['hi', 'seene mein dard ya pasina, aisa kuch nahi hai'], ['hi', 'सीने में दर्द, पसीना, सांस फूलना - ऐसा कुछ नहीं'],
    ['ta', 'nenju vali, vervai, moochu thinaral - ethuvum illa'], ['ta', 'nenju vali, moochu thinaral, vervai - adhellam onnum illa'],
    ['ta', 'நெஞ்சு வலி, வியர்வை - அதெல்லாம் ஒண்ணும் இல்ல'],
  ] as [Lang, string][])('%s %s -> LOGGED', (lang, symptoms) => {
    const c = run(lang, { ...OK, symptoms });
    expect(c.triage.level).toBe('logged');
  });
  it('bare "none" keeps today\'s conservative reading (only the last item denied)', () => {
    expect(run('en', { ...OK, symptoms: 'chest pain, sweating, none' }).triage.level).toBe('check_today');
  });
  it('a present marker keeps the symptom: "chest pain hai, pasina, aisa kuch nahi"', () => {
    expect(present('seene mein dard hai, pasina, aisa kuch nahi', 'hi')).toContain('chest_pain');
  });
  it('a never-before clause keeps the symptoms: "aisa seene mein dard pehle kabhi nahi, aisa kuch nahi"', () => {
    expect(present('pehle kabhi seene mein dard aur pasina, aisa kuch nahi hua', 'hi')).toContain('chest_pain');
  });
});

describe('#8 a medicine dose in the sugar answer is not the reading', () => {
  it.each([
    ['en', 'sugar 110, took metformin 500'], ['en', 'metformin 500 taken, sugar 110'], ['hi', 'sugar 110, glycomet 500 li'], ['hi', 'sugar 110, 500 wali goli li'],
    ['ta', 'sugar 110, 1000 mg metformin'], ['ta', 'sugar 112, metformin 500 pottachu'], ['en', 'sugar 110, glimepiride 2 and metformin 1000'],
  ] as [Lang, string][])('%s %s', (lang, sugar) => {
    const c = run(lang, { ...OK, sugar, symptoms: 'nothing' });
    expect(c.sugar?.mgdl).toBeLessThan(120);
    expect(c.triage.level).toBe('logged');
  });
  it.each([['en', 'vomited once in the morning', 'sugar 110, took metformin 500'], ['hi', 'ek baar ulti hui', 'sugar 110, glycomet 500 li']] as [Lang, string, string][])(
    '%s dose + "%s" is not hyper_crisis', (lang, symptoms, sugar) => {
      const c = run(lang, { ...OK, sugar, symptoms });
      expect(flagIds(c)).not.toContain('hyper_crisis');
      expect(c.triage.level).not.toBe('emergency');
    });
  it('"sugar 250, 40 units insulin" -> 250', () => expect(run('en', { ...OK, sugar: 'sugar 250, 40 units insulin', symptoms: 'nothing' }).sugar?.mgdl).toBe(250));
  it('"insulin ke baad sugar 45" -> 45', () => expect(run('hi', { ...OK, sugar: 'insulin ke baad sugar 45', symptoms: 'kuch nahi' }).sugar?.mgdl).toBe(45));
  it('"sugar 110 mg" keeps 110', () => expect(run('en', { ...OK, sugar: 'sugar 110 mg', symptoms: 'nothing' }).sugar?.mgdl).toBe(110));
  it('"after food 250 mg, fasting 110 mg" keeps the 250 (mg with no drug name is mg/dL)', () => expect(run('en', { ...OK, sugar: 'after food 250 mg, fasting 110 mg', symptoms: 'nothing' }).sugar?.mgdl).toBe(250));
  it('"sugar 250, 40 units" is not a sugar of 40', () => expect(run('en', { ...OK, sugar: 'sugar 250, 40 units', symptoms: 'nothing' }).sugar?.mgdl).toBe(250));
});

describe('#9 an old reading said with today\'s does not replace it', () => {
  it.each([
    ['en', '130 by 80, last month it was 190 by 120', 'nothing'], ['en', '130 by 80, last month it was 190 by 120', 'eyes bit blurry today'],
    ['hi', '130 by 80, pichhle mahine 190 by 120 tha', 'thoda dhundhla dikh raha'], ['ta', '130 by 80, pona maasam 190 by 120', 'kannu konjam mangala'],
  ] as [Lang, string, string][])('%s BP "%s" + "%s"', (lang, bp, symptoms) => {
    const c = run(lang, { ...OK, bp, symptoms });
    expect(c.bp).toMatchObject({ sys: 130, dia: 80 });
    expect(c.triage.level).not.toBe('emergency');
    expect(flagIds(c)).not.toContain('bp_severe');
  });
  it.each([['110, last week it was 320', 'nothing'], ['110, last week it was 450', 'vomited once after breakfast']])('sugar "%s" + "%s"', (sugar, symptoms) => {
    const c = run('en', { ...OK, sugar, symptoms });
    expect(c.sugar?.mgdl).toBe(110);
    expect(flagIds(c)).not.toContain('hyper');
    expect(flagIds(c)).not.toContain('hyper_crisis');
  });
  it('two same-day readings still keep the worse one', () => expect(run('en', { ...OK, bp: 'morning 150 by 90 evening 200 by 120', symptoms: 'nothing' }).bp).toMatchObject({ sys: 200, dia: 120 }));
});

describe('#10 red vomit with a named red food or drink is plain vomiting', () => {
  it.each([
    ['hi', 'chukandar khaya tha, ulti hui laal rang ki'], ['hi', 'tamatar ka soup piya tha, ulti laal thi'], ['hi', 'rooh afza piya, ulti mein laal'],
    ['hi', 'paan khaya tha, ulti laal thi'], ['ta', 'beetroot saapten, vaanthi sivappa irundhuchu'], ['ta', 'thakkali rasam saapten, sivappa vaanthi'],
    ['en', 'vomit was red from the cough syrup'], ['en', 'threw up red jelly at the party'],
  ] as [Lang, string][])('%s %s', (lang, symptoms) => {
    expect(present(symptoms, lang)).not.toContain('vomit_blood');
    expect(run(lang, { ...OK, symptoms }).triage.level).not.toBe('emergency');
  });
  it.each([['hi', 'chukandar khaya tha, ulti mein khoon aaya'], ['hi', 'ulti mein laal laal aaya']] as [Lang, string][])('%s %s stays vomit_blood', (lang, t) => {
    expect(present(t, lang)).toContain('vomit_blood');
  });
});

describe('#11 figurative "paralysed" is not a stroke', () => {
  it.each(['I was paralysed with fear', 'I feel paralysed by all these hospital forms', 'the traffic paralysed the whole city today', 'the strike paralysed the bank, so pension late'])('%s', (symptoms) => {
    expect(run('en', { ...OK, symptoms }).triage.level).toBe('logged');
  });
  it.each(['paralysed on one side', 'my left side is paralysed', 'she is paralysed'])('%s still fires', (t) => expect(ids(t, 'en')).toContain('stroke_sign'));
});

describe('#12 figurative "no words" is not slurred speech', () => {
  it.each([['en', "I can't find the words to thank you"], ['en', "I can't find words to describe the wedding"], ['hi', 'shukriya ke liye shabd nahi mil rahe'], ['ta', 'enakku vaarthaiye varala, avlo sandhosham']] as [Lang, string][])(
    '%s %s', (lang, symptoms) => expect(run(lang, { ...OK, symptoms }).triage.level).toBe('logged'));
  it.each([['en', "I can't find my words, speech is coming out wrong"], ['hi', 'bolte waqt shabd nahi mil rahe']] as [Lang, string][])('%s %s still fires', (lang, t) => {
    expect(ids(t, lang)).toContain('stroke_sign');
  });
});

describe('#13 figurative "can\'t see why / the point / myself"', () => {
  it.each(["can't see why the sugar is high", "I can't see the point of the new tablet", "I can't see myself walking 5 km a day"])('%s', (symptoms) => {
    expect(run('en', { ...OK, symptoms }).triage.level).toBe('logged');
  });
  it("\"I can't see from my left eye\" still fires", () => expect(ids("I can't see from my left eye", 'en')).toContain('stroke_sign'));
});

describe('#14 a numb or weak arm with a plain local cause is not a stroke', () => {
  it.each([['en', 'my right arm is numb from the BP cuff'], ['en', 'my left hand is weak after the injection yesterday']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(ids(t, lang)).not.toContain('stroke_sign');
    expect(level(t, lang)).not.toBe('emergency');
  });
  it('"right hand is weak since the fracture last year" is local, not past_stroke', () => {
    const p = present('right hand is weak since the fracture last year', 'en');
    expect(p).not.toContain('past_stroke');
    expect(p).toContain('one_side_weakness_local');
  });
  it('"ek haath mein kamzori hai fracture ke baad se" stays one_side_weakness_local', () => expect(present('ek haath mein kamzori hai fracture ke baad se', 'hi')).toContain('one_side_weakness_local'));
  it('a sudden weakness after an injection still fires', () => expect(ids('suddenly my left hand is weak after the injection', 'en')).toContain('stroke_sign'));
});

describe('#15 Hindi "nai" / "nehi" negators', () => {
  it.each([
    ['seene mein dard nai hai', BP190], ['seene mein dard nai', {}], ['seene mein dard nehi hai', {}], ['chakkar nai aa raha, seene mein dard bhi nai', {}],
    ['saans phoolti nai hai', BP190], ['behosh nai hui', S62],
  ] as [string, X][])('%s', (t, extra) => {
    expect(level(t, 'hi', extra)).not.toBe('emergency');
    expect(present(t, 'hi')).toEqual([]);
  });
  it('"seene mein dard hai, nai dawai li" keeps chest pain', () => expect(present('seene mein dard nai dawai li', 'hi')).toContain('chest_pain'));
});

describe('#16 a named cataract is not a stroke', () => {
  it.each(['cannot see well with the left eye because of cataract', 'left eye cataract, cannot see well for months, operation next week'])('%s', (t) => {
    expect(ids(t, 'en')).not.toContain('stroke_sign');
    expect(present(t, 'en')).toContain('blurred_vision');
  });
  it('cataract with blurry vision at 190 stays bp_crisis_symptomatic (blurred vision is a BP warning)', () => {
    expect(ids('cataract in both eyes, vision is blurry, surgery planned', 'en', BP190)).toContain('bp_crisis_symptomatic');
  });
  it('a sudden loss with cataract still fires', () => expect(ids('suddenly cannot see with the left eye, I have cataract', 'en')).toContain('stroke_sign'));
});

describe('#17 "heart attack" in a negative test or a prevention reason', () => {
  it.each([['en', 'troponin test for heart attack came negative'], ['en', 'ECG for heart attack was normal'], ['hi', 'heart attack ka test negative aaya'], ['ta', 'heart attack test normal-a vandhuchu'], ['en', 'I take ecosprin to prevent heart attack']] as [Lang, string][])(
    '%s %s', (lang, t) => {
      expect(present(t, lang)).not.toContain('chest_pain');
      expect(level(t, lang, BP190)).not.toBe('emergency');
    });
  it('"heart attack aaya" still fires', () => expect(present('papa ko heart attack aaya', 'hi')).toContain('chest_pain'));
});

describe('#18 negated intensity on a headache', () => {
  it.each(['the headache is not that severe', 'headache, but not the worst ever, mild'])('%s', (t) => {
    expect(present(t, 'en')).not.toContain('severe_headache');
    expect(level(t, 'en', BP190)).not.toBe('emergency');
  });
  it.each(['never had a headache like this', 'worst headache ever'])('%s stays severe', (t) => expect(present(t, 'en')).toContain('severe_headache'));
});

describe('#19 Tamil "thaangala" (cannot bear it)', () => {
  it('nenju vali thaangala, vervai kottudhu -> chest_pain_plus', () => expect(ids('nenju vali thaangala, vervai kottudhu', 'ta', BP150)).toContain('chest_pain_plus'));
  it.each(['நெஞ்சு வலி தாங்கல', 'nenju vali thaangalai'])('%s -> chest pain present', (t) => expect(present(t, 'ta')).toContain('chest_pain'));
  it.each(['thalai vali thaangala', 'தலை வலி தாங்கல'])('%s at 200/120 -> bp_crisis_symptomatic', (t) => {
    expect(present(t, 'ta')).toContain('severe_headache');
    expect(ids(t, 'ta', HI_BP)).toContain('bp_crisis_symptomatic');
  });
});

describe('#20 English chest pain with a location word', () => {
  it.each([
    ['pain in the middle of my chest and sweating', 'chest_pain_plus'], ['pain in the center of my chest', 'red_flag_symptom'], ['pain at the centre of chest', 'red_flag_symptom'],
    ['pain on the left side of my chest', 'red_flag_symptom'], ['pain in my left chest', 'red_flag_symptom'], ['pain in the left side of the chest going to the arm', 'chest_pain_plus'],
    ['heavy feeling in the chest, sweating', 'chest_pain_plus'], ['weight on my chest', 'red_flag_symptom'], ['chest area pain', 'red_flag_symptom'], ['pain behind the breastbone', 'red_flag_symptom'],
  ])('%s -> %s', (t, flag) => {
    expect(present(t, 'en')).toContain('chest_pain');
    expect(ids(t, 'en')).toContain(flag);
  });
});

describe('#21 Hindi and Tamil chest pain by its place', () => {
  it.each([
    ['hi', 'dil ke paas dard aur pasina', 'chest_pain_plus'], ['hi', 'दिल के पास दर्द', 'red_flag_symptom'], ['hi', 'dil wali jagah dard ho raha', 'red_flag_symptom'],
    ['hi', 'dil ki jagah dard', 'red_flag_symptom'], ['hi', 'seene mein jalan aur bhaaripan, pasina', 'chest_pain_plus'], ['ta', 'nenju naduvula vali, vervai', 'chest_pain_plus'],
    ['ta', 'நெஞ்சு நடுவுல வலி', 'red_flag_symptom'], ['ta', 'heart pakkam vali, vervai kottudhu', 'chest_pain_plus'], ['ta', 'ஹார்ட் பக்கம் வலி', 'red_flag_symptom'],
    ['ta', 'nenja amukkudhu, vervai', 'chest_pain_plus'], ['ta', 'nenju amukkudhu', 'red_flag_symptom'], ['ta', 'நெஞ்சை அமுக்குது', 'red_flag_symptom'],
  ] as [Lang, string, string][])('%s %s -> %s', (lang, t, flag) => {
    expect(present(t, lang)).toContain('chest_pain');
    expect(ids(t, lang)).toContain(flag);
  });
});

describe('#22 sight has gone', () => {
  it.each([['ta', 'kannu paarvai poiduchu'], ['ta', 'பார்வை போயிடுச்சு'], ['ta', 'kannu theriyama pochu'], ['en', 'vision went black in one eye']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(ids(t, lang, BP150)).toContain('stroke_sign');
  });
});

describe('#23 Tamil "ninaivu pochu" (has lost consciousness)', () => {
  it.each(['ninaivu pochu', 'ninaivu poiduchu', 'நினைவு போச்சு', 'நினைவு போயிடுச்சு'])('%s', (t) => {
    expect(present(t, 'ta')).toContain('unconscious');
    expect(level(t, 'ta')).toBe('emergency');
  });
  it('"ninaivu pogala" is not unconscious', () => expect(present('ninaivu pogala', 'ta')).not.toContain('unconscious'));
});

describe('#24 bare seizure phrasings', () => {
  it.each([['hi', 'daura pad gaya'], ['hi', 'दौरा पड़ गया'], ['en', 'he is having a fit'], ['en', 'he is fitting']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('seizure');
    expect(level(t, lang)).toBe('emergency');
  });
  it.each([['en', 'fitting'], ['en', 'denture fitting was done'], ['en', 'the new shoe is fitting well'], ['hi', 'hansi ka daura pad gaya'], ['en', 'he is having a fit of coughing'], ['hi', 'papa ko dil ka daura pad gaya']] as [Lang, string][])(
    '%s %s is not a seizure', (lang, t) => expect(present(t, lang)).not.toContain('seizure'));
});

describe('#25 Tamil breath blocked / iraippu', () => {
  it.each([['ta', 'moochu adaikkudhu'], ['ta', 'மூச்சு அடைக்குது'], ['ta', 'swasam adaikkudhu'], ['ta', 'iraippu irukku'], ['ta', 'moochu iraippu'], ['ta', 'mooch iraikkudhu'], ['ta', 'இரைப்பு'], ['en', 'huffing and puffing']] as [Lang, string][])(
    '%s %s', (lang, t) => {
      expect(ids(t, lang, HI_BP)).toContain('bp_crisis_symptomatic');
      expect(ids(t, lang)).toContain('red_flag_symptom');
    });
  it('"mookku adaikkudhu" (blocked nose) is not breathless', () => expect(present('mookku adaikkudhu', 'ta')).not.toContain('breathless'));
});

describe('#26 severe-headache idioms', () => {
  it.each([
    ['ta', 'thalai vali porukka mudiyala'], ['ta', 'தலை வலி பொறுக்க முடியல'], ['ta', 'thalai vali thaangamudiyala'], ['ta', 'thalai vali uyir pogudhu'], ['ta', 'thala pilakkudhu'],
    ['ta', 'தலை பிளக்குது'], ['hi', 'sar dard se pagal ho raha'], ['hi', 'zindagi ka sabse bura sar dard'], ['hi', 'zindagi mein aisa sar dard nahi hua'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('severe_headache');
    expect(ids(t, lang, HI_BP)).toContain('bp_crisis_symptomatic');
  });
});

describe('#27 romanised Tamil face droop', () => {
  it.each(['vaai konaiduchu', 'mugam konaiduchu', 'mugam konidichu', 'vaai konudhu'])('%s', (t) => expect(ids(t, 'ta')).toContain('stroke_sign'));
});

describe('#28 plain-word confusion', () => {
  it.each([['hi', 'hosh hawas mein nahi'], ['hi', 'ajeeb harkatein kar rahe'], ['ta', 'avanga theliva illa'], ['ta', 'theliva illama pesuraanga'], ['en', 'acting strange'], ['en', 'acting weird and sweating']] as [Lang, string][])(
    '%s %s at sugar 60', (lang, t) => expect(ids(t, lang, S60)).toContain('hypo_symptomatic'));
  it('"hosh hawas mein hai" is not confusion', () => expect(present('hosh hawas mein hai', 'hi')).not.toContain('confusion'));
});

describe('#29 Hindi respectful-plural fall', () => {
  it.each(['gir gaye', 'gir gaye the', 'gir pade', 'गिर पड़े', 'achanak gir pade'])('%s', (t) => expect(present(t, 'hi')).toContain('fall'));
});

describe('#30 blood in stool is detected', () => {
  it.each([['hi', 'tatti mein khoon'], ['hi', 'pakhane mein khoon'], ['hi', 'kaala kaala dast'], ['ta', 'motion kaapi colour'], ['en', 'bleeding from back passage'], ['hi', 'kaali potty aa rahi']] as [Lang, string][])(
    '%s %s', (lang, t) => expect(present(t, lang)).toContain('black_stool'));
});
