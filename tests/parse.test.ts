import { describe, it, expect } from 'vitest';
import {
  parseNumber, parseBP, parseSugar, parseYesNo, isDontKnow, parseConditions, parseAge, parseSex, parsePhone,
  parseDuration, sayNumber, LEXICON_CONFLICTS,
} from '../src/parse';
import { LANGS } from '../src/types';

const each = <T>(rows: [string, T][], fn: (input: string, want: T) => void) =>
  rows.forEach(([i, w]) => it(`${JSON.stringify(i)} -> ${JSON.stringify(w)}`, () => fn(i, w)));

describe('number lexicon', () => {
  it('no spelling maps to two different numbers', () => expect(LEXICON_CONFLICTS).toEqual([]));
});

describe('parseNumber: Tamil script + Tanglish', () => {
  each<number>([
    ['onnu', 1], ['rendu', 2], ['moonu', 3], ['naalu', 4], ['anju', 5], ['aaru', 6], ['ezhu', 7], ['ettu', 8],
    ['ombodhu', 9], ['pathu', 10], ['irubadhu', 20], ['nooru', 100], ['thonnooru', 90], ['irunooru', 200],
    ['nooththi enbadhu', 180], ['nooru enbathu', 180], ['nootrampathu', 150], ['nooththambadhu', 150], ['நூத்தம்பது', 150], ['nootri pathu', 110], ['enbaththi anju', 85],
    ['nooththi enbaththi anju', 185], ['nooththi thonnooru', 190], ['irunootri pathu', 210],
    ['arubadhu', 60], ['ezhubathu', 70], ['aimbadhu', 50], ['muppadhu', 30], ['naarpadhu', 40],
    ['ஒன்று', 1], ['ரெண்டு', 2], ['மூணு', 3], ['பத்து', 10], ['தொண்ணூறு', 90], ['நூறு', 100],
    ['நூற்றி எண்பது', 180], ['நூத்தி எம்பது', 180], ['இருநூறு', 200], ['இருநூற்றி பத்து', 210],
    ['எழுபத்தி இரண்டு', 72], ['நூற்றியெண்பது', 180], ['இருபத்தைந்து', 25], ['ஐநூறு', 500],
    ['டூ ஹண்ட்ரட்', 200], ['ஒன் எய்ட்டி', 180],
  ], (i, w) => expect(parseNumber(i)).toBe(w));
});

describe('parseNumber: Hindi Devanagari + Hinglish', () => {
  each<number>([
    ['ek sau assi', 180], ['nabbe', 90], ['pachaas', 50], ['dedh sau', 150], ['dhai sau', 250], ['sau', 100],
    ['do sau das', 210], ['sava sau', 125], ['paune do sau', 175], ['saadhe teen sau', 350],
    ['chaurasi', 84], ['bahattar', 72], ['unnis', 19], ['sattar', 70], ['saath', 60], ['saat', 7],
    ['एक सौ अस्सी', 180], ['नब्बे', 90], ['पचास', 50], ['डेढ़ सौ', 150], ['ढाई सौ', 250], ['सौ', 100],
    ['दो सौ दस', 210], ['एक सौ चालीस', 140], ['पचहत्तर', 75], ['निन्यानबे', 99], ['छियासठ', 66],
    ['वन एटी', 180],
  ], (i, w) => expect(parseNumber(i)).toBe(w));
});

describe('parseNumber: English, digits, decimals', () => {
  each<number>([
    ['one eighty', 180], ['a hundred and forty', 140], ['two ten', 210], ['one hundred eighty', 180],
    ['ninety', 90], ['one forty five', 145], ['one oh five', 105], ['seventy two', 72], ['two hundred', 200],
    ['180', 180], ['5.6', 5.6], ['five point six', 5.6],
    ['१८०', 180], ['௧௮௦', 180], ['১৮০', 180], ['౧౮౦', 180], ['೧೮೦', 180],
  ], (i, w) => expect(parseNumber(i)).toBe(w));
  it('nothing -> undefined', () => {
    expect(parseNumber('')).toBeUndefined();
    expect(parseNumber('thalai vali illa')).toBeUndefined();
    expect(parseNumber('so I went to the shop')).toBeUndefined();
  });
});

describe('parseNumber: bn / te / kn / mr core', () => {
  each<number>([
    ['এক', 1], ['দশ', 10], ['আশি', 80], ['নব্বই', 90], ['একশো আশি', 180], ['দুশো', 200], ['পঁচাত্তর', 75],
    ['eksho ashi', 180], ['nobboi', 90],
    ['ఒకటి', 1], ['పది', 10], ['ఎనభై', 80], ['తొంభై', 90], ['నూట ఎనభై', 180], ['రెండు వందలు', 200], ['వంద', 100],
    ['nuta enabhai', 180], ['tombhai', 90],
    ['ಒಂದು', 1], ['ಹತ್ತು', 10], ['ಎಂಬತ್ತು', 80], ['ತೊಂಬತ್ತು', 90], ['ನೂರ ಎಂಬತ್ತು', 180], ['ನೂರೆಂಬತ್ತು', 180],
    ['ಇನ್ನೂರು', 200], ['ಎಂಬತ್ತೈದು', 85], ['nooru embattu', 180],
    ['एक', 1], ['दहा', 10], ['ऐंशी', 80], ['नव्वद', 90], ['एकशे ऐंशी', 180], ['शंभर', 100], ['दोनशे', 200],
    ['दीडशे', 150], ['ekshe ainshi', 180],
  ], (i, w) => expect(parseNumber(i)).toBe(w));
});

describe('sayNumber round-trips through parseNumber in every language', () => {
  for (const lang of LANGS) {
    it(`${lang}: 1..300 all spoken and parsed back`, () => {
      const bad: string[] = [];
      for (let n = 1; n <= 300; n++) {
        const s = sayNumber(n, lang);
        if (!s || parseNumber(s) !== n) bad.push(`${n}=>${s}=>${s && parseNumber(s)}`);
      }
      expect(bad).toEqual([]);
    });
    it(`${lang}: 301..999 parse back`, () => {
      const bad: string[] = [];
      for (let n = 301; n <= 999; n++) {
        const s = sayNumber(n, lang);
        if (s && parseNumber(s) !== n) bad.push(`${n}=>${s}=>${parseNumber(s)}`);
      }
      expect(bad).toEqual([]);
    });
  }
  it('uses the native script', () => {
    expect(sayNumber(180, 'ta')).toMatch(/[஀-௿]/);
    expect(sayNumber(180, 'hi')).toMatch(/[ऀ-ॿ]/);
    expect(sayNumber(180, 'en')).toBe('one hundred eighty');
  });
});

describe('parseBP', () => {
  each<{ sys: number; dia: number; pulse?: number } | undefined>([
    ['180 by 90', { sys: 180, dia: 90 }],
    ['180/90', { sys: 180, dia: 90 }],
    ['180 / 90', { sys: 180, dia: 90 }],
    ['180-90', { sys: 180, dia: 90 }],
    ['18090', { sys: 180, dia: 90 }],
    ['12080', { sys: 120, dia: 80 }],
    ['one eighty by ninety', { sys: 180, dia: 90 }],
    ['one forty over ninety', { sys: 140, dia: 90 }],
    ['a hundred and forty over ninety', { sys: 140, dia: 90 }],
    ['upar 150 neeche 90', { sys: 150, dia: 90 }],
    ['neeche 90 upar 150', { sys: 150, dia: 90 }],
    ['mela 150 keezha 90', { sys: 150, dia: 90 }],
    ['மேல 150 கீழ 90', { sys: 150, dia: 90 }],
    ['ऊपर 150 नीचे 90', { sys: 150, dia: 90 }],
    ['BP 140 90 pulse 82', { sys: 140, dia: 90, pulse: 82 }],
    ['140 90 82', { sys: 140, dia: 90, pulse: 82 }],
    ['nooththi enbadhu by thoNNooru', { sys: 180, dia: 90 }],
    ['nooththi enbadhu thonnooru', { sys: 180, dia: 90 }],
    ['நூத்தி எம்பது பை தொண்ணூறு', { sys: 180, dia: 90 }],
    ['ek sau assi by nabbe', { sys: 180, dia: 90 }],
    ['एक सौ अस्सी बटा नब्बे', { sys: 180, dia: 90 }],
    ['BP 150 by 90, sugar 180, maathirai pottachu', { sys: 150, dia: 90 }],
    ['sugar 210 BP 150 by 95', { sys: 150, dia: 95 }],
    ['BP 160 by 100 nabz 88', { sys: 160, dia: 100, pulse: 88 }],
    ['१४०/९०', { sys: 140, dia: 90 }],
    ['বিপি একশো চল্লিশ বাই নব্বই', { sys: 140, dia: 90 }],
    ['నూట నలభై బై తొంభై', { sys: 140, dia: 90 }],
    ['ನೂರ ನಲವತ್ತು ಬೈ ತೊಂಬತ್ತು', { sys: 140, dia: 90 }],
    ['एकशे चाळीस बाय नव्वद', { sys: 140, dia: 90 }],
    ['140 by 90-ku', { sys: 140, dia: 90 }],
    // implausible or ambiguous
    ['90 by 180', undefined],
    ['300 by 90', undefined],
    ['180 by 20', undefined],
    ['180', undefined],
    ['sugar 210', undefined],
    ['theriyaadhu', undefined],
    ['1809', undefined],
  ], (i, w) => expect(parseBP(i)).toEqual(w));
});

describe('parseSugar', () => {
  each<{ mgdl: number; kind: string } | undefined>([
    ['Sugar 210, saapdradhukku munnaadi', { mgdl: 210, kind: 'fasting' }],
    ['sugar 210 fasting', { mgdl: 210, kind: 'fasting' }],
    ['saapdradhukku munnaadi 210', { mgdl: 210, kind: 'fasting' }],
    ['verum vayithula 140', { mgdl: 140, kind: 'fasting' }],
    ['வெறும் வயித்துல நூத்தி நாப்பது', { mgdl: 140, kind: 'fasting' }],
    ['சுகர் 210 சாப்பிடுறதுக்கு முன்னாடி', { mgdl: 210, kind: 'fasting' }],
    ['khaali pet 130', { mgdl: 130, kind: 'fasting' }],
    ['sugar do sau das khaane se pehle', { mgdl: 210, kind: 'fasting' }],
    ['शुगर एक सौ साठ खाने से पहले', { mgdl: 160, kind: 'fasting' }],
    ['khaane ke baad 250', { mgdl: 250, kind: 'post_meal' }],
    ['खाने के बाद दो सौ पचास', { mgdl: 250, kind: 'post_meal' }],
    ['saapta apram 220', { mgdl: 220, kind: 'post_meal' }],
    ['PP 180', { mgdl: 180, kind: 'post_meal' }],
    ['after food 190', { mgdl: 190, kind: 'post_meal' }],
    ['sugar one forty', { mgdl: 140, kind: 'random' }],
    ['210', { mgdl: 210, kind: 'random' }],
    ['two ten', { mgdl: 210, kind: 'random' }],
    ['BP 150 by 90, sugar 180, maathirai pottachu', { mgdl: 180, kind: 'random' }],
    ['sugar 180 BP 150 by 90', { mgdl: 180, kind: 'random' }],
    ['fasting sugar 7.8 mmol', { mgdl: 141, kind: 'fasting' }],
    ['সুগার দুশো খালি পেটে', { mgdl: 200, kind: 'fasting' }],
    ['షుగర్ 180 తిన్న తర్వాత', { mgdl: 180, kind: 'post_meal' }],
    ['ಶುಗರ್ 160', { mgdl: 160, kind: 'random' }],
    ['शुगर 140 उपाशी पोटी', { mgdl: 140, kind: 'fasting' }],
    // not sugar
    ['180 by 90', undefined],
    ['BP 150 90', undefined],
    ['sugar 900', { mgdl: 900, kind: 'random' }], // lab values above a meter's range are real (range widened to 10-1000)
    ['sugar 1200', undefined],
    ['sugar 5', undefined],
    ['theriyaadhu', undefined],
  ], (i, w) => expect(parseSugar(i)).toEqual(w));
});

describe('parseYesNo', () => {
  each<'yes' | 'no' | null>([
    ['aamaa', 'yes'], ['ஆமா', 'yes'], ['ஆம்', 'yes'], ['ஆமாம்', 'yes'], ['sari', 'yes'], ['சரி', 'yes'],
    ['pottachu', 'yes'], ['pottuten', 'yes'], ['போட்டாச்சு', 'yes'], ['ஆமா போட்டேன்', 'yes'],
    ['illa', 'no'], ['இல்ல', 'no'], ['இல்லை', 'no'], ['podala', 'no'], ['போடல', 'no'], ['maranthutten', 'no'],
    ['haan', 'yes'], ['ji', 'yes'], ['haanji', 'yes'], ['le li', 'yes'], ['हाँ', 'yes'], ['हां जी', 'yes'], ['ले ली', 'yes'],
    ['nahi', 'no'], ['nahin', 'no'], ['nahi li', 'no'], ['bhool gaya', 'no'], ['नहीं', 'no'], ['भूल गई', 'no'],
    ['yes', 'yes'], ['yeah', 'yes'], ['correct', 'yes'], ['yes I took it', 'yes'], ['ok', 'yes'],
    ['no', 'no'], ['nope', 'no'], ['not yet', 'no'], ["I didn't take it", 'no'], ['forgot', 'no'],
    ['হ্যাঁ', 'yes'], ['না', 'no'], ['అవును', 'yes'], ['లేదు', 'no'], ['ಹೌದು', 'yes'], ['ಇಲ್ಲ', 'no'],
    ['हो', 'yes'], ['होय', 'yes'], ['नाही', 'no'],
    // bare Hindi past tense (engine-c request)
    ['BP ki goli li', 'yes'], ['goli li', 'yes'], ['BP tablet liya', 'yes'], ['li', 'yes'], ['liye', 'yes'], ['liya hai', 'yes'],
    ['ली', 'yes'], ['लिया', 'yes'], ['ली है', 'yes'], ['बीपी की गोली ली', 'yes'],
    ['nahi li', 'no'], ['goli nahi li', 'no'], ['नहीं ली', 'no'], ['goli li nahi', 'no'], ['li? nahi, bhool gaya', 'no'],
    ['illa illa pottachu', 'yes'], ['haan ji nahi li', 'no'], ['sari illa', 'no'],
    ['theriyaadhu', null], ['pata nahi', null], ["I don't know", null], ['', null], ['nooththi enbadhu', null],
  ], (i, w) => expect(parseYesNo(i)).toBe(w));
});

describe('isDontKnow', () => {
  each<boolean>([
    ['theriyaadhu', true], ['theriyala', true], ['தெரியாது', true], ['தெரியல', true], ['BP paakala', true],
    ['pata nahi', true], ['nahi pata', true], ['पता नहीं', true], ['मालूम नहीं', true],
    ["don't know", true], ['dont know', true], ['not sure', true], ["didn't check", true], ['skip', true],
    ['জানি না', true], ['తెలియదు', true], ['ಗೊತ್ತಿಲ್ಲ', true], ['माहित नाही', true],
    ['180 by 90', false], ['aamaa', false], ['nahi', false], ['', false],
  ], (i, w) => expect(isDontKnow(i)).toBe(w));
});

describe('parseConditions', () => {
  each<{ conditions: string[]; none: boolean }>([
    ['sugar irukku, BP irukku', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['sugar, BP irukku', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['சுகர் பிரஷர் இருக்கு', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['சர்க்கரை நோய்', { conditions: ['diabetes'], none: false }],
    ['sugar illa, BP irukku', { conditions: ['hypertension'], none: false }],
    ['thyroid', { conditions: ['thyroid'], none: false }],
    ['dil ki bimari', { conditions: ['heart_disease'], none: false }],
    ['kidney problem', { conditions: ['kidney_disease'], none: false }],
    ['mujhe sugar aur BP hai', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['शुगर और बीपी', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['मधुमेह और दमा', { conditions: ['diabetes', 'asthma_copd'], none: false }],
    ['high blood pressure and cholesterol', { conditions: ['hypertension', 'high_cholesterol'], none: false }],
    ['I had a stroke last year', { conditions: ['stroke_history'], none: false }],
    ['lakwa hua tha', { conditions: ['stroke_history'], none: false }],
    ['பக்கவாதம்', { conditions: ['stroke_history'], none: false }],
    ['heart attack vandhuchu, stent pottirukku', { conditions: ['heart_disease'], none: false }],
    ['asthma', { conditions: ['asthma_copd'], none: false }],
    ['no sugar, only BP', { conditions: ['hypertension'], none: false }],
    ['diabetes and hypertension', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['সুগার আর প্রেশার', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['షుగర్ బీపీ ఉంది', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['ಶುಗರ್ ಮತ್ತು ಬಿಪಿ', { conditions: ['diabetes', 'hypertension'], none: false }],
    ['थायरॉईड आहे', { conditions: ['thyroid'], none: false }],
    ['onnum illa', { conditions: [], none: true }],
    ['ஒன்னும் இல்ல', { conditions: [], none: true }],
    ['kuch nahi', { conditions: [], none: true }],
    ['कोई बीमारी नहीं', { conditions: [], none: true }],
    ['nothing', { conditions: [], none: true }],
    ['none', { conditions: [], none: true }],
    ['blah', { conditions: [], none: false }],
  ], (i, w) => expect(parseConditions(i)).toEqual(w));
});

describe('parseAge', () => {
  each<number | undefined>([
    ['72', 72], ['72 vayasu', 72], ['ezhubaththi rendu vayasu', 72], ['எழுபத்தி ரெண்டு வயசு', 72],
    ['bahattar saal', 72], ['बहत्तर साल', 72], ['seventy two years', 72], ['I am 66 years old', 66],
    ['66 saal ki hoon', 66], ['வயசு 80', 80], ['200', undefined], ['', undefined],
  ], (i, w) => expect(parseAge(i)).toBe(w));
});

describe('parseSex', () => {
  each<string | undefined>([
    ['female', 'female'], ['woman', 'female'], ['pombala', 'female'], ['பெண்', 'female'], ['महिला', 'female'],
    ['aurat', 'female'], ['lady', 'female'], ['paati', 'female'],
    ['male', 'male'], ['man', 'male'], ['aambala', 'male'], ['ஆண்', 'male'], ['पुरुष', 'male'], ['aadmi', 'male'],
    ['72, female', 'female'], ['ezhubathu vayasu pombala', 'female'], ['other', 'other'],
    ['মহিলা', 'female'], ['పురుషుడు', 'male'], ['ಮಹಿಳೆ', 'female'], ['स्त्री', 'female'],
    ['', undefined], ['blah', undefined],
  ], (i, w) => expect(parseSex(i)).toBe(w));
});

describe('parsePhone', () => {
  each<{ phone?: string; name?: string }>([
    ['9840012345', { phone: '9840012345' }],
    ['98400 12345', { phone: '9840012345' }],
    ['+91 98400 12345', { phone: '9840012345' }],
    ['098400 12345', { phone: '9840012345' }],
    ['nine eight four zero zero one two three four five', { phone: '9840012345' }],
    ['nine eight four double zero one two three four five', { phone: '9840012345' }],
    ['nine triple five zero one two three four five', { phone: '9555012345' }],
    ['ombodhu ettu naalu poojyam poojyam onnu rendu moonu naalu anju', { phone: '9840012345' }],
    ['ஒன்பது எட்டு நாலு பூஜ்ஜியம் பூஜ்ஜியம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து', { phone: '9840012345' }],
    ['nau aath chaar shunya shunya ek do teen chaar paanch', { phone: '9840012345' }],
    ['नौ आठ चार शून्य शून्य एक दो तीन चार पांच', { phone: '9840012345' }],
    ['en paiyan Karthik, 98400 12345', { phone: '9840012345', name: 'Karthik' }],
    ['mera beta Rohit 9876543210', { phone: '9876543210', name: 'Rohit' }],
    ['my son rohit nine eight seven six five four three two one zero', { phone: '9876543210', name: 'Rohit' }],
    ['என் பையன் கார்த்திக் 9840012345', { phone: '9840012345', name: 'கார்த்திக்' }],
    ['ninety eight four zero zero one two three four five', { phone: '9840012345' }],
    ['en paiyan Karthik', { name: 'Karthik' }],
    ['12345', {}],
    ['1234567890', {}],
    ['', {}],
  ], (i, w) => expect(parsePhone(i)).toEqual(w));
});

describe('parseDuration (days)', () => {
  each<number | undefined>([
    ['3 days', 3], ['moonu naala', 3], ['மூணு நாளா', 3], ['teen din se', 3], ['तीन दिन से', 3],
    ['two weeks', 14], ['oru vaaram', 7], ['ek hafte se', 7], ['a week', 7], ['ek mahina', 30],
    ['since yesterday', 1], ['nethu lerundhu', 1], ['kal se', 1], ['blah', undefined],
  ], (i, w) => expect(parseDuration(i)).toBe(w));
});

describe('typed hyphenated number words (lead fix)', () => {
  it('reads twenty-one as 21, not 20', () => {
    expect(parseNumber('twenty-one')).toBe(21);
    expect(parseNumber('one hundred and twenty-one')).toBe(121);
    expect(parseBP('180-90')).toEqual({ sys: 180, dia: 90 });
  });
});
