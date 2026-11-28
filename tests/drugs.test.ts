import { describe, it, expect } from 'vitest';
import { BRANDS, parseMeds } from '../src/drugs';

const gen = (t: string) => parseMeds(t).meds.map((m) => m.generic ?? `class:${m.drugClass}`);

describe('BRANDS table', () => {
  it('has at least 150 brands', () => expect(BRANDS.length).toBeGreaterThanOrEqual(150));
  it('every brand has a generic and a class; brand names are unique', () => {
    const seen = new Set<string>();
    for (const b of BRANDS) {
      expect(b.generic, b.brand).toBeTruthy();
      expect(b.drugClass, b.brand).toBeTruthy();
      expect(seen.has(b.brand.toLowerCase()), `duplicate ${b.brand}`).toBe(false);
      seen.add(b.brand.toLowerCase());
    }
  });
  it('no alias points at two different brands', () => {
    const owner = new Map<string, string>();
    for (const b of BRANDS) for (const a of [b.brand, ...b.aliases]) {
      const k = a.toLowerCase().replace(/[\s-]+/g, ' ').trim();
      const prev = owner.get(k);
      expect(prev === undefined || prev === b.brand, `${a}: ${prev} vs ${b.brand}`).toBe(true);
      owner.set(k, b.brand);
    }
  });
  it('covers the brands the brief names', () => {
    const names = new Set(BRANDS.map((b) => b.brand.toLowerCase()));
    for (const n of ['Amlong', 'Amlokind', 'Stamlo', 'Telma', 'Telma-H', 'Telma-AM', 'Telmikind', 'Losar', 'Repace',
      'Olmezest', 'Cilacar', 'Concor', 'Met XL', 'Ecosprin', 'Ecosprin AV', 'Atorva', 'Rosuvas', 'Storvas', 'Glycomet',
      'Glycomet GP', 'Gluconorm', 'Istamet', 'Janumet', 'Galvus Met', 'Jalra', 'Zoryl', 'Amaryl', 'Glynase', 'Trajenta',
      'Jardiance', 'Forxiga', 'Volix', 'Mixtard', 'Lantus', 'Huminsulin', 'Thyronorm', 'Eltroxin', 'Dolo', 'Crocin',
      'Combiflam', 'Pan', 'Pantocid', 'Rantac', 'Shelcal', 'Becosules', 'Neurobion Forte']) {
      expect(names.has(n.toLowerCase()), n).toBe(true);
    }
  });
});

describe('parseMeds: single brands with strength', () => {
  it('amlong 5', () => {
    const r = parseMeds('amlong 5');
    expect(r.none).toBe(false);
    expect(r.meds).toEqual([{ id: 'm1', raw: 'amlong 5', generic: 'amlodipine', drugClass: 'calcium channel blocker (antihypertensive)', strength: '5 mg', forCondition: 'hypertension' }]);
  });
  it('telma 40 -> telmisartan 40 mg', () => {
    const [m] = parseMeds('telma 40').meds;
    expect([m.generic, m.strength, m.forCondition]).toEqual(['telmisartan', '40 mg', 'hypertension']);
  });
  it('glycomet 500 -> metformin', () => {
    const [m] = parseMeds('Glycomet 500').meds;
    expect([m.raw, m.generic, m.strength, m.forCondition]).toEqual(['Glycomet 500', 'metformin', '500 mg', 'diabetes']);
  });
  it('thyronorm 50 -> mcg', () => expect(parseMeds('thyronorm 50').meds[0].strength).toBe('50 mcg'));
  it('glycomet gp 2 -> combo strength', () => {
    const [m] = parseMeds('glycomet gp 2').meds;
    expect(m.generic).toBe('glimepiride + metformin');
    expect(m.strength).toBe('glimepiride 2 mg + metformin 500 mg');
  });
  it('a brand without a spoken strength keeps the common one', () => expect(parseMeds('Amlong').meds[0].strength).toBe('5 mg'));
  it('spoken-word strength: amlong anju, glycomet ainooru', () => {
    expect(parseMeds('amlong anju').meds[0].strength).toBe('5 mg');
    expect(parseMeds('glycomet ainooru').meds[0].strength).toBe('500 mg');
  });
});

describe('parseMeds: generics by brand, variants and ASR mishearings', () => {
  const rows: [string, string[]][] = [
    ['Amlong, Glycomet', ['amlodipine', 'metformin']],
    ['amlong and glycomet', ['amlodipine', 'metformin']],
    ['amlokind', ['amlodipine']], ['stamlo 5', ['amlodipine']], ['amlo', ['amlodipine']],
    ['telma h', ['telmisartan + hydrochlorothiazide']], ['Telma-H 40', ['telmisartan + hydrochlorothiazide']],
    ['telma am', ['telmisartan + amlodipine']], ['telmikind', ['telmisartan']], ['losar', ['losartan']],
    ['repace h', ['losartan + hydrochlorothiazide']], ['olmezest 20', ['olmesartan']], ['cilacar 10', ['cilnidipine']],
    ['concor 5', ['bisoprolol']], ['met xl 25', ['metoprolol succinate']], ['metxl', ['metoprolol succinate']],
    ['ecosprin 75', ['aspirin']], ['ecosprin av', ['aspirin + atorvastatin']], ['atorva 10', ['atorvastatin']],
    ['rosuvas 10', ['rosuvastatin']], ['storvas', ['atorvastatin']],
    ['glycomate', ['metformin']], ['glycomet gp1', ['glimepiride + metformin']], ['gluconorm', ['metformin']],
    ['istamet', ['sitagliptin + metformin']], ['janumet', ['sitagliptin + metformin']],
    ['galvus met', ['vildagliptin + metformin']], ['jalra', ['vildagliptin']], ['zoryl 1', ['glimepiride']],
    ['amaryl 2', ['glimepiride']], ['glynase', ['glipizide']], ['trajenta', ['linagliptin']],
    ['jardiance', ['empagliflozin']], ['forxiga', ['dapagliflozin']], ['voglibose', ['voglibose']],
    ['mixtard', ['insulin human (premixed 30/70)']], ['lantus', ['insulin glargine']], ['huminsulin', ['insulin human']],
    ['thyronorm', ['levothyroxine']], ['eltroxin', ['levothyroxine']], ['dolo 650', ['paracetamol']], ['dolo', ['paracetamol']],
    ['crocin', ['paracetamol']], ['combiflam', ['ibuprofen + paracetamol']], ['pan 40', ['pantoprazole']],
    ['pantocid', ['pantoprazole']], ['rantac', ['ranitidine']], ['shelcal', ['calcium carbonate + vitamin D3']],
    ['becosules', ['vitamin B-complex + vitamin C']], ['neurobion forte', ['vitamin B1 + B6 + B12']],
    ['telmisartan 40', ['telmisartan']], ['metformin', ['metformin']], ['amlodipine 5 mg', ['amlodipine']],
    // native script (ASR output)
    ['அம்லாங் 5, கிளைகோமெட் 500', ['amlodipine', 'metformin']],
    ['டெல்மா 40', ['telmisartan']], ['தைரோநார்ம்', ['levothyroxine']], ['ஈகோஸ்பிரின்', ['aspirin']],
    ['एमलोंग और ग्लाइकोमेट', ['amlodipine', 'metformin']], ['टेल्मा एच', ['telmisartan + hydrochlorothiazide']],
    ['थायरोनॉर्म', ['levothyroxine']], ['इकोस्प्रिन', ['aspirin']], ['मेटफॉर्मिन', ['metformin']],
    ['টেলমা', ['telmisartan']], ['గ్లైకోమెట్', ['metformin']], ['ಟೆಲ್ಮಾ', ['telmisartan']],
    // fuzzy ASR spellings
    ['telmaa', ['telmisartan']], ['glycomeet', ['metformin']], ['thyronorn', ['levothyroxine']],
    // several in one sentence
    ['BP-ku Amlong, sugar-ku Glycomet, thyroid-ku Thyronorm 50', ['amlodipine', 'metformin', 'levothyroxine']],
    ['Telma 40 aur Glycomet GP 1 aur Ecosprin', ['telmisartan', 'glimepiride + metformin', 'aspirin']],
  ];
  rows.forEach(([t, w]) => it(`${t} -> ${w.join(', ')}`, () => expect(gen(t)).toEqual(w)));
});

describe('parseMeds: vague, none, ids', () => {
  it('BP maathirai -> class only', () => {
    const r = parseMeds('BP maathirai');
    expect(r.meds).toHaveLength(1);
    expect(r.meds[0].generic).toBeUndefined();
    expect(r.meds[0].forCondition).toBe('hypertension');
    expect(r.meds[0].drugClass).toMatch(/antihypertensive/);
    expect(r.meds[0].raw).toBe('BP maathirai');
  });
  it('sugar ki goli -> diabetes class only', () => {
    const [m] = parseMeds('sugar ki goli').meds;
    expect([m.generic, m.forCondition]).toEqual([undefined, 'diabetes']);
  });
  it('insulin oosi -> insulin class only', () => {
    const [m] = parseMeds('insulin oosi').meds;
    expect(m.forCondition).toBe('diabetes');
    expect(m.drugClass).toMatch(/insulin/);
    expect(m.generic).toBeUndefined();
  });
  it('BP maathirai, sugar maathirai -> two vague meds', () =>
    expect(parseMeds('BP maathirai, sugar maathirai').meds.map((m) => m.forCondition)).toEqual(['hypertension', 'diabetes']));
  it('வாயு மாத்திரை is not a BP med; BP மாத்திரை is', () => {
    expect(parseMeds('BP மாத்திரை').meds[0].forCondition).toBe('hypertension');
    expect(parseMeds('சுகர் மாத்திரை').meds[0].forCondition).toBe('diabetes');
    expect(parseMeds('बीपी की गोली').meds[0].forCondition).toBe('hypertension');
    expect(parseMeds('इंसुलिन का इंजेक्शन').meds[0].drugClass).toMatch(/insulin/);
  });
  it('vague mention is dropped when a specific brand for that condition is named', () =>
    expect(gen('BP maathirai Amlong')).toEqual(['amlodipine']));
  it('ids are m1, m2 in order', () => expect(parseMeds('glycomet amlong').meds.map((m) => [m.id, m.generic])).toEqual([['m1', 'metformin'], ['m2', 'amlodipine']]));
  it('same brand twice is listed once', () => expect(gen('amlong 5, amlong')).toEqual(['amlodipine']));
  for (const t of ['maathirai illa', 'koi dawai nahi', 'no medicines', 'none', 'onnum illa', 'कोई दवाई नहीं', 'nothing', 'மாத்திரை எதுவும் இல்லை']) {
    it(`none: ${t}`, () => expect(parseMeds(t)).toEqual({ meds: [], none: true }));
  }
  it('unrelated speech -> no meds, not none', () => expect(parseMeds('thalai vali irukku')).toEqual({ meds: [], none: false }));
  it('dictionary words that sit one edit from a brand are not brands', () => {
    for (const t of ['aspiring', 'concur', 'concourse', 'creator', 'electrical', 'electoral', 'repose', 'repast', 'wayfaring', 'insurgent',
      'cremation', 'condor', 'augmented', 'digitoxin', 'arbiter', 'amarillo', 'glycerate', 'lanolin', 'upraise', 'rebase'])
      expect(parseMeds(t).meds, t).toEqual([]);
  });
  it('native words we already understand never fuzzy-match a brand', () => {
    for (const t of ['कोलेस्ट्रॉल', 'கொலஸ்ட்ரால்', 'மாத்திரைகள்', 'इंजेक्शन', 'ইনজেকশন', 'इकसठ', 'एकसष्ट', 'ಹದಿನೇಳು', 'ట్యాబ్లెట్'])
      expect(parseMeds(t).meds.filter((m) => m.generic), t).toEqual([]);
  });
  it('cholesterol maathirai stays a vague lipid medicine', () => {
    const [m] = parseMeds('cholesterol maathirai').meds;
    expect([m.generic, m.forCondition]).toEqual([undefined, 'high_cholesterol']);
    expect(parseMeds('कोलेस्ट्रॉल की गोली').meds.map((x) => [x.generic, x.forCondition])).toEqual([[undefined, 'high_cholesterol']]);
  });
  it('common words never fuzzy-match a brand', () => {
    for (const t of ['replace the tablet', 'I went to the market', 'please call my son', 'tell me', 'pain', 'panic', 'dolly', 'concert'])
      expect(parseMeds(t).meds.filter((m) => m.generic), t).toEqual([]);
  });
});
