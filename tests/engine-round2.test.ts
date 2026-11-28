// Regression tests for the round-2 engine review: each block names the finding it covers.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { newProfile, startCheckin, startOnboarding, nextStep, applyAnswer, confirm, skip, finish } from '../src/checkin';
import { parseBP, parseNumber, parseSugar, isDontKnow, parseYesNo } from '../src/parse';
import { parseMeds } from '../src/drugs';
import { extractSymptoms } from '../src/symptoms';
import { assess } from '../src/flags';
import { saveCheckin, loadHistory, stats } from '../src/history';
import { decodeHandoff } from '../src/handoff';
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
const BP_OK: BP = { sys: 140, dia: 90 };

describe('#1 an intensifier between the body part and the pain word', () => {
  it.each<[Lang, string]>([
    ['ta', 'நெஞ்சு பயங்கரமா வலிக்குது, வேர்த்து கொட்டுது'], ['ta', 'nenju bayangarama valikkudhu, vervai kottudhu'],
    ['hi', 'seene mein bhayankar dard hai, pasina aa raha hai'], ['hi', 'सीने में असहनीय दर्द, पसीना आ रहा है'],
    ['en', "my chest hurts and I'm sweating"], ['en', 'chest is hurting, sweating a lot'],
  ])('[%s] %s -> chest pain + sweating, EMERGENCY in the full flow', (lang, text) => {
    expect(present(text, lang)).toEqual(expect.arrayContaining(['chest_pain', 'sweating']));
    expect(run(lang, { bp: '140 by 90', sugar: 'sugar 180', symptoms: text }).triage.level).toBe('emergency');
  });
  it.each<[Lang, string]>([['ta', 'thalai bayangarama valikkudhu'], ['ta', 'தலை பயங்கரமா வலிக்குது'], ['hi', 'सिर में बहुत ज़ोर का दर्द'], ['hi', 'सिर में भयंकर दर्द']])(
    '[%s] %s with BP 200/120 -> a headache, EMERGENCY', (lang, text) => {
      expect(present(text, lang).some((id) => id === 'headache' || id === 'severe_headache')).toBe(true);
      expect(run(lang, { bp: '200 by 120', sugar: 'sugar 180', symptoms: text }).triage.level).toBe('emergency');
    });
  it.each<[Lang, string]>([['ta', 'nenju semaya valikkudhu'], ['ta', 'nenju romba adhigama valikkudhu'], ['hi', 'seene mein bahut hi zyada dard']])(
    '[%s] %s -> chest pain', (lang, text) => expect(present(text, lang)).toContain('chest_pain'));
  it('a severity word inside the cue still marks the headache severe', () => {
    expect(present('thalai bayangarama valikkudhu', 'ta')).toEqual(['severe_headache']);
    expect(present('सिर में भयंकर दर्द', 'hi')).toEqual(['severe_headache']);
  });
});

describe('#2 standard Tamil spellings of blood and unconscious', () => {
  it.each<[string, string]>([
    ['இரத்த வாந்தி எடுத்தாங்க', 'vomit_blood'], ['இரத்தமா வாந்தி', 'vomit_blood'], ['vaandhi la irattham', 'vomit_blood'],
    ['இருமும் போது இரத்தம் வருது', 'cough_blood'], ['இரத்தம் இருமல்', 'cough_blood'],
    ['சுயநினைவு இல்லை', 'unconscious'], ['சுயநினைவு இழப்பு', 'unconscious'], ['suyanenaivu illa', 'unconscious'],
  ])('%s -> %s', (text, id) => {
    const p = present(text, 'ta');
    expect(p).toContain(id);
    if (id === 'vomit_blood') expect(p).not.toContain('vomiting');
    if (id === 'cough_blood') expect(p).not.toContain('cough');
  });
  it.each(['இரத்த வாந்தி எடுத்தாங்க', 'சுயநினைவு இல்லை'])('full flow: %s -> EMERGENCY', (text) => {
    expect(run('ta', { bp: '140 by 90', sugar: 'sugar 180', symptoms: text }).triage.level).toBe('emergency');
  });
  it('"இரத்தம் இல்லை" after vomiting still denies only the blood', () => {
    const h = extractSymptoms('வாந்தி வந்துச்சு, இரத்தம் இல்லை', 'ta');
    expect(h.find((x) => x.id === 'vomiting')?.negated).toBe(false);
  });
});

describe('#3 colloquial Tamil 60 / 70 / 40', () => {
  it.each<[string, number]>([
    ['அறுவது', 60], ['aruvadhu', 60], ['aruvathu', 60], ['எழுவது', 70], ['ezhuvadhu', 70], ['nalpathu', 40], ['nalpadhu', 40], ['naalpathu', 40],
    ['அறுவத்தஞ்சு', 65], ['aruvathanju', 65], ['நானூத்தி அறுவது', 460], ['naanooththi aruvadhu', 460], ['நூத்தி அறுவது', 160], ['நாப்பது', 40], ['naappadhu', 40],
  ])('%s -> %d', (text, n) => expect(parseNumber(text)).toBe(n));
  it('sugar 460 with vomiting is EMERGENCY, not read back as 400', () => {
    for (const sugar of ['சுகர் நானூத்தி அறுவது', 'sugar naanooththi aruvadhu']) {
      const c = run('ta', { bp: '140 by 90', sugar, symptoms: 'வாந்தி வருது' });
      expect(c.sugar?.mgdl).toBe(460);
      expect(c.triage.level).toBe('emergency');
    }
  });
  it('"நூத்தி எழுவது by நூறு" is 170/100', () => expect(parseBP('நூத்தி எழுவது by நூறு')).toEqual({ sys: 170, dia: 100 }));
  it('sugar 60 with confusion is EMERGENCY', () => {
    expect(run('ta', { bp: '140 by 90', sugar: 'sugar aruvadhu', symptoms: 'kuzhappama irukku' }).triage.level).toBe('emergency');
  });
  it('an unknown tens-shaped word after a hundreds word is never dropped: no number, so the app re-asks', () => {
    expect(parseNumber('naanooththi zorvadhu')).toBeUndefined();
    expect(parseSugar('sugar naanooththi zorvadhu')).toBeUndefined();
    expect(parseNumber('sugar nooru irukku')).toBe(100);     // an ordinary word after the hundreds word is fine
  });
});

describe('#4 seizure, one-eye vision loss, losing consciousness', () => {
  it.each<[Lang, string, string]>([
    ['hi', 'daura aaya tha', 'seizure'], ['hi', 'fit pada tha subah', 'seizure'], ['ta', 'கை கால் வெட்டி இழுக்குது', 'seizure'],
    ['hi', 'achanak ek aankh se dikh nahi raha', 'vision_loss'], ['en', 'suddenly not able to see from one eye', 'vision_loss'],
    ['hi', 'papa ne hosh kho diya', 'unconscious'],
  ])('[%s] %s -> %s, EMERGENCY with BP 140/90', (lang, text, id) => {
    expect(present(text, lang)).toContain(id);
    if (id !== 'vision_loss') expect(run(lang, { bp: '140 by 90', sugar: 'sugar 180', symptoms: text }).triage.level).toBe('emergency');
  });
  it('vision loss is EMERGENCY with BP 190/120; "aankhon ke saamne andhera" reads as a blackout, like "aankhon ke aage andhera"', () => {
    expect(levelOf('achanak ek aankh se dikh nahi raha', 'hi', { sys: 190, dia: 120 })).toBe('emergency');
    // safety round 2 #8: darkness before the eyes is also a vision symptom (so the BP >=180 crisis rule fires)
    expect(present('aankhon ke saamne andhera aa gaya', 'hi')).toEqual(['fainting', 'blurred_vision']);
    expect(levelOf('aankhon ke saamne andhera aa gaya', 'hi', { sys: 190, dia: 120 }, { mgdl: 60, kind: 'random' })).toBe('emergency');
  });
  it('does not over-call', () => {
    expect(present('dil ka daura aaya tha pichle saal', 'hi')).not.toContain('seizure');
    expect(present('ek aankh se thoda dhundhla', 'hi')).not.toContain('vision_loss');
    expect(present('I am not able to see clearly', 'en')).toEqual(['blurred_vision']);
  });
});

describe('#5 "talking nonsense" phrasings', () => {
  it.each<[Lang, string]>([
    ['hi', 'bahki bahki baatein kar rahi hai'], ['hi', 'ulta pulta bol rahi hai'], ['en', "she's talking gibberish"],
    ['ta', 'சம்பந்தம் இல்லாம பேசுறாங்க'], ['ta', 'sammandham illama pesuraanga'], ['en', 'not making any sense, mumbling'],
    ['ta', 'enna pesuraanganu puriyala'], ['hi', 'bekaar ki baatein kar rahi hai, pehchaan nahi rahi'],
  ])('[%s] %s -> confusion (not negated), sugar 60 EMERGENCY', (lang, text) => {
    const h = extractSymptoms(text, lang).filter((x) => x.id === 'confusion');
    expect(h.length).toBe(1);
    expect(h[0].negated).toBe(false);
    expect(run(lang, { bp: '140 by 90', sugar: 'sugar 60', symptoms: text }).triage.level).toBe('emergency');
  });
  it('"pehchaan nahi rahi" alone is confusion, not denied', () => expect(present('pehchaan nahi rahi', 'hi')).toEqual(['confusion']));
});

describe('#7 every symptom has a native label in all seven languages', () => {
  it.each(SYMPTOMS.map((s) => [s.id, s] as const))('%s', (_id, s) => {
    for (const l of ['ta', 'hi', 'bn', 'te', 'kn', 'mr'] as Lang[]) expect(s.native?.[l], l).toBeTruthy();
  });
});

describe('#8 Tamil black stool label uses the adjective', () => {
  it('கருப்பு மலம்', () => expect(SYMPTOMS.find((s) => s.id === 'black_stool')!.native?.ta).toBe('கருப்பு மலம் / மலத்தில் ரத்தம்'));
});

class MemStorage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const mk = (o: Partial<Checkin>): Checkin => ({ v: 1, date: '2026-11-24', at: '2026-11-24T02:00:00.000Z', medsTaken: {}, symptoms: [], utterances: [], triage: { level: 'logged', flags: [] }, done: true, ...o });

describe('#9 a later, calmer check-in the same day never erases an EMERGENCY', () => {
  beforeEach(() => vi.stubGlobal('localStorage', new MemStorage()));
  afterEach(() => vi.unstubAllGlobals());
  const em = mk({ sugar: { mgdl: 45, kind: 'random' }, triage: { level: 'emergency', flags: [{ id: 'hypo_severe', level: 'emergency', en: 'Sugar 45', because: ['sugar<54'] }] } });
  it('emergency then logged keeps the emergency record', () => {
    saveCheckin(em);
    saveCheckin(mk({ sugar: { mgdl: 110, kind: 'random' }, at: '2026-11-24T03:00:00.000Z' }));
    const h = loadHistory();
    expect(h).toHaveLength(1);
    expect(h[0].triage.level).toBe('emergency');
    expect(h[0].triage.flags.map((f) => f.id)).toEqual(['hypo_severe']);
    expect(h[0].sugar?.mgdl).toBe(45);
    expect(stats(h, prof('ta'), 30, NOW).hypoCount).toBe(1);
  });
  it('an equal or higher level still replaces (the assist raise path)', () => {
    saveCheckin(mk({ triage: { level: 'check_today', flags: [] } }));
    saveCheckin(em);
    expect(loadHistory()[0].triage.level).toBe('emergency');
    saveCheckin({ ...em, cleanEn: 'raised' });
    expect(loadHistory()[0].cleanEn).toBe('raised');
  });
});

describe('#10 "I don\'t remember the name" is not "no tablets"', () => {
  it.each<[string]>([["I don't remember the name"], ['गोली का नाम याद नहीं'], ['name not remember'], ['goli ka naam yaad nahi'], ['maathirai per theriyala']])('%s', (text) => {
    expect(parseMeds(text).none).toBe(false);
    expect(isDontKnow(text)).toBe(true);
  });
  it('"no tablets" and a forgotten dose keep their meaning', () => {
    expect(parseMeds('no tablets').none).toBe(true);
    expect(parseYesNo('goli lena yaad nahi raha')).toBe('no');
  });
  it('onboarding: the meds step is skipped, not saved as none', () => {
    let s = startOnboarding({ ...newProfile('en', NOW), conditions: ['hypertension'] });
    const st = nextStep(s)!;
    expect(st.id).toBe('onb_meds');
    const r = applyAnswer(s, st, "I don't remember the name", NOW);
    expect(r.readback).toBeNull();
    s = r.session;
    expect(s.profile.meds).toEqual([]);
  });
});

describe('#11 the doctor link refuses a decompression bomb', () => {
  it('a small link that inflates to tens of MB returns null', async () => {
    const bomb = deflateRawSync(Buffer.alloc(40 * 1024 * 1024, 32)).toString('base64url');
    const heap0 = process.memoryUsage().arrayBuffers;
    expect(await decodeHandoff(bomb)).toBeNull();
    expect(process.memoryUsage().arrayBuffers - heap0).toBeLessThan(20 * 1024 * 1024);
  });
});

describe('#12 Hindi "number before upar / neeche"', () => {
  it.each<[string, BP]>([
    ['160 upar 100 neeche', { sys: 160, dia: 100 }], ['१६० ऊपर १०० नीचे', { sys: 160, dia: 100 }], ['BP ek sau saath upar, neeche sau', { sys: 160, dia: 100 }],
    ['upar 160 neeche 100', { sys: 160, dia: 100 }], ['ऊपर का 150 नीचे का 90', { sys: 150, dia: 90 }], ['ऊपर वाला 200 नीचे वाला 130', { sys: 200, dia: 130 }],
  ])('%s', (text, bp) => expect(parseBP(text)).toEqual(bp));
});
