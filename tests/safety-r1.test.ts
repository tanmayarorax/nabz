// Safety loop round 1: each block names the finding it covers. Utterances are driven through the real engine.
import { describe, it, expect } from 'vitest';
import { newProfile, startCheckin, nextStep, applyAnswer, confirm, skip, finish } from '../src/checkin';
import { extractSymptoms } from '../src/symptoms';
import { assess } from '../src/flags';
import type { BP, Checkin, Lang, Profile, Sugar } from '../src/types';

const NOW = new Date(2026, 10, 24, 7, 30);
const prof = (lang: Lang): Profile => ({ ...newProfile(lang, NOW), age: 70, sex: 'female', conditions: ['hypertension', 'diabetes'] });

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
const BASE = { bp: '140 by 90', sugar: 'sugar 150 fasting' };
const present = (text: string, lang: Lang) => extractSymptoms(text, lang).filter((h) => !h.negated).map((h) => h.id);
const denied = (text: string, lang: Lang) => extractSymptoms(text, lang).filter((h) => h.negated).map((h) => h.id);
const tri = (text: string, lang: Lang, extra: { bp?: BP; sugar?: Sugar } = {}) =>
  assess({ ...extra, symptoms: extractSymptoms(text, lang), profile: prof(lang), history: [], medsTaken: {}, today: '2026-11-24' });
const level = (text: string, lang: Lang, extra: { bp?: BP; sugar?: Sugar } = {}) => tri(text, lang, extra).level;
const flagIds = (c: { triage?: { flags: { id: string }[] }; flags?: { id: string }[] }) => (c.triage?.flags ?? c.flags ?? []).map((f) => f.id);
/** "[hi] text" -> ['hi', 'text'] */
const tag = (x: string): [Lang, string] => { const m = /^\[(\w\w)\] (.*)$/.exec(x)!; return [m[1] as Lang, m[2]]; };

describe('#1 two BP readings joined by time words: the worse one is kept', () => {
  it.each([
    ['en', 'morning 150 by 90 evening 200 by 120', 'breathless'],
    ['en', 'morning it was 150 by 90 now 200 by 120', 'breathless'],
    ['hi', 'pehle 150 by 90 tha ab 200 by 120 hai', 'saans phool rahi'],
    ['ta', 'kaalaila 150 by 90 ippo 200 by 120', 'moochu vaanguthu'],
    ['hi', '150 by 90 aur dobara naapa to 200 by 120', 'saans phool rahi'],
  ] as [Lang, string, string][])('%s %s', (lang, bp, symptoms) => {
    const c = run(lang, { ...BASE, bp, symptoms });
    expect(c.bp).toMatchObject({ sys: 200, dia: 120 });
    expect(flagIds(c)).toContain('bp_crisis_symptomatic');
  });
  it('"upar 150 aur neeche 90" stays one reading', () => {
    expect(run('hi', { ...BASE, bp: 'upar 150 aur neeche 90', symptoms: 'nothing' }).bp).toMatchObject({ sys: 150, dia: 90 });
  });
});

describe('#2 two sugar readings with a time word: a hypo is never dropped', () => {
  it.each([['en', 'fasting 350 now 45'], ['hi', 'subah 350 tha abhi 45'], ['en', 'fasting 300 now 45'], ['hi', 'subah 300 tha abhi 45'], ['ta', 'kaalaila 300 ippo 45']] as [Lang, string][])('%s %s', (lang, sugar) => {
    const c = run(lang, { ...BASE, sugar });
    expect(c.sugar?.mgdl).toBe(45);
    expect(flagIds(c)).toContain('hypo_severe');
  });
  it.each(['sugar 210 at 10 am', 'sugar 180, checked at 6:30', 'sugar 150, 2 hours after food'])('a time is not a reading: %s', (sugar) => {
    const c = run('en', { ...BASE, sugar, symptoms: 'nothing' });
    expect(flagIds(c)).not.toContain('hypo_severe');
    expect(flagIds(c)).not.toContain('hypo');
  });
});

describe('#3 two sugars joined by "and" at the sugar step are sugars, not a BP', () => {
  it('checked twice 180 and 48', () => {
    const c = run('en', { ...BASE, sugar: 'checked twice 180 and 48' });
    expect(c.bp).toEqual({ sys: 140, dia: 90 });
    expect(c.sugar?.mgdl).toBe(48);
    expect(flagIds(c)).toContain('hypo_severe');
  });
});

describe('#4 a systolic-only BP still fires the BP rules', () => {
  it.each([
    ['en', 'BP 200', 'chest pain'], ['hi', 'upar wala 210 hai', 'sir mein bahut tez dard'], ['en', 'top is 200 bottom i dont know', 'severe headache'],
    ['ta', 'irunooru', 'thala romba valikkudhu kannu mangudhu'],
  ] as [Lang, string, string][])('%s %s + %s -> EMERGENCY', (lang, bp, symptoms) => {
    const c = run(lang, { ...BASE, bp, symptoms });
    expect(c.triage.level).toBe('emergency');
    expect(flagIds(c)).toContain('bp_crisis_symptomatic');
  });
  it('BP do sau hai + chakkar aur ulti -> CHECK TODAY bp_severe', () => expect(flagIds(run('hi', { ...BASE, bp: 'BP do sau hai', symptoms: 'chakkar aur ulti' }))).toContain('bp_severe'));
  it('BP 200 alone -> CHECK TODAY bp_severe', () => {
    const c = run('en', { ...BASE, bp: 'BP 200', symptoms: 'nothing' });
    expect(flagIds(c)).toContain('bp_severe');
  });
  it('a full reading still wins: 150 by 90', () => {
    expect(run('en', { ...BASE, bp: '150 by 90', symptoms: 'chest pain' }).triage.level).toBe('check_today');
  });
});

describe('#5 Tamil "still not gone" keeps chest pain present', () => {
  it.each(['nenju vali innum pogala', 'நெஞ்சு வலி இன்னும் போகல', 'nenju vali kammi aagala', 'நெஞ்சு வலி போகலை'])('%s', (t) => {
    expect(present(t, 'ta')).toContain('chest_pain');
    expect(level(t, 'ta')).toBe('check_today');
  });
  it('with sweating -> EMERGENCY', () => {
    expect(flagIds(tri('nenju vali innum pogala vervai varudhu', 'ta'))).toContain('chest_pain_plus');
  });
});

describe('#6/#7 present-state unconsciousness', () => {
  it.each([['hi', 'बेहोश हो गए हैं'], ['hi', 'behosh ho gaye hain'], ['hi', 'behosh ho gayi'], ['ta', 'appa mayangi kidakkaanga'], ['en', 'she collapsed and not getting up'],
    ['en', 'he collapsed and not getting up'], ['en', 'not getting up not answering'], ['ta', 'appa ezhundhirikkave illa koopta pesala']] as [Lang, string][])('%s %s -> unconscious', (lang, t) => {
    expect(present(t, lang)).toContain('unconscious');
    expect(level(t, lang)).toBe('emergency');
  });
  it.each(['behosh ho gaye the kal', 'अभी थोड़ी देर पहले बेहोश हो गई थी'])('past: %s -> fainting only', (t) => {
    expect(present(t, 'hi')).toContain('fainting');
    expect(present(t, 'hi')).not.toContain('unconscious');
  });
  it('"my son is not answering my calls" is not unconsciousness', () => expect(present('my son is not answering my calls', 'en')).not.toContain('unconscious'));
});

describe('#8 seizure by its look', () => {
  it.each([['en', 'his body is shaking and jerking cant stop'], ['en', 'he is jerking all over'], ['en', 'shaking all over and frothing'], ['ta', 'கை கால் இழுக்குது'],
    ['ta', 'kai kaal izhukkudhu vaayila nurai'], ['ta', 'vaayila nurai thalludhu'], ['hi', 'haath pair akad gaye'], ['hi', 'haath pair akad gaye aur kaanp rahe band nahi ho raha']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('seizure');
    expect(level(t, lang)).toBe('emergency');
  });
  it('"hands shaking cant stop" alone is not a seizure', () => expect(present('hands shaking cant stop', 'en')).not.toContain('seizure'));
});

describe('#9/#28 slurred speech in plain words', () => {
  it.each([['en', 'he cant talk'], ['en', 'he is not able to speak at all suddenly'], ['en', 'speech is not clear'], ['en', 'talking like drunk'], ['en', 'words are coming wrong he is talking like drunk'],
    ['hi', 'bol nahi pa rahe'], ['hi', 'papa bol nahi pa rahe hain theek se'], ['ta', 'pechu kozharuthu'], ['ta', 'பேச்சு கொழறுது'], ['hi', 'zabaan moti ho gayi, bol nahi pa rahe'],
    ['hi', 'zubaan moti ho gayi'], ['hi', 'बोल नहीं पा रहे'], ['hi', 'bol nahi paa rahe hain']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('slurred_speech');
    expect(flagIds(tri(t, lang))).toContain('stroke_sign');
  });
  it('a real denial is not slurred speech', () => expect(present('bol pa rahe hain, koi dikkat nahi', 'hi')).not.toContain('slurred_speech'));
});

describe('#10/#27/#29 face droop, one-side weakness, sudden vision loss', () => {
  it.each([
    ['en', 'amma face one side drooping', 'face_droop'], ['ta', 'amma ku mugam oru pakkam saanjirukku', 'face_droop'], ['ta', 'mugam oru pakkam saanjiruchu', 'face_droop'],
    ['ta', 'oru pakkam kai kaal asaika mudiyala', 'one_side_weakness'], ['ta', 'oru pakkam kai kaal ezhundhuka mudiyala', 'one_side_weakness'], ['ta', 'கண்ணு திடீர்னு தெரியல', 'vision_loss'],
    ['ta', 'kannu sudden ah onnume theriyala', 'vision_loss'], ['hi', 'papa ka baaya haath pair sunn ho gaya', 'one_side_weakness'],
    ['hi', 'chehra ek taraf latak gaya', 'face_droop'], ['hi', 'chehra ek taraf tedha ho gaya', 'face_droop'], ['hi', 'honth ek taraf khinch gaya', 'face_droop'],
    ['ta', 'vaai oru pakkam saanjiduchu', 'face_droop'], ['ta', 'mugam saanjiduchu', 'face_droop'], ['ta', 'vaai kona pochu', 'face_droop'],
    ['ta', 'idadhu pakkam kai kaal sadhanam illa', 'one_side_weakness'], ['ta', 'kai kaal sadhanam illa', 'one_side_weakness'], ['ta', 'oru pakkam unarchi illa', 'one_side_weakness'],
    ['ta', 'oru kai kaal vazhakkam illa', 'one_side_weakness'], ['ta', 'ஒரு பக்கம் கை கால் இழுத்துடுச்சு', 'one_side_weakness'], ['hi', 'ek side kaam nahi kar rahi', 'one_side_weakness'],
    ['en', 'one side not working', 'one_side_weakness'], ['en', 'right hand is not lifting', 'one_side_weakness'], ['en', 'cannot lift right hand', 'one_side_weakness'],
    ['ta', 'oru pakkam kai kaal izhuthudhu', 'one_side_weakness'],
  ] as [Lang, string, string][])('%s %s -> %s', (lang, t, id) => {
    expect(present(t, lang)).toContain(id);
    expect(flagIds(tri(t, lang))).toContain('stroke_sign');
  });
  it('one side + izhu is paralysis, not fits', () => expect(present('oru pakkam kai kaal izhuthudhu', 'ta')).not.toContain('seizure'));
  it('food talk is not face droop', () => expect(present('vaai kasakkudhu', 'ta')).not.toContain('face_droop'));
});

describe('#11/#32 severe headache and Tamil blurred-vision idioms', () => {
  it.each([['hi', 'एक सौ अस्सी बटा एक सौ दस', 'सिर फटा जा रहा है'], ['en', 'one eighty by one twenty', 'head is splitting'], ['ta', '190 by 100', 'kannu maraikudhu']] as [Lang, string, string][])('%s %s + %s -> EMERGENCY', (lang, bp, symptoms) => {
    const c = run(lang, { ...BASE, bp, symptoms });
    expect(flagIds(c)).toContain('bp_crisis_symptomatic');
  });
  it('pressure 210 by 100 irukku kannu maraikudhu -> EMERGENCY', () => {
    expect(flagIds(run('ta', { ...BASE, symptoms: 'pressure 210 by 100 irukku kannu maraikudhu' }))).toContain('bp_crisis_symptomatic');
  });
  it.each([['en', 'head is splitting'], ['hi', 'सिर फटा जा रहा है'], ['ta', 'thala vedikkura maadhiri vali'], ['ta', 'தலை வெடிக்குற மாதிரி வலிக்குது'], ['hi', 'sir fatne laga']] as [Lang, string][])('%s %s -> severe_headache, CHECK TODAY', (lang, t) => {
    expect(present(t, lang)).toContain('severe_headache');
    expect(level(t, lang)).toBe('check_today');
  });
  it.each(['kannu mangudhu', 'kannu maraikudhu', 'கண்ணு மறைக்குது', 'கண்ணு மங்குது'])('%s -> blurred_vision', (t) => expect(present(t, 'ta')).toContain('blurred_vision'));
});

describe('#12 glucometer LO / HI', () => {
  it.each([['en', 'machine is showing LO'], ['ta', 'machine la LO nu kaattudhu'], ['en', 'sugar is low reading says LO']] as [Lang, string][])('%s %s -> hypo_severe', (lang, sugar) => {
    const c = run(lang, { ...BASE, sugar });
    expect(c.sugar).toMatchObject({ cmp: 'below' });
    expect(flagIds(c)).toContain('hypo_severe');
  });
  it.each([['en', 'it says HI', 'vomiting'], ['hi', 'machine mein HI aa raha hai', 'ulti ho rahi']] as [Lang, string, string][])('%s %s + %s -> hyper_crisis', (lang, sugar, symptoms) => {
    const c = run(lang, { ...BASE, sugar, symptoms });
    expect(c.sugar).toMatchObject({ mgdl: 600, cmp: 'above' });
    expect(flagIds(c)).toContain('hyper_crisis');
  });
  it('HI alone -> CHECK TODAY hyper', () => expect(flagIds(run('en', { ...BASE, sugar: 'it says HI', symptoms: 'nothing' }))).toContain('hyper'));
  it('"sugar is a bit low" is not a reading', () => expect(run('en', { ...BASE, sugar: 'sugar is a bit low', symptoms: 'nothing' }).sugar).toBeUndefined());
});

describe('#13 vomiting + a blood word that is not haematemesis', () => {
  it.each([['en', 'vomited. blood donation camp today'], ['hi', 'ulti hui thi. khoon ki kami hai doctor ne kaha'], ['ta', 'vaanthi vandhuchu. ratha sogai irukku'],
    ['en', 'vomiting? no. blood? no.'], ['hi', 'ulti hui, phir dawai li, khoon pasina ek karke kaam kiya']] as [Lang, string][])('%s %s -> not EMERGENCY', (lang, t) => {
    expect(present(t, lang)).not.toContain('vomit_blood');
    expect(level(t, lang)).not.toBe('emergency');
  });
  it.each([['en', 'vomited blood'], ['en', 'vomiting, there was blood in it'], ['hi', 'ulti mein khoon aaya'], ['ta', 'vaandhi la ratham']] as [Lang, string][])('control %s %s -> vomit_blood', (lang, t) => {
    expect(present(t, lang)).toContain('vomit_blood');
  });
});

describe('#14 an old stroke is history, not today\'s emergency', () => {
  it.each([['hi', 'पिछले साल लकवा मारा था, अब ठीक हूँ'], ['hi', '5 saal pehle lakwa hua tha'], ['hi', 'lakwa ke baad se daayan haath kamzor hai'], ['hi', 'purana paralysis hai, left side'],
    ['en', 'I had paralysis 5 years back'], ['en', 'old stroke, my left hand is weak since 2020'], ['en', 'after my stroke 3 years ago my speech is a bit slurred'], ['ta', 'போன வருஷம் பக்கவாதம் வந்தது'],
    ['ta', 'en friend ku paralysis'], ['hi', 'Pichle saal stroke aaya tha']] as [Lang, string][])('%s %s -> not EMERGENCY', (lang, t) => {
    expect(level(t, lang)).not.toBe('emergency');
  });
  it.each([['hi', 'pehle lakwa hua tha, ab phir se lakwa jaisa lag raha hai'], ['en', 'had a stroke 5 years ago, now my face is drooping'], ['en', 'old stroke but again slurred speech today'],
    ['hi', '2 saal pehle lakwa hua tha, aaj phir se ek taraf kamzori']] as [Lang, string][])('recurrence stays EMERGENCY: %s %s', (lang, t) => {
    expect(level(t, lang)).toBe('emergency');
  });
});

describe('#15 someone else\'s danger sign', () => {
  it.each([['hi', 'पड़ोसी को दौरा पड़ा'], ['hi', 'padosi ko daura pada'], ['hi', 'padosan ko mirgi ka daura aaya'], ['hi', 'mere bete ke dost ko fit aaya'], ['en', 'my neighbour had a seizure'],
    ['en', 'my friend\'s face drooped, they took him to hospital'], ['ta', 'pakkathu veetu thatha ku valippu vandhuchu'], ['en', 'my neighbour fainted yesterday'],
    ['hi', 'serial mein heroine behosh ho gayi'], ['ta', 'TV la oruthar mayangi vizhundhaar'], ['ta', 'பக்கத்து வீட்டுக்காரர் மயங்கி விழுந்தார்']] as [Lang, string][])('%s %s -> LOGGED', (lang, t) => {
    expect(level(t, lang)).toBe('logged');
  });
  it('a name is the patient: Ganesh fainted at the temple', () => expect(present('Ganesh fainted at the temple', 'en')).toContain('fainting'));
  it('"neighbour said I fainted" is the patient', () => expect(present('my neighbour said I fainted', 'en')).toContain('fainting'));
});

describe('#16 laughing / anger / hiccup bouts are not seizures', () => {
  it.each(['hansi ka daura pada', 'hasi ka daura pada', 'gussa ka daura pada', 'khansi ka daura pada', 'grandson had a fit of giggles', 'had a fit of hiccups'])('%s', (t) => {
    expect(present(t, 'hi')).not.toContain('seizure');
  });
  it.each(['daura pada', 'he has had a fit', 'mirgi ka daura pada'])('control %s -> seizure', (t) => expect(present(t, 'hi')).toContain('seizure'));
});

describe('#17 language ability, a bad line, reading glasses', () => {
  it.each(["I can't speak English properly", 'I cannot speak Hindi', "I can't speak Tamil well", "BP 150 by 90, I can't speak English", "can't talk properly on phone, network is bad",
    "I can't see the small letters without glasses", "can't see properly at night, need new glasses"])('%s -> LOGGED', (t) => {
    expect(level(t, 'en')).toBe('logged');
  });
  it('vaai pesa mudiyala, avlo santhosham -> LOGGED', () => expect(level('vaai pesa mudiyala, avlo santhosham', 'ta')).toBe('logged'));
  it.each(["I can't speak", "I can't speak properly", 'suddenly cant see even with glasses'])('stays EMERGENCY: %s', (t) => expect(level(t, 'en')).toBe('emergency'));
});

describe('#18 English echo answers deny', () => {
  it.each(['chest pain? no', 'fainting no', 'confusion? no', 'have you fainted? no', 'breathlessness - none', 'chest pain none', 'doctor asked if I have breathlessness, I said no',
    "the nurse asked about chest pain, I don't have it"])('%s -> LOGGED', (t) => expect(level(t, 'en')).toBe('logged'));
  it.each(['BP 185 by 100, chest pain? no', 'BP 185 by 100, chest pain no'])('%s -> bp_severe only', (t) => {
    const r = tri(t, 'en', { bp: { sys: 185, dia: 100 } });
    expect(r.level).toBe('check_today');
    expect(flagIds(r)).toEqual(['bp_severe']);
  });
  it('"chest pain no sweating": the no stays on sweating', () => {
    expect(present('chest pain no sweating', 'en')).toContain('chest_pain');
    expect(denied('chest pain no sweating', 'en')).toContain('sweating');
  });
  it('"chest pain no relief" stays present', () => expect(present('chest pain no relief', 'en')).toContain('chest_pain'));
  it.each(['I have chest pain. No.', 'chest pain? no, it is really bad'])('a stated symptom stays present: %s', (t) => expect(present(t, 'en')).toContain('chest_pain'));
});

describe('#19 hypotheticals and instructions are not reports', () => {
  it.each([['en', 'if I get chest pain what should I do'], ['hi', 'doctor ne bola seene mein dard ho to batana'], ['ta', 'nenju vali vandha enna pannanum']] as [Lang, string][])('BP 180+ and %s %s -> bp_severe only', (lang, t) => {
    const r = tri(t, lang, { bp: { sys: 182, dia: 100 } });
    expect(r.level).toBe('check_today');
  });
  it.each([['en', 'what if I faint'], ['en', 'doctor told me to watch for chest pain'], ['en', 'they said chest pain is a warning sign'], ['hi', 'mujhe kaha agar seene mein dard ho to 108 bulana'],
    ['ta', 'doctor sonnanga nenju vali vandha sollunga'], ['en', 'if you feel breathless call 108 they said']] as [Lang, string][])('%s %s -> LOGGED', (lang, t) => expect(level(t, lang)).toBe('logged'));
  it.each([['hi', 'agar seedhi chadhun to seene mein dard hota hai kya karun'], ['en', 'if I walk I get chest pain what should I do'], ['hi', 'agar mujhe seene mein dard ho raha hai to kya karun']] as [Lang, string][])('habitual or ongoing stays present: %s', (lang, t) => {
    expect(present(t, lang)).toContain('chest_pain');
  });
});

describe('#20 idiomatic passed out / blackout / collapsed', () => {
  it.each(['passed out of college in 1970', 'I passed out from school long ago', 'power blackout last night', 'there was a blackout, no light', 'light chali gayi, blackout tha',
    'blacked out the windows for the heat', 'the roof collapsed', 'the TV collapsed'])('%s -> LOGGED', (t) => expect(level(t, 'en')).toBe('logged'));
  it.each(['sugar 65, passed out of college in 1970', 'sugar 62, power blackout last night'])('%s -> no hypo_symptomatic', (t) => {
    expect(tri(t, 'en', { sugar: { mgdl: 63, kind: 'random' } }).level).not.toBe('emergency');
  });
  it.each(['I collapsed', 'passed out in the bathroom', 'blacked out for a minute'])('stays fainting: %s', (t) => expect(present(t, 'en')).toContain('fainting'));
  it('"light chali gayi" is not chills', () => expect(present('light chali gayi', 'hi')).not.toContain('chills'));
});

describe('#21 confused about a device or the pills', () => {
  it.each(["I'm confused about which tablet is which", 'confused about the app', 'I get confused with these buttons'])('%s -> LOGGED', (t) => expect(level(t, 'en')).toBe('logged'));
  it('with BP 182/100 -> not EMERGENCY', () => expect(tri("I'm confused about which tablet", 'en', { bp: { sys: 182, dia: 100 } }).level).toBe('check_today'));
  it.each(['confused about where I am', 'feeling confused', 'she is confused'])('stays present: %s', (t) => expect(present(t, 'en')).toContain('confusion'));
});

describe('#22 more English denials', () => {
  it.each(['no more chest pain', 'no longer any chest pain', 'chest pain no longer', 'zero chest pain', 'not even a little chest pain', 'no kind of chest pain', 'I have no complaints of chest pain',
    'I do not get chest pain anymore', 'I am free of chest pain now'])('%s -> denied', (t) => {
    expect(denied(t, 'en')).toContain('chest_pain');
    expect(present(t, 'en')).not.toContain('chest_pain');
  });
  it('no more fainting spells', () => expect(denied('no more fainting spells', 'en')).toContain('fainting'));
  it.each(['no, more chest pain today', "I can't get rid of this chest pain", "chest pain I can't take anymore"])('stays present: %s', (t) => expect(present(t, 'en')).toContain('chest_pain'));
});

describe('#23 naming the event', () => {
  it.each(['[en] i think it is a stroke', '[en] stroke', '[hi] stroke aaya', '[hi] brain stroke', '[ta] stroke vandhuchu', '[ta] stroke maadhiri', '[ta] ஸ்ட்ரோக்'])('%s -> stroke EMERGENCY', (x) => {
    const [lang, t] = tag(x);
    expect(flagIds(tri(t, lang))).toContain('stroke_sign');
  });
  it.each(['[en] heart attack', '[hi] heart attack aaya', '[ta] heart attack maadhiri irukku', '[ta] ஹார்ட் அட்டாக்'])('%s -> chest_pain', (x) => {
    const [lang, t] = tag(x);
    expect(present(t, lang)).toContain('chest_pain');
  });
  it('no stroke -> denied', () => expect(level('no stroke', 'en')).toBe('logged'));
  it('not a heart attack -> denied', () => expect(denied('not a heart attack', 'en')).toContain('chest_pain'));
  it.each(['heat stroke', 'sun stroke'])('%s is not a stroke', (t) => expect(level(t, 'en')).not.toBe('emergency'));
});

describe('#24 never had a headache like this', () => {
  it.each(['[hi] aisa sir dard kabhi nahi hua', '[hi] sir dard aisa kabhi nahi hua', '[hi] itna tez sir dard pehle kabhi nahi hua', '[ta] ivlo thalai vali vandhadhe illa',
    '[ta] ippadi thalai vali vandhadhe illa', '[ta] இப்படி தலை வலி வந்ததே இல்ல', '[en] never had a headache like this', '[en] never had such a headache'])('%s -> severe_headache', (x) => {
    const [lang, t] = tag(x);
    expect(present(t, lang)).toContain('severe_headache');
  });
  it.each(['[hi] sir dard nahi hua', '[ta] thalai vali illa', '[en] no headache', '[ta] thalai vali vandhadhe illa'])('%s stays denied', (x) => {
    const [lang, t] = tag(x);
    expect(denied(t, lang)).toContain('headache');
  });
});

describe('#25/#26 chest pressure, heart vali, gas with heaviness, seene par', () => {
  it.each(['[ta] nenju azhuthudhu', '[ta] நெஞ்சு அழுத்துது', '[ta] nenju azhutham', '[ta] nenju azhuthama irukku', '[ta] நெஞ்சு அழுத்தமா இருக்கு', '[ta] heart vali', '[ta] heart la vali',
    '[ta] ஹார்ட் வலி', '[en] gas in the chest, very heavy', '[hi] chest mein gas, bhaari lag raha', '[hi] seene pe dard', '[hi] seene par dard', '[hi] seene par dabav', '[hi] सीने पर दबाव',
    '[hi] seene par bojh sa lag raha', '[hi] seene pe bojh', '[hi] सीने पर बोझ', '[hi] seene mein bojh', '[hi] seene mein khichav ho raha', '[hi] chhati jakad gayi hai', '[hi] chhati jakdi hui hai',
    '[hi] dil baitha ja raha hai'])('%s -> chest_pain', (x) => {
    const [lang, t] = tag(x);
    expect(present(t, lang)).toContain('chest_pain');
  });
  it('gas with heaviness keeps acidity too', () => expect(present('gas in the chest, very heavy', 'en')).toContain('acidity'));
  it('stomach gas and a heavy head is not chest pain', () => expect(present('pet mein gas, sir bhaari', 'hi')).not.toContain('chest_pain'));
  it('"par" still splits a but-clause', () => expect(present('sir dard nahi par chakkar aa raha', 'hi')).toContain('dizziness'));
});

describe('#30 fainting phrasings', () => {
  it.each(['[hi] gash aa gaya tha', '[hi] ghash kha ke gir padi', '[hi] ग़श आ गया', '[hi] bebhosh', '[hi] chakkar khake gir gaye', '[hi] chakkar aaya aur gir gaye',
    '[ta] thala suthi keezha vizhunthutten', '[ta] thala suthi vizhundhuttaanga', '[ta] kannu iruttikittu vandhu vizhunthutten', '[ta] கண் இருட்டுது'])('%s -> fainting', (x) => {
    const [lang, t] = tag(x);
    expect(present(t, lang)).toContain('fainting');
  });
  it.each(['[ta] thalai suthi', '[ta] தலை சுத்தி'])('%s -> dizziness', (x) => { const [lang, t] = tag(x); expect(present(t, lang)).toContain('dizziness'); });
  it('vizhunthuttaanga -> fall only', () => {
    expect(present('vizhunthuttaanga', 'ta')).toContain('fall');
    expect(present('vizhunthuttaanga', 'ta')).not.toContain('fainting');
  });
  it('"pet mein gas aa raha" is not fainting', () => expect(present('pet mein gas aa raha', 'hi')).not.toContain('fainting'));
  it('"a gash on my foot" is not fainting', () => expect(present('I have a gash on my foot', 'en')).not.toContain('fainting'));
});

describe('#31 breathlessness idioms', () => {
  it.each(['[hi] saans chadh rahi hai', '[hi] saans chadh gayi', '[hi] सांस चढ़ रही है', '[hi] saans ruk rahi hai', '[hi] saans atak rahi hai', '[hi] saans atki hui hai', '[hi] saans ukhad rahi hai',
    '[hi] सांस उखड़ रही है', '[ta] swasam vida kashtama irukku', '[ta] swaasam vida mudiyala'])('%s -> breathless', (x) => {
    const [lang, t] = tag(x);
    expect(present(t, lang)).toContain('breathless');
  });
});

describe('#33 seizure, GI bleed, confusion gaps', () => {
  it.each([['[hi] muh se jhaag aa raha tha', 'seizure'], ['[hi] मुंह से झाग', 'seizure'], ['[hi] daanti lag gayi', 'seizure'], ['[hi] ulti mein kaala kaala aaya', 'vomit_blood'],
    ['[hi] kaali tatti', 'black_stool'], ['[hi] tatti kaali aa rahi', 'black_stool'], ['[hi] टट्टी काली आ रही है', 'black_stool'], ['[hi] kaali latrine', 'black_stool'],
    ['[ta] enga irukkomnu theriyala', 'confusion'], ['[ta] ulararaanga', 'confusion'], ['[ta] theliva pesala', 'confusion']])('%s -> %s', (x, id) => {
    const [lang, t] = tag(x);
    expect(present(t, lang)).toContain(id);
  });
  it('frothy urine is not a seizure', () => expect(present('peshab mein jhaag aa raha', 'hi')).not.toContain('seizure'));
});

describe('#34 shaky, high sugar, dry mouth', () => {
  it.each([['[ta] kai kaal nadunguthu', 'tremor_shaky'], ['[ta] udambu nadunguthu', 'tremor_shaky'], ['[ta] nadunguthu', 'tremor_shaky'], ['[ta] kai kaal padharudhu', 'tremor_shaky'],
    ['[hi] haath pair kaanp rahe hain', 'tremor_shaky'], ['[ta] sugar ethiduchu pola', 'sugar_high_feeling'],
    ['[ta] vaai varanduruchu', 'dry_mouth'], ['[ta] vaai varandu irukku', 'dry_mouth'], ['[ta] வாய் வறண்டு போச்சு', 'dry_mouth']])('%s -> %s', (x, id) => {
    const [lang, t] = tag(x);
    expect(present(t, lang)).toContain(id);
  });
  // kampkampi / kapkapi stay chills only: with fever they are rigors, and the fixtures pin them to chills
  it('kampkampi stays chills', () => expect(present('kampkampi ho rahi hai', 'hi')).toEqual(['chills']));
  it('felt dizzy and fell -> fainting', () => expect(present('felt dizzy and fell', 'en')).toContain('fainting'));
  it('felt dizzy when I got up -> no fainting', () => expect(present('um, felt a bit dizzy when I got up', 'en')).not.toContain('fainting'));
});
