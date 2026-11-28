// Regression tests for the round-3 engine review: each block names the finding it covers.
import { describe, it, expect } from 'vitest';
import { newProfile, startCheckin, startOnboarding, nextStep, applyAnswer, confirm, skip, finish } from '../src/checkin';
import { parseSugar, parseSugars } from '../src/parse';
import { extractSymptoms } from '../src/symptoms';
import { assess } from '../src/flags';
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
const denied = (text: string, lang: Lang) => extractSymptoms(text, lang).filter((h) => h.negated).map((h) => h.id);
const levelOf = (text: string, lang: Lang, bp?: BP, sugar?: Sugar): Level =>
  assess({ bp, sugar, symptoms: extractSymptoms(text, lang), profile: prof(lang), history: [], medsTaken: {}, today: '2026-11-24' }).level;
const BASE = { bp: '140 by 90', sugar: 'sugar 150 fasting', meds: 'haan' };

describe('#1 Hindi unconscious cues in the feminine and singular forms', () => {
  it.each(['मां उठ नहीं रही', 'आंखें नहीं खोल रही', 'कुछ बोल नहीं रही', 'aankhen nahi khol rahi', 'uth nahi rahi', 'behosh padi hai', 'बेहोश पड़ी है',
    'beta uth nahi raha', 'aankhen nahi khol raha', 'कुछ बोल नहीं रहा', 'behosh pada hai'])('%s -> unconscious', (text) => {
    expect(present(text, 'hi')).toContain('unconscious');
  });
  it.each(['maa uth nahi rahi, aankhen nahi khol rahi', 'बेहोश पड़ी है, कुछ बोल नहीं रही'])('full check-in: %s -> EMERGENCY', (text) => {
    expect(run('hi', { ...BASE, symptoms: text }).triage.level).toBe('emergency');
  });
});

describe('#2 "won\'t stop" / "isn\'t getting less" keeps the symptom', () => {
  it.each<[Lang, string, string[]]>([
    ['hi', 'seene mein dard kam nahi ho raha, pasina aa raha', ['chest_pain', 'sweating']],
    ['ta', 'nenju vali nikkala, vervaikudhu', ['chest_pain', 'sweating']],
    ['ta', 'நெஞ்சு வலி நிக்கல, வேர்க்குது', ['chest_pain', 'sweating']],
    ['en', 'the chest pain has not stopped, i am sweating', ['chest_pain', 'sweating']],
    ['en', 'never had chest pain like this before, sweating', ['chest_pain', 'sweating']],
  ])('[%s] %s -> EMERGENCY', (lang, text, ids) => {
    expect(present(text, lang)).toEqual(expect.arrayContaining(ids));
    expect(run(lang, { ...BASE, symptoms: text }).triage.level).toBe('emergency');
  });
  it.each<[Lang, string]>([['hi', 'sir dard kam nahi ho raha'], ['hi', 'सिर दर्द जा ही नहीं रहा'], ['ta', 'தலை வலி விடவே இல்ல']])('[%s] %s -> headache present', (lang, text) => {
    expect(present(text, lang)).toContain('headache');
    expect(denied(text, lang)).not.toContain('headache');
  });
  it('sugar 450 + "saans phoolna band nahi ho raha" -> breathless, EMERGENCY', () => {
    expect(present('saans phoolna band nahi ho raha', 'hi')).toContain('breathless');
    expect(run('hi', { ...BASE, sugar: 'sugar 450', symptoms: 'saans phoolna band nahi ho raha' }).triage.level).toBe('emergency');
  });
  it('plain denials still deny', () => {
    expect(denied('chest pain nahi hai', 'hi')).toContain('chest_pain');
    expect(denied('no chest pain', 'en')).toContain('chest_pain');
    expect(denied('i never had chest pain', 'en')).toContain('chest_pain');
    expect(denied('nenju vali illa', 'ta')).toContain('chest_pain');
    expect(denied('chest pain has stopped', 'en')).toContain('chest_pain');
  });
});

describe('#3 Tanglish spellings of blood', () => {
  it.each<[string, string]>([['ratha vaanthi', 'vomit_blood'], ['raththa vaanthi edukkuraanga', 'vomit_blood'], ['rattha vaanthi', 'vomit_blood'],
    ['vaanthila ratha', 'vomit_blood'], ['ratha irumal', 'cough_blood']])('%s -> %s', (text, id) => {
    expect(present(text, 'ta')).toContain(id);
  });
  it('full check-in: "ratha vaanthi" -> EMERGENCY', () => expect(run('ta', { ...BASE, symptoms: 'ratha vaanthi' }).triage.level).toBe('emergency'));
});

describe('#4 "blood sugar" / "blood test" next to vomiting is not vomiting blood', () => {
  it.each<[Lang, string]>([['en', 'vomited once, blood sugar checked'], ['hi', 'khoon ki jaanch karwayi, ek baar ulti hui'],
    ['ta', 'oru vaati vaanthi vandhuchu, blood test kuduthen'], ['en', 'blood sugar 250 after food, vomited once in the morning']])('[%s] %s -> plain vomiting', (lang, text) => {
    expect(present(text, lang)).toContain('vomiting');
    expect(present(text, lang)).not.toContain('vomit_blood');
  });
  it('full check-in at the sugar step: not EMERGENCY', () => {
    expect(run('en', { ...BASE, sugar: 'blood sugar 250 after food, vomited once in the morning', symptoms: 'nothing else' }).triage.level).not.toBe('emergency');
  });
  it.each<[Lang, string]>([['en', 'vomited, there was blood'], ['ta', 'vaanthi, ratham vandhuchu'], ['en', 'vomited blood, blood sugar 200'], ['en', 'I vomited blood, sugar was 300'], ['hi', 'khoon ki ulti hui']])('[%s] %s still -> vomit_blood', (lang, text) => {
    expect(present(text, lang)).toContain('vomit_blood');
  });
});

describe('#5 more chest-pain phrasings', () => {
  it.each<[Lang, string]>([['hi', 'chest mein pain hai, sweating ho rahi'], ['hi', 'छाती में भारीपन, पसीना आ रहा है'], ['hi', 'सांस फूल रही है और छाती में भारीपन'],
    ['hi', 'seene ka dard ruk nahi raha, pasina aa raha'], ['ta', 'nenju pidikkudhu, vervai kottudhu'], ['ta', 'நெஞ்சு குத்துது, மூச்சு வாங்குது']])('[%s] %s -> EMERGENCY', (lang, text) => {
    expect(present(text, lang)).toContain('chest_pain');
    expect(run(lang, { ...BASE, symptoms: text }).triage.level).toBe('emergency');
  });
  it.each<[Lang, string]>([['hi', 'chest me pain ho raha hai'], ['hi', 'seene mein pain'], ['hi', 'chhati mein bhaaripan'], ['hi', 'छाती में दबाव'], ['hi', 'सीने में चुभन'],
    ['ta', 'nenju kuthudhu'], ['ta', 'நெஞ்சு பிடிக்குது']])('[%s] %s -> chest pain', (lang, text) => expect(present(text, lang)).toContain('chest_pain'));
});

describe('#6 no false stroke / seizure on benign days; Hindi "daure pad rahe"', () => {
  it.each(['i had a fit of coughing at night', 'coughing fits at night'])('%s -> cough, not seizure', (text) => {
    expect(present(text, 'en')).toContain('cough');
    expect(present(text, 'en')).not.toContain('seizure');
    expect(levelOf(text, 'en')).not.toBe('emergency');
  });
  it.each<[Lang, string]>([['en', 'i feel weak, right side tooth pain'], ['hi', 'kamzori hai, daayen ghutne mein dard']])('[%s] %s -> no stroke sign', (lang, text) => {
    expect(present(text, lang)).not.toContain('one_side_weakness');
    expect(levelOf(text, lang)).not.toBe('emergency');
  });
  it('a side word split from "weak" by a comma is still a stroke report', () => {
    expect(present('left side, completely weak', 'en')).toContain('one_side_weakness');
  });
  it('"unko daure pad rahe hain" -> seizure, EMERGENCY; "dil ka daura pada" stays chest pain', () => {
    expect(present('unko daure pad rahe hain', 'hi')).toContain('seizure');
    expect(levelOf('unko daure pad rahe hain', 'hi')).toBe('emergency');
    expect(present('dil ka daura pada', 'hi')).toEqual(['chest_pain']);
    expect(present('दिल का दौरा पड़ा', 'hi')).toEqual(['chest_pain']);
    expect(present('he had fits in the night', 'en')).toContain('seizure');
  });
});

describe('#7 Tamil and English unresponsive-patient reports', () => {
  it.each<[Lang, string]>([['ta', 'paati pesave illa, kooptaalum response illa'], ['ta', 'paati pesave illa, ezhuppa mudiyala'], ['ta', 'mayangi vizhundhutaanga, ezhuppa mudiyala'],
    ['en', 'she collapsed and wont respond']])('[%s] %s -> EMERGENCY', (lang, text) => {
    expect(present(text, lang)).toContain('unconscious');
    expect(run(lang, { ...BASE, symptoms: text }).triage.level).toBe('emergency');
  });
  it.each<[Lang, string]>([['ta', 'எழுப்ப முடியல'], ['ta', 'ஆள் அசைவே இல்ல'], ['ta', 'kooptaa response illa'], ['ta', 'pesave illa'], ['en', 'she doesnt respond'], ['en', 'not waking up']])(
    '[%s] %s -> unconscious, not negated', (lang, text) => {
      expect(present(text, lang)).toContain('unconscious');
      expect(denied(text, lang)).not.toContain('unconscious');
    });
});

describe('#8 one-sided weakness in plain English / Tanglish', () => {
  it.each<[Lang, string]>([['en', 'weakness in my right arm and leg'], ['en', 'i cant move my left side'], ['en', 'my left arm and leg are weak'], ['en', 'right side of body is numb'],
    ['ta', 'idadhu pakkam marathu pochu']])('[%s] %s -> one_side_weakness', (lang, text) => {
    expect(present(text, lang)).toContain('one_side_weakness');
  });
  it('full check-in: "weakness in my right arm and leg" -> EMERGENCY', () => expect(run('en', { ...BASE, symptoms: 'weakness in my right arm and leg' }).triage.level).toBe('emergency'));
  it('bare numbness stays foot numbness', () => {
    expect(present('feet numb', 'en')).toEqual(['numbness_feet']);
    expect(present('my feet are numb at night', 'en')).toEqual(['numbness_feet']);
  });
});

describe('#9 Tamil "eyes not seeing properly"', () => {
  it.each(['கண்ணு சரியா தெரியல', 'kann sariya theriyala', 'kannu sariya theriyala', 'கண் சரியா தெரியல'])('%s -> blurred vision', (text) => {
    expect(present(text, 'ta')).toContain('blurred_vision');
  });
});

describe('#10 / #18 "2 hours after food" sugar', () => {
  it.each<[string, number]>([['saapttu rendu mani kazhichu 45', 45], ['சாப்பிட்டு ரெண்டு மணி நேரம் கழிச்சு 45', 45], ['saapttu rendu mani neram kazhichu 250', 250],
    ['खाने के दो घंटे बाद 280', 280], ['खाने के दो घंटे बाद 45', 45]])('%s -> %d', (text, v) => {
    expect(parseSugar(text)?.mgdl).toBe(v);
    expect(parseSugars(text).map((g) => g.mgdl)).toContain(v);
  });
  it.each(['சாப்பிட்டு 2 மணி நேரம் கழிச்சு சுகர் 220', 'சாப்பிட்டு ரெண்டு மணி நேரம் கழிச்சு 220'])('%s -> 220 post_meal', (text) => {
    expect(parseSugar(text)).toEqual({ mgdl: 220, kind: 'post_meal' });
  });
  it('full check-in records the hypo', () => {
    const c = run('ta', { ...BASE, sugar: 'saapttu rendu mani kazhichu 45', symptoms: 'onnum illa' });
    expect(c.sugar?.mgdl).toBe(45);
    expect(c.triage.level).toBe('emergency');
  });
  it('English still works', () => expect(parseSugar('two hours after food 45')).toEqual({ mgdl: 45, kind: 'post_meal' }));
});

describe('#11 a sugar range keeps the reading triage must see', () => {
  it('between 300 and 450 -> 450; vomiting makes it EMERGENCY', () => {
    expect(parseSugars('sugar between 300 and 450').map((g) => g.mgdl)).toEqual([300, 450]);
    const c = run('en', { ...BASE, sugar: 'sugar between 300 and 450', symptoms: 'vomiting' });
    expect(c.sugar?.mgdl).toBe(450);
    expect(c.triage.level).toBe('emergency');
  });
  it('40 to 50 -> 40', () => {
    expect(run('en', { ...BASE, sugar: 'sugar 40 to 50', symptoms: 'nothing' }).sugar?.mgdl).toBe(40);
  });
  it('300-450 -> 450', () => expect(run('en', { ...BASE, sugar: 'sugar 300-450', symptoms: 'nothing' }).sugar?.mgdl).toBe(450));
});

describe('#12 "did not lose consciousness" is a denial', () => {
  it.each<[Lang, string]>([['hi', 'पर होश नहीं खोया'], ['hi', 'hosh nahi gaya'], ['hi', 'hosh nahi khoya'], ['hi', 'होश नहीं गया, बस थोड़ा चक्कर आया'], ['hi', 'गिरीं पर होश नहीं खोया'],
    ['ta', 'நினைவு இல்லாம போகல']])('[%s] %s -> unconscious denied', (lang, text) => {
    expect(present(text, lang)).not.toContain('unconscious');
    expect(denied(text, lang)).toContain('unconscious');
  });
  it('full check-in: dizzy but did not black out -> not EMERGENCY', () => {
    const p = { ...BASE, bp: '130 by 80', sugar: 'sugar 140' };
    expect(run('hi', { ...p, symptoms: 'सुबह थोड़ा चक्कर आया, पर होश नहीं खोया' }).triage.level).not.toBe('emergency');
    expect(run('ta', { ...p, meds: 'aama', symptoms: 'கொஞ்சம் தலை சுத்துச்சு, ஆனா நினைவு இல்லாம போகல' }).triage.level).not.toBe('emergency');
  });
  it.each<[Lang, string]>([['hi', 'होश नहीं आया'], ['hi', 'होश नहीं है'], ['ta', 'நினைவு இல்லாம போச்சு'], ['hi', 'hosh kho gaya']])('[%s] %s stays unconscious, EMERGENCY', (lang, text) => {
    expect(present(text, lang)).toContain('unconscious');
    expect(levelOf(text, lang)).toBe('emergency');
  });
});

describe('#13 Hindi "arm and leg won\'t lift"', () => {
  it.each(['दाहिना हाथ पैर नहीं उठ रहा', 'daahina haath pair nahi uth raha', 'haath pair nahi uth rahe', 'बायाँ हाथ उठ नहीं रहा', 'हाथ पैर उठ नहीं रहे',
    'Mummy ka daahina haath pair nahi uth raha', 'haath uth nahi raha'])('%s -> one_side_weakness, not unconscious', (text) => {
    expect(present(text, 'hi')).toContain('one_side_weakness');
    expect(present(text, 'hi')).not.toContain('unconscious');
  });
  it('"पापा उठ नहीं रहे" stays unconscious; "दाहिने हाथ में दर्द है" is no stroke', () => {
    expect(present('पापा उठ नहीं रहे', 'hi')).toContain('unconscious');
    expect(levelOf('दाहिने हाथ में दर्द है', 'hi')).not.toBe('emergency');
  });
  it('full check-in with BP 150/90 -> EMERGENCY', () => {
    expect(run('hi', { ...BASE, bp: '150 by 90', symptoms: 'Mummy ka daahina haath pair nahi uth raha' }).triage.level).toBe('emergency');
  });
});

describe('#14 "says BP feels high" label writes BP in Latin', () => {
  it('ta and hi', () => {
    const d = SYMPTOMS.find((s) => s.id === 'bp_high_feeling')!;
    expect(d.native?.ta).toBe('BP ஏறின மாதிரி');
    expect(d.native?.hi).toBe('BP बढ़ने का एहसास'); // round 4: Hindi labels are nouns, so the read-back does not say "have to feel"
    expect(present('பிபி ஏறிடுச்சு', 'ta')).toContain('bp_high_feeling');
    expect(present('बीपी बढ़ गया', 'hi')).toContain('bp_high_feeling');
  });
});

describe('#15 a diabetes medicine means the sugar step is asked', () => {
  it('conditions "none" + Glycomet 500 -> sugar after BP', () => {
    let s = startOnboarding(newProfile('en', NOW));
    for (const [id, text] of [['onb_conditions', 'none'], ['onb_meds', 'Amlong 5, Glycomet 500']] as const) {
      const st = nextStep(s)!;
      expect(st.id).toBe(id);
      s = confirm(applyAnswer(s, st, text, NOW).session);
    }
    const p = s.profile;
    expect(p.conditions).toEqual(expect.arrayContaining(['diabetes', 'hypertension']));
    let c = startCheckin(p, [], NOW);
    const bp = nextStep(c)!;
    expect(bp.id).toBe('bp');
    c = confirm(applyAnswer(c, bp, 'BP 140 by 90', NOW).session);
    expect(nextStep(c)?.id).toBe('sugar');
  });
});

describe('#16 a red-flag symptom on its own is CHECK TODAY, never a green tick', () => {
  it.each<[Lang, string]>([['en', 'chest pain'], ['en', 'I have chest pain since morning'], ['hi', 'seene mein dard hai'], ['hi', 'सीने में दर्द हो रहा है'], ['ta', 'நெஞ்சு வலிக்குது'],
    ['hi', 'saans nahi aa rahi'], ['en', 'worst headache of my life']])('[%s] %s -> check_today in the full flow', (lang, text) => {
    const c = run(lang, { ...BASE, bp: '130 by 80', sugar: 'sugar 140', symptoms: text });
    expect(c.triage.level).toBe('check_today');
    expect(c.triage.flags.map((f) => f.id)).toContain('red_flag_symptom');
  });
  it('fainting + severe headache at BP 160/100 -> check_today', () => {
    expect(run('hi', { ...BASE, bp: '160 by 100', symptoms: 'aankhon ke aage andhera aa gaya, sar mein bahut tez dard' }).triage.level).not.toBe('logged');
  });
});

describe('#17 bp_severe text and blurred vision at crisis BP', () => {
  it('the DEMO-style 180/90 flag does not claim "without warning symptoms"', () => {
    const t = assess({ bp: { sys: 180, dia: 90 }, symptoms: extractSymptoms('thalai suthudhu', 'ta'), profile: prof('ta'), history: [], medsTaken: {}, today: '2026-11-24' });
    const f = t.flags.find((x) => x.id === 'bp_severe')!;
    expect(f.en).toBe('BP 180/90 (≥180/110), no emergency signs reported');
  });
  it.each<[Lang, string]>([['en', 'my vision is blurry'], ['hi', 'aankhon se dhundhla dikh raha hai']])('[%s] %s at BP 200/120 -> EMERGENCY', (lang, text) => {
    expect(levelOf(text, lang, { sys: 200, dia: 120 })).toBe('emergency');
  });
});
