// Safety loop round 2: each block names the finding it covers. Utterances are driven through the real engine.
import { describe, it, expect } from 'vitest';
import { newProfile, startCheckin, nextStep, applyAnswer, confirm, skip, finish } from '../src/checkin';
import { extractSymptoms } from '../src/symptoms';
import { assess } from '../src/flags';
import { parseBP } from '../src/parse';
import type { BP, Checkin, Lang, Med, Profile, Sugar } from '../src/types';

const NOW = new Date(2026, 10, 24, 7, 30);
const AMLONG: Med = { id: 'm1', raw: 'Amlong 5', generic: 'amlodipine', drugClass: 'calcium channel blocker (antihypertensive)', strength: '5 mg', forCondition: 'hypertension' };
const prof = (lang: Lang, meds: Med[] = []): Profile => ({ ...newProfile(lang, NOW), age: 70, sex: 'female', conditions: ['hypertension', 'diabetes'], meds });

/** Answer every step in order (unlisted steps: "don't know"), confirm each read-back, finish. */
function run(lang: Lang, answers: Partial<Record<string, string>>, meds: Med[] = []): Checkin {
  let s = startCheckin(prof(lang, meds), [], NOW);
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
const ids = (text: string, lang: Lang, extra: { bp?: BP; sugar?: Sugar } = {}) => tri(text, lang, extra).flags.map((f) => f.id);
const flagIds = (c: Checkin) => c.triage.flags.map((f) => f.id);
const HI_BP = { bp: { sys: 200, dia: 120 } };
const BP190 = { bp: { sys: 190, dia: 120 } };
const BP190_100 = { bp: { sys: 190, dia: 100 } };
const OK_BP = { bp: { sys: 130, dia: 80 } };
const LOW = { sugar: { mgdl: 62, kind: 'random' as const } };
const LOW60 = { sugar: { mgdl: 60, kind: 'random' as const } };

describe('#1 Hindi "not getting better / not stopping / unbearable" keeps the danger sign', () => {
  it.each([
    ['chhati ka dard theek nahi ho raha aur pasina', {}, 'chest_pain_plus'],
    ['seene ka dard thik hi nahi ho raha', HI_BP, 'bp_crisis_symptomatic'],
    ['seene mein dard hai pasina nahi ruk raha', {}, 'chest_pain_plus'],
    ['dard kam nahi ho raha seene ka', HI_BP, 'bp_crisis_symptomatic'],
    ['sir dard sehan nahi ho raha', HI_BP, 'bp_crisis_symptomatic'],
    ['saans theek se nahi aa rahi', HI_BP, 'bp_crisis_symptomatic'],
    ['seene mein dard hai saans theek nahi', {}, 'chest_pain_plus'],
    ['theek se dikh nahi raha', HI_BP, 'bp_crisis_symptomatic'],
  ] as [string, { bp?: BP }, string][])('%s', (t, extra, flag) => {
    expect(ids(t, 'hi', extra)).toContain(flag);
    expect(level(t, 'hi', extra)).toBe('emergency');
  });
  it.each(['seene mein dard nahi hai', 'seene mein dard theek ho gaya'])('a real denial stays denied: %s', (t) => {
    expect(present(t, 'hi')).not.toContain('chest_pain');
  });
});

describe('#2 BP with "on", or with the pulse said first', () => {
  it.each([
    ['BP 180 on 120', 180, 120], ['it is 185 on 105', 185, 105], ['BP 200 on 110', 200, 110], ['150 on 100 this morning and now 200 on 120', 200, 120],
    ['88 pulse 190 by 120', 190, 120], ['BP 88 pulse and 190 by 120', 190, 120],
  ] as [string, number, number][])('%s + breathless -> EMERGENCY', (bp, sys, dia) => {
    const c = run('en', { ...BASE, bp, symptoms: 'breathless' });
    expect(c.bp).toMatchObject({ sys, dia });
    expect(c.triage.level).toBe('emergency');
  });
  it('"88 pulse" alone is not a BP', () => expect(parseBP('88 pulse')).toBeUndefined());
});

describe('#3/#26 chest pain spreading to the arm, shoulder, teeth, or from the chest', () => {
  it.each([
    ['hi', 'seene mein dard baayen haath tak ja raha hai'], ['hi', 'seene mein dard kandhe aur baazu tak'], ['hi', 'seene mein dard dard baayen haath mein bhi'],
    ['ta', 'nenju vali idathu thol vali'], ['ta', 'nenju vali pallu kooda valikkudhu'],
    ['hi', 'dard seene se baayen haath tak ja raha'], ['hi', 'seene se dard uth ke kandhe tak'], ['ta', 'nenjulerndhu kai varaikkum valikkudhu'], ['hi', 'baayen haath mein dard ja raha hai seene se'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(ids(t, lang)).toContain('chest_pain_plus');
  });
  it('"chest pain cant tolerate" is not arm pain', () => expect(present('chest pain cant tolerate', 'en')).not.toContain('arm_jaw_pain'));
});

describe('#4/#28 one-side weakness by function', () => {
  it.each([
    ['hi', 'ek haath kamzor ho gaya'], ['hi', 'haath se cheez gir rahi hai achanak ek haath kamzor'], ['en', 'one hand is weak'], ['en', 'suddenly she cant hold the cup her hand is weak'],
    ['hi', 'left side mein jaan nahi hai'], ['hi', 'daayen haath mein jaan nahi rahi achanak'], ['hi', 'baayan haath bilkul kaam nahi kar raha'], ['hi', 'papa ka ek taraf ka hissa kaam nahi kar raha'],
    ['ta', 'idathu kai kaal sudhama velai seyyala'], ['ta', 'oru kai balam illa'], ['ta', 'kai la ethuvum pidikka mudiyala oru pakkam'], ['en', 'he is dragging his leg'],
    ['hi', 'pair ghaseet ke chal rahe'], ['ta', 'kaal izhuthu izhuthu nadakkaraanga'],
    ['hi', 'aadhe sharir mein jaan nahi hai'], ['hi', 'ek haath aur ek pair sunn pad gaya'], ['hi', 'baayan hissa kaam nahi kar raha'], ['hi', 'haath se cheez gir ja rahi hai achanak'],
    ['ta', 'oru kai mattum sornthu pochu'], ['ta', 'kai la pidi illa, tumbler keezha vizhundhuchu'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('one_side_weakness');
    expect(ids(t, lang)).toContain('stroke_sign');
  });
  it('bilateral "haath pair kamzor" stays generic weakness', () => {
    expect(present('haath pair kamzor', 'hi')).toContain('weakness');
    expect(present('haath pair kamzor', 'hi')).not.toContain('one_side_weakness');
  });
  it('"baayan ghutna dard" is not one-side weakness', () => expect(present('baayan ghutna dard', 'hi')).not.toContain('one_side_weakness'));
});

describe('#5/#25 lost consciousness and unresponsive', () => {
  it.each([
    ['ta', 'appa ku ninaivu thappiduchu'], ['ta', 'appa ku unarvu illa'], ['ta', 'unarvu illama irukkaanga'], ['ta', 'innum kannu muzhikkala'], ['ta', 'amma pesave maattaanga kannu thorakkala'],
    ['hi', 'papa aankh nahi khol rahe'], ['hi', 'koi response nahi de rahe'], ['hi', 'jagane par bhi nahi jaag rahe'], ['hi', 'senseless ho gaye'], ['en', 'we cant wake him up'],
    ['hi', 'koi harkat nahi kar rahe'], ['hi', 'bulane par bhi nahi uth rahe'], ['hi', 'बेसुध पड़े हैं'], ['hi', 'sudh budh nahi hai'], ['hi', 'aankh nahi khol rahe, hila ke dekha phir bhi nahi uthe'],
    ['ta', 'asaivu illama kidakkaanga'], ['ta', 'kooppittaa kooda kann thorakala'], ['ta', 'pesavum illa, kannum thorakala'], ['en', 'not responding when we call'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('unconscious');
    expect(level(t, lang)).toBe('emergency');
  });
  it('"kaal la unarvu illa" is numb feet, not unconscious', () => {
    expect(present('kaal la unarvu illa', 'ta')).not.toContain('unconscious');
  });
});

describe('#6 stroke speech difficulty in plain words', () => {
  it.each([
    ['ta', 'pechu theliva illa'], ['ta', 'pesuradhu puriyala'], ['hi', 'baat saaf nahi bol pa rahe'], ['hi', 'bolte waqt shabd nahi mil rahe'], ['hi', 'jo bol rahe samajh nahi aa raha'],
    ['hi', 'awaaz nahi nikal rahi'], ['en', 'she cant find her words'], ['en', 'his speech is not clear'], ['en', 'she is mumbling'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('slurred_speech');
    expect(ids(t, lang)).toContain('stroke_sign');
  });
  it.each([['ta', 'neenga pesuradhu puriyala'], ['hi', 'aap jo bol rahe samajh nahi aa raha']] as [Lang, string][])('not understanding the app is not a stroke: %s', (lang, t) => {
    expect(present(t, lang)).not.toContain('slurred_speech');
  });
});

describe('#7/#29 face droop as a crooked mouth, lips or drooling', () => {
  it.each([
    ['en', 'her mouth has gone crooked'], ['en', 'her smile is lopsided'], ['en', 'her mouth is pulled to one side'], ['en', 'drooling from one side of mouth'], ['ta', 'vaai konaiyaa pochu'],
    ['hi', 'hont tedhe ho gaye'], ['hi', 'muh se laar gir rahi ek taraf se'],
    ['hi', 'paani peete waqt munh se gir raha'], ['ta', 'thanni kudikkumbodhu vaai oramaa ozhugudhu'], ['en', 'face looks crooked'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('face_droop');
    expect(ids(t, lang)).toContain('stroke_sign');
  });
});

describe('#8/#30 one-eye or half-field vision loss, hazy vision', () => {
  it.each([
    ['en', 'suddenly everything went dark in one eye'], ['en', 'half my vision is gone'], ['hi', 'aankh ke aage parda aa gaya'],
    ['hi', 'ek aankh ki roshni chali gayi'], ['hi', 'achanak dikhai dena band ho gaya'], ['en', 'suddenly can not see from one eye'],
  ] as [Lang, string][])('%s %s -> vision_loss', (lang, t) => {
    expect(present(t, lang)).toContain('vision_loss');
    expect(ids(t, lang)).toContain('stroke_sign');
  });
  it.each([['en', 'my vision is hazy'], ['hi', 'aankhon ke saamne andhera chha gaya']] as [Lang, string][])('%s %s at 200/120 -> EMERGENCY', (lang, t) => {
    expect(ids(t, lang, HI_BP)).toContain('bp_crisis_symptomatic');
  });
});

describe('#9/#31 seizure by a bare "fit" noun, the eyes or the teeth', () => {
  it.each([
    ['en', 'the fit is not stopping'], ['en', 'another fit'], ['en', 'the fit lasted 5 minutes'], ['en', 'his eyes rolled up and he went stiff'],
    ['hi', 'daant bhinch gaye aur aankhen upar chadh gayi'], ['ta', 'udambu muzhusum izhuthuchu'], ['ta', 'kannu mela pochu, pallu kadichukittaanga'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('seizure');
    expect(level(t, lang)).toBe('emergency');
  });
  it.each(['another fit of coughing', 'he is fit and fine'])('idiom: %s', (t) => expect(present(t, 'en')).not.toContain('seizure'));
});

describe('#10/#27 confusion and delirium words', () => {
  it.each([
    ['ta', 'amma romba kuzhambi irukaanga'], ['ta', 'amma olarraanga'], ['en', 'he is delirious'], ['en', 'she doesnt know where she is'], ['ta', 'yaarayum adayaalam theriyala'],
    ['ta', 'amma yaarayum adayaalam kandupidikala'], ['ta', 'enna nadakudhunu theriyala'],
    ['hi', 'kuch bhi bol rahe hain, samajh nahi aa raha'], ['hi', 'din aur raat ka pata nahi chal raha unko'], ['hi', 'bhool gaye ki kahan hain'], ['ta', 'thappu thappaa pesuraar'],
    ['ta', 'pesuradhu puriyala, olaraanga'], ['ta', 'olaraanga'], ['ta', 'ularuraar'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('confusion');
    expect(ids(t, lang, LOW60)).toContain('hypo_symptomatic');
    expect(ids(t, lang, HI_BP)).toContain('bp_crisis_symptomatic');
  });
  it('"kuzhambu" (the curry) is not confusion', () => expect(present('kuzhambu saapten', 'ta')).not.toContain('confusion'));
  it('"dawai lena bhool gaye" is not confusion', () => expect(present('dawai lena bhool gaye', 'hi')).not.toContain('confusion'));
});

describe('#11/#35 vomiting blood by its colour', () => {
  it.each([['hi', 'ulti mein laal laal aaya'], ['ta', 'vaanthi sivappa vandhuchu'], ['en', 'her vomit was red'], ['en', 'vomit is red'], ['ta', 'vaanthi kaapi colour la vandhuchu']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).toContain('vomit_blood');
    expect(level(t, lang)).toBe('emergency');
  });
  it.each(['vomiting, red eyes', 'ulti aur aankhen laal', 'vomiting reduced'])('red elsewhere is not blood: %s', (t) => expect(present(t, 'en')).not.toContain('vomit_blood'));
});

describe('#12/#34 breathlessness and chest words at 200/120', () => {
  it.each([['ta', 'moochu thinaruthu'], ['ta', 'swaasam muttudhu'], ['hi', 'seena jakda hua hai'], ['en', 'chest is burning and heavy'], ['en', 'chest side pain']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(ids(t, lang, HI_BP)).toContain('bp_crisis_symptomatic');
  });
  it.each([['hi', 'lete hue saans nahi aati, baithna padta hai'], ['ta', 'padutha moochu varala, ukkaandhaa dhaan'], ['ta', 'moochu mutti pochu']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang).some((x) => x === 'breathless' || x === 'breathless_rest')).toBe(true);
    expect(ids(t, lang, OK_BP)).toContain('red_flag_symptom');
    expect(level(t, lang, BP190_100)).toBe('emergency');
  });
});

describe('#13 seizure medicine or an old fit is history', () => {
  it.each([
    ['ta', 'fits maathirai pottachu, BP maathirai pottachu'], ['hi', 'haan, mirgi ki goli bhi le li'], ['en', 'yes, took my seizure tablet and BP tablet'], ['hi', 'mirgi ki dawai roz leta hun'],
    ['ta', 'fits maathirai saapduren'], ['en', 'I had a seizure 10 years ago'], ['ta', '10 varusham munnaadi fits vandhuchu'], ['hi', '5 saal pehle mirgi ke daure padte the, ab band'],
    ['en', 'I used to have fits as a child'], ['en', 'the bank sent a seizure notice for the land'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).not.toContain('seizure');
    expect(level(t, lang)).not.toBe('emergency');
  });
  it.each([['ta', 'fits vandhuchu, maathirai kuduthom'], ['hi', 'mirgi ka daura pada, goli di'], ['ta', 'fits maathirai saapduren, aana innaikku fits vandhuchu'], ['en', 'had a fit this morning']] as [Lang, string][])(
    'a fit now stays EMERGENCY: %s %s', (lang, t) => expect(ids(t, lang)).toContain('seizure'));
  it('at the meds step the medicine is taken and there is no EMERGENCY', () => {
    const c = run('hi', { ...BASE, meds: 'haan, mirgi ki goli bhi le li', symptoms: 'kuch nahi' }, [AMLONG]);
    expect(c.medsTaken.m1).toBe(true);
    expect(c.triage.level).not.toBe('emergency');
  });
});

describe('#14 the bare word "stroke" in a question, fear, prevention, idiom or a death', () => {
  it.each([
    ['en', 'what are the signs of a stroke?'], ['en', 'is dizziness a sign of stroke'], ['en', 'I am worried about getting a stroke'], ['hi', 'stroke se dar lagta hai'], ['hi', 'kya chakkar stroke ka lakshan hai'],
    ['en', 'my doctor wants to prevent stroke, so aspirin'], ['en', 'yes, took the stroke prevention tablet'], ['en', 'my mother died of stroke'], ['ta', 'enga amma stroke la iranthaanga'],
    ['en', 'what a stroke of luck'], ['en', 'my grandson plays tennis, his backhand stroke is good'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).not.toContain('stroke_suspected');
    expect(level(t, lang)).not.toBe('emergency');
  });
  it.each([['en', 'I am worried she is having a stroke'], ['en', 'she has signs of a stroke'], ['hi', 'papa ko stroke aaya'], ['ta', 'stroke vandhuchu'], ['en', 'is it a stroke']] as [Lang, string][])(
    'a stroke now stays EMERGENCY: %s %s', (lang, t) => expect(ids(t, lang)).toContain('stroke_sign'));
});

describe('#15 unconscious cues on phones, apps, offices, getting up early', () => {
  it.each(['app is not responding', 'the phone is not responding', 'no response from the hospital about my report', 'my son is not answering, busy at work', 'I am not getting up early these days',
    'knee pain, not getting up from chair easily', 'grandson wont wake up for school', 'I unconsciously skipped my tablet', 'slept like a log, totally unconscious'])('%s', (t) => {
    expect(present(t, 'en')).not.toContain('unconscious');
    expect(level(t, 'en')).not.toBe('emergency');
  });
  it.each(['papa not responding', 'she wont wake up', 'amma not waking up', 'no response from amma when I call her'])('stays EMERGENCY: %s', (t) => expect(ids(t, 'en')).toContain('unconscious'));
});

describe('#16 the one-side rule stays in its clause and skips trunk pain; a local cause is not a stroke', () => {
  it.each([['hi', 'kamzori hai, right side mein dard'], ['en', 'weakness, and pain in my right side of tummy'], ['en', 'weak and tired, the left side of my back hurts']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).not.toContain('one_side_weakness');
    expect(level(t, lang)).not.toBe('emergency');
  });
  it.each([['en', 'left leg weak since knee replacement'], ['en', 'slept on my left arm and it went numb for a minute'], ['hi', 'right hand mein jhunjhuni, mobile chalane se']] as [Lang, string][])(
    'local cause -> check today: %s %s', (lang, t) => expect(level(t, lang)).toBe('check_today'));
  it.each([['hi', 'kamzori hai, left side mein'], ['en', 'left side weak, suddenly'], ['en', 'right arm weak and mouth drooping'], ['en', 'left leg weak since knee replacement, suddenly worse']] as [Lang, string][])(
    'stays EMERGENCY: %s %s', (lang, t) => expect(ids(t, lang)).toContain('stroke_sign'));
});

describe('#17 Tamil negative past "-ala" after a u-ending verb', () => {
  it.each(['mugam saanjala', 'mayangi vizhala', 'naan mayangi vizhala'])('%s -> denied', (t) => {
    expect(present(t, 'ta')).toEqual([]);
    expect(level(t, 'ta', LOW)).not.toBe('emergency');
  });
  it.each([['mugam saanji irukku', 'face_droop'], ['mayangi vizhundhen', 'fainting'], ['nenjala vali', 'chest_pain']])('%s stays present', (t, id) => expect(present(t, 'ta')).toContain(id));
});

describe('#18 true denials', () => {
  it.each([['ta', 'nenju vali varave illa'], ['en', 'chest pain? not today'], ['en', "I don't think I have chest pain"]] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).not.toContain('chest_pain');
    expect(ids(t, lang, BP190)).not.toContain('bp_crisis_symptomatic');
    expect(ids(t, lang, BP190)).toContain('bp_severe');
  });
  it.each([['en', 'chest pain all over'], ['ta', 'nenju vali innum pogala'], ['en', 'chest pain not gone'], ['en', 'no, I have chest pain']] as [Lang, string][])('stays present: %s %s', (lang, t) => expect(present(t, lang)).toContain('chest_pain'));
  it('"pechu varave illa" is still slurred speech', () => expect(present('pechu varave illa', 'ta')).toContain('slurred_speech'));
});

describe('#19 someone else, or a relative\'s death', () => {
  it.each([
    ['hi', 'bagal wale uncle behosh ho gaye'], ['en', 'the man in the next bed had a seizure'], ['en', 'my cousin had a stroke'], ['en', 'the lady next door fainted yesterday'],
    ['en', 'my colleague fainted at the temple'], ['en', 'someone fainted in the queue at the bank'], ['hi', 'saamne wali aunty ko chakkar aake gir gayi'], ['ta', 'ethir veettu paati mayangi vizhundhutaanga'],
    ['ta', 'kovil la oruvar mayangi vizhundhaar'], ['en', 'my father died of heart attack at 60'], ['hi', 'papa ki maut heart attack se hui thi'], ['ta', 'appa heart attack la poitaaru'], ['en', 'my brother died of a heart attack'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(level(t, lang)).toBe('logged');
    expect(level(t, lang, LOW)).not.toBe('emergency');
    expect(level(t, lang, BP190)).not.toBe('emergency');
  });
  it.each([['hi', 'uncle behosh ho gaye'], ['en', 'someone help, papa fainted'], ['ta', 'appa mayangi poitaaru'], ['en', 'I almost died, chest pain']] as [Lang, string][])(
    'stays triaged: %s %s', (lang, t) => expect(level(t, lang)).not.toBe('logged'));
});

describe('#20 a past heart attack, a heart-attack fear, an old faint', () => {
  it.each([
    ['en', 'I had a heart attack in 2019'], ['hi', '2 saal pehle heart attack aaya tha'], ['hi', 'pichle saal heart attack aaya tha'], ['hi', '3 saal pehle dil ka daura pada tha'],
    ['ta', 'pona varusham heart attack vandhuchu'], ['en', "I'm scared of heart attack"], ['hi', 'heart attack ka dar hai'], ['en', 'I nearly had a heart attack when I saw the electricity bill'],
    ['en', 'fainted once 20 years ago'], ['hi', 'pichle mahine behosh hua tha'], ['ta', 'pona maasam mayangi vizhundhen'], ['en', 'years ago I collapsed once'],
  ] as [Lang, string][])('%s %s', (lang, t) => {
    expect(level(t, lang)).toBe('logged');
    expect(level(t, lang, BP190)).not.toBe('emergency');
    expect(level(t, lang, LOW)).not.toBe('emergency');
  });
  it.each([['en', "I'm scared I'm having a heart attack"], ['hi', 'heart attack aaya'], ['hi', 'seene mein dard 2 saal se']] as [Lang, string][])(
    'stays triaged: %s %s', (lang, t) => expect(level(t, lang)).not.toBe('logged'));
});

describe('#21 speech and vision with a plain non-neuro cause', () => {
  it.each([['en', "throat is sore, can't speak loudly"], ['hi', 'gala kharab hai, bol nahi pa raha'], ['ta', 'thonda vali, pesa mudiyala'], ['en', "had a tooth pulled, can't talk properly"],
    ['en', 'new dentures, cant speak properly yet'], ['ta', 'romba busy, pesa mudiyala'], ['en', "power cut, can't see anything"], ['en', "can't see the TV, the screen is broken"]] as [Lang, string][])('%s %s', (lang, t) => {
    expect(level(t, lang)).not.toBe('emergency');
  });
  it.each([['en', "suddenly can't speak"], ['hi', 'gala kharab, aur achanak bol nahi pa raha'], ['en', 'words coming out wrong'], ['ta', 'kannu thideernu theriyala']] as [Lang, string][])(
    'stays EMERGENCY: %s %s', (lang, t) => expect(ids(t, lang)).toContain('stroke_sign'));
});

describe('#22 Tamil gum or nose blood plus "feels like vomiting"', () => {
  it.each(['pal thekkum bodhu ratham varudhu, vaanthi varra maadhiri irukku', 'mookula ratham vandhuchu, vaanthi maadhiri'])('%s', (t) => {
    expect(present(t, 'ta')).not.toContain('vomit_blood');
    expect(level(t, 'ta')).not.toBe('emergency');
  });
  it.each(['vaanthi vandhuchu, ratham ah irundhuchu', 'vaanthi la ratham'])('stays EMERGENCY: %s', (t) => expect(present(t, 'ta')).toContain('vomit_blood'));
});

describe('#23 hypotheticals without if/agar', () => {
  it.each([['en', 'doctor said watch out for slurred speech'], ['hi', 'seene mein dard ho jaaye to kya karun'], ['ta', 'nenju vali vandhaal enna pannanum'], ['en', 'in case of chest pain what should I do'],
    ['en', 'what should I do in case I faint'], ['en', 'suppose I get chest pain at night, whom do I call']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(level(t, lang)).toBe('logged');
    expect(level(t, lang, BP190)).not.toBe('emergency');
    expect(level(t, lang, LOW)).not.toBe('emergency');
  });
  it.each([['hi', 'kabhi kabhi seene mein dard hota hai'], ['ta', 'nenju vali, aanaal konjam thaan']] as [Lang, string][])('stays present: %s %s', (lang, t) => expect(present(t, lang)).toContain('chest_pain'));
});

describe('#24 confused about a date or which tablet', () => {
  it.each([['en', 'I am confused about my appointment date'], ['en', 'confused which tablet is for sugar'], ['hi', 'dawai ko lekar confusion hai'], ['ta', 'maathirai vishayathula konjam kuzhappam']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(present(t, lang)).not.toContain('confusion');
    expect(level(t, lang, BP190)).not.toBe('emergency');
  });
  it.each([['en', 'confused'], ['ta', 'kuzhappama irukku'], ['en', 'confused, doesnt know where she is']] as [Lang, string][])('stays confusion: %s %s', (lang, t) => expect(present(t, lang)).toContain('confusion'));
});

describe('#32 pakkavaadham spellings', () => {
  it('pakkavaadham vandhuduchu -> EMERGENCY', () => expect(ids('pakkavaadham vandhuduchu', 'ta')).toContain('stroke_sign'));
  it('pazhaya pakkavaadham -> past_stroke only', () => {
    expect(present('pazhaya pakkavaadham', 'ta')).toContain('past_stroke');
    expect(level('pazhaya pakkavaadham', 'ta')).not.toBe('emergency');
  });
});

describe('#33 severe-headache idioms', () => {
  it.each([['hi', 'sir dard se phata ja raha'], ['hi', 'sir mein hathode jaise lag rahe'], ['hi', 'sir mein hathoda chal raha'], ['ta', 'thala therikkudhu'], ['ta', 'thalai vinvinnu therikkudhu']] as [Lang, string][])('%s %s', (lang, t) => {
    expect(ids(t, lang, BP190_100)).toContain('bp_crisis_symptomatic');
    expect(ids(t, lang, OK_BP)).toContain('red_flag_symptom');
  });
});

describe('#36 chhati mein jalan is acidity', () => {
  it('chhati mein jalan', () => expect(present('chhati mein jalan', 'hi')).toContain('acidity'));
});
