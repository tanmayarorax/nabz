// Indian brand -> generic (>=150 brands), ASR-tolerant.
import type { Condition, Med } from './types.js';
import { tokenize, wordKey, leadingNumber, parseYesNo, isDontKnow, isKnownWord, type Tok } from './parse.js';

export interface Brand {
  brand: string;
  aliases: string[];         // other spellings, ASR mishearings, native-script forms
  generic: string;
  drugClass: string;
  strength?: string;         // the commonest strength, used when none is spoken
  forCondition?: Med['forCondition'];
  unit?: string;             // unit for a spoken strength ("thyronorm 50" -> "50 mcg"); default mg
  strengths?: Record<string, string>; // combos: spoken number -> full strength
}

// ---- classes ----
const CCB = 'calcium channel blocker (antihypertensive)';
const ARB = 'angiotensin receptor blocker (antihypertensive)';
const ACEI = 'ACE inhibitor (antihypertensive)';
const BB = 'beta blocker (antihypertensive)';
const THZ = 'thiazide diuretic (antihypertensive)';
const ARB_THZ = 'ARB + thiazide diuretic (antihypertensive)';
const ARB_CCB = 'ARB + calcium channel blocker (antihypertensive)';
const BB_CCB = 'beta blocker + calcium channel blocker (antihypertensive)';
const LOOP = 'loop diuretic';
const MRA = 'aldosterone antagonist (diuretic)';
const ALPHA = 'alpha blocker (antihypertensive)';
const CENTRAL = 'central alpha agonist (antihypertensive)';
const NITRATE = 'nitrate (anti-anginal)';
const ANTIANG = 'anti-anginal';
const ANTIPLT = 'antiplatelet';
const DAPT = 'dual antiplatelet';
const ANTICOAG = 'anticoagulant';
const STATIN = 'statin (lipid-lowering)';
const AP_STATIN = 'antiplatelet + statin';
const BIG = 'biguanide (antidiabetic)';
const SU = 'sulfonylurea (antidiabetic)';
const SU_BIG = 'sulfonylurea + biguanide (antidiabetic)';
const DPP4 = 'DPP-4 inhibitor (antidiabetic)';
const DPP4_BIG = 'DPP-4 inhibitor + biguanide (antidiabetic)';
const SGLT2 = 'SGLT2 inhibitor (antidiabetic)';
const AGI = 'alpha-glucosidase inhibitor (antidiabetic)';
const TZD = 'thiazolidinedione (antidiabetic)';
const GLP1 = 'GLP-1 receptor agonist (antidiabetic)';
const INS_PRE = 'premixed insulin';
const INS_BASAL = 'long-acting insulin';
const INS_RAPID = 'rapid-acting insulin';
const INS_HUMAN = 'human insulin';
const THYRO = 'thyroid hormone';
const ANTITHYRO = 'antithyroid';
const ANALG = 'analgesic / antipyretic';
const NSAID = 'NSAID (painkiller)';
const PPI = 'proton pump inhibitor (antacid)';
const H2 = 'H2 blocker (antacid)';
const ANTACID = 'antacid';
const PROKIN = 'antiemetic / prokinetic';
const SUPP = 'supplement';
const ANTIHIST = 'antihistamine';
const BRONCHO = 'bronchodilator (inhaler)';
const ICS = 'inhaled steroid';
const ICS_LABA = 'inhaled steroid + long-acting bronchodilator';
const ABX = 'antibiotic';
const LAX = 'laxative';
const GOUT = 'urate-lowering (gout)';
const NEURO = 'neuropathic pain';
const BPH = 'alpha blocker (prostate)';
const CARDIAC = 'cardiac glycoside';
const ARRHY = 'antiarrhythmic';
const ANXIO = 'benzodiazepine (anxiolytic)';

type Row = [brand: string, aliases: string, generic: string, cls: string, strength?: string, cond?: Condition, extra?: Partial<Brand>];
const H: Condition = 'hypertension', D: Condition = 'diabetes', HD: Condition = 'heart_disease', T: Condition = 'thyroid',
  CH: Condition = 'high_cholesterol', AS: Condition = 'asthma_copd';
const metCombo = (a: string, aDose: string, met: string[]) =>
  Object.fromEntries(met.map((m) => [m, `${a} ${aDose} + metformin ${m} mg`]));
const suMet = (su: string) => Object.fromEntries(['0.5', '1', '2', '3', '4'].map((g) => [g, `${su} ${g} mg + metformin 500 mg`]));

const ROWS: Row[] = [
  // ---------- blood pressure ----------
  ['Amlong', 'amlang|amlog|amlon|am long|amlong 5|அம்லாங்|அம்லாங்க்|அம்லோங்|ஆம்லாங்|एमलोंग|एमलॉन्ग|अमलोंग|एमलांग|অ্যামলং|ఆమ్లాంగ్|ಆಮ್ಲಾಂಗ್', 'amlodipine', CCB, '5 mg', H],
  ['Amlokind', 'amlo kind|amlokind 5|அம்லோகைண்ட்|एमलोकाइंड', 'amlodipine', CCB, '5 mg', H],
  ['Stamlo', 'stamlo 5|ஸ்டாம்லோ|स्टैमलो|स्टामलो', 'amlodipine', CCB, '5 mg', H],
  ['Amlodac', '', 'amlodipine', CCB, '5 mg', H],
  ['Amlopres', 'amlopress', 'amlodipine', CCB, '5 mg', H],
  ['Amlip', '', 'amlodipine', CCB, '5 mg', H],
  ['Amtas', '', 'amlodipine', CCB, '5 mg', H],
  ['Cilacar', 'cilakar|silacar|சிலாகார்|सिलाकार', 'cilnidipine', CCB, '10 mg', H],
  ['Nicardia', 'nicardia retard', 'nifedipine', CCB, '10 mg', H],
  ['Depin', '', 'nifedipine', CCB, '10 mg', H],
  ['Telma', 'telmaa|thelma|telma 40|டெல்மா|தெல்மா|டெல்மா 40|टेल्मा|तेल्मा|टेलमा|টেলমা|టెల్మా|ಟೆಲ್ಮಾ', 'telmisartan', ARB, '40 mg', H],
  ['Telma-H', 'telmah|telma h|thelma h|டெல்மா எச்|டெல்மா ஹெச்|टेल्मा एच|टेलमा एच', 'telmisartan + hydrochlorothiazide', ARB_THZ, 'telmisartan 40 mg + hydrochlorothiazide 12.5 mg', H,
    { strengths: { 40: 'telmisartan 40 mg + hydrochlorothiazide 12.5 mg', 80: 'telmisartan 80 mg + hydrochlorothiazide 12.5 mg' } }],
  ['Telma-AM', 'telma am|telmaam|telma a m|டெல்மா ஏஎம்|டெல்மா ஏ எம்|टेल्मा एएम|टेल्मा ए एम', 'telmisartan + amlodipine', ARB_CCB, 'telmisartan 40 mg + amlodipine 5 mg', H,
    { strengths: { 40: 'telmisartan 40 mg + amlodipine 5 mg', 80: 'telmisartan 80 mg + amlodipine 5 mg' } }],
  ['Telma-CT', 'telma ct', 'telmisartan + chlorthalidone', ARB_THZ, 'telmisartan 40 mg + chlorthalidone 12.5 mg', H],
  ['Telmikind', 'telmi kind|டெல்மிகைண்ட்|टेल्मिकाइंड', 'telmisartan', ARB, '40 mg', H],
  ['Telmikind-H', 'telmikind h', 'telmisartan + hydrochlorothiazide', ARB_THZ, 'telmisartan 40 mg + hydrochlorothiazide 12.5 mg', H],
  ['Telvas', '', 'telmisartan', ARB, '40 mg', H],
  ['Tazloc', '', 'telmisartan', ARB, '40 mg', H],
  ['Sartel', '', 'telmisartan', ARB, '40 mg', H],
  ['Telista', '', 'telmisartan', ARB, '40 mg', H],
  ['Arbitel', '', 'telmisartan', ARB, '40 mg', H],
  ['Losar', 'losaar|லோசார்|लोसार', 'losartan', ARB, '50 mg', H],
  ['Losar-H', 'losar h', 'losartan + hydrochlorothiazide', ARB_THZ, 'losartan 50 mg + hydrochlorothiazide 12.5 mg', H],
  ['Repace', 'ripace|repase|ரிபேஸ்|रिपेस', 'losartan', ARB, '50 mg', H],
  ['Repace-H', 'repace h|ripace h', 'losartan + hydrochlorothiazide', ARB_THZ, 'losartan 50 mg + hydrochlorothiazide 12.5 mg', H],
  ['Losacar', '', 'losartan', ARB, '50 mg', H],
  ['Olmezest', 'olmesest|olmezest 20|ஓல்மெசெஸ்ட்|ओल्मेजेस्ट', 'olmesartan', ARB, '20 mg', H],
  ['Benitec', '', 'olmesartan', ARB, '20 mg', H],
  ['Valent', '', 'valsartan', ARB, '80 mg', H],
  ['Diovan', '', 'valsartan', ARB, '80 mg', H],
  ['Concor', 'concore|conkor|கான்கார்|கான்கோர்|कॉनकोर|कॉनकॉर|कोनकोर', 'bisoprolol', BB, '5 mg', H],
  ['Concor AM', 'concor am', 'bisoprolol + amlodipine', BB_CCB, 'bisoprolol 5 mg + amlodipine 5 mg', H],
  ['Met XL', 'metxl|met x l|met excel|மெட் எக்ஸ்எல்|மெட் எக்ஸ் எல்|मेट एक्सएल|मेट एक्स एल', 'metoprolol succinate', BB, '25 mg', H],
  ['Metolar', 'metolar xr', 'metoprolol', BB, '25 mg', H],
  ['Seloken', 'seloken xl', 'metoprolol succinate', BB, '25 mg', H],
  ['Revelol', '', 'metoprolol succinate', BB, '25 mg', H],
  ['Nebicard', '', 'nebivolol', BB, '5 mg', H],
  ['Nebistar', '', 'nebivolol', BB, '5 mg', H],
  ['Tenormin', '', 'atenolol', BB, '50 mg', H],
  ['Aten', '', 'atenolol', BB, '50 mg', H],
  ['Betacard', '', 'atenolol', BB, '50 mg', H],
  ['Cardivas', '', 'carvedilol', BB, '6.25 mg', HD],
  ['Carloc', '', 'carvedilol', BB, '6.25 mg', HD],
  ['Inderal', '', 'propranolol', BB, '10 mg', H],
  ['Ciplar', 'ciplar la', 'propranolol', BB, '10 mg', H],
  ['Envas', '', 'enalapril', ACEI, '5 mg', H],
  ['Cardace', '', 'ramipril', ACEI, '2.5 mg', H],
  ['Ramistar', '', 'ramipril', ACEI, '2.5 mg', H],
  ['Listril', '', 'lisinopril', ACEI, '5 mg', H],
  ['Aquazide', '', 'hydrochlorothiazide', THZ, '12.5 mg', H],
  ['Dytor', '', 'torsemide', LOOP, '10 mg', H],
  ['Lasix', '', 'furosemide', LOOP, '40 mg', HD],
  ['Aldactone', '', 'spironolactone', MRA, '25 mg', HD],
  ['Natrilix SR', 'natrilix', 'indapamide', THZ, '1.5 mg', H],
  ['Lorvas', '', 'indapamide', THZ, '1.5 mg', H],
  ['Arkamin', '', 'clonidine', CENTRAL, '0.1 mg', H],
  ['Minipress XL', 'minipress', 'prazosin', ALPHA, '2.5 mg', H],
  ['Amlokind-AT', 'amlokind at', 'amlodipine + atenolol', BB_CCB, 'amlodipine 5 mg + atenolol 50 mg', H],
  ['Stamlo Beta', 'stamlo beta', 'amlodipine + atenolol', BB_CCB, 'amlodipine 5 mg + atenolol 50 mg', H],
  // ---------- heart ----------
  ['Sorbitrate', '', 'isosorbide dinitrate', NITRATE, '5 mg', HD],
  ['Monotrate', '', 'isosorbide mononitrate', NITRATE, '20 mg', HD],
  ['Angised', '', 'nitroglycerin (sublingual)', NITRATE, '0.5 mg', HD],
  ['Flavedon MR', 'flavedon', 'trimetazidine', ANTIANG, '35 mg', HD],
  ['Ecosprin', 'ecospirin|ecosprine|ekosprin|ecosprin 75|ஈகோஸ்பிரின்|எகோஸ்பிரின்|இகோஸ்பிரின்|इकोस्प्रिन|ईकोस्प्रिन|इकोस्प्रीन|ইকোস্প্রিন|ఎకోస్ప్రిన్|ಇಕೋಸ್ಪ್ರಿನ್', 'aspirin', ANTIPLT, '75 mg', HD],
  ['Ecosprin AV', 'ecosprin a v|ecosprinav|ஈகோஸ்பிரின் ஏவி|इकोस्प्रिन एवी', 'aspirin + atorvastatin', AP_STATIN, 'aspirin 75 mg + atorvastatin 10 mg', HD,
    { strengths: { 75: 'aspirin 75 mg + atorvastatin 10 mg', 150: 'aspirin 150 mg + atorvastatin 20 mg' } }],
  ['Ecosprin Gold', 'ecosprin gold', 'aspirin + atorvastatin + clopidogrel', AP_STATIN, 'aspirin 75 mg + atorvastatin 10 mg + clopidogrel 75 mg', HD],
  ['Disprin', '', 'aspirin', ANALG, '350 mg'],
  ['Clopilet', '', 'clopidogrel', ANTIPLT, '75 mg', HD],
  ['Clopitab', '', 'clopidogrel', ANTIPLT, '75 mg', HD],
  ['Plavix', '', 'clopidogrel', ANTIPLT, '75 mg', HD],
  ['Deplatt', '', 'clopidogrel', ANTIPLT, '75 mg', HD],
  ['Deplatt-A', 'deplatt a', 'clopidogrel + aspirin', DAPT, 'clopidogrel 75 mg + aspirin 75 mg', HD],
  ['Brilinta', '', 'ticagrelor', ANTIPLT, '90 mg', HD],
  ['Acitrom', 'acitrome', 'acenocoumarol', ANTICOAG, '2 mg', HD],
  ['Warf', '', 'warfarin', ANTICOAG, '5 mg', HD],
  ['Xarelto', '', 'rivaroxaban', ANTICOAG, '10 mg', HD],
  ['Lanoxin', '', 'digoxin', CARDIAC, '0.25 mg', HD],
  ['Cordarone', '', 'amiodarone', ARRHY, '200 mg', HD],
  ['Atorva', 'atorvaa|atorva 10|அடோர்வா|अटोर्वा|एटोरवा|एटोर्वा', 'atorvastatin', STATIN, '10 mg', CH],
  ['Lipitor', '', 'atorvastatin', STATIN, '10 mg', CH],
  ['Storvas', 'storvaas|ஸ்டோர்வாஸ்|स्टोरवास', 'atorvastatin', STATIN, '10 mg', CH],
  ['Atocor', '', 'atorvastatin', STATIN, '10 mg', CH],
  ['Tonact', '', 'atorvastatin', STATIN, '10 mg', CH],
  ['Aztor', '', 'atorvastatin', STATIN, '10 mg', CH],
  ['Rosuvas', 'rosuvaas|rosuvas 10|ரோசுவாஸ்|रोसुवास', 'rosuvastatin', STATIN, '10 mg', CH],
  ['Rozavel', '', 'rosuvastatin', STATIN, '10 mg', CH],
  ['Crestor', '', 'rosuvastatin', STATIN, '10 mg', CH],
  // ---------- diabetes ----------
  ['Glycomet', 'glycomate|glycomed|glicomet|glycomit|glykomet|glyco met|glycomet 500|glycomet sr|கிளைகோமெட்|க்ளைகோமெட்|கிளைக்கோமெட்|கிளைகோமேட்|ग्लाइकोमेट|ग्लायकोमेट|ग्लाइकोमैट|গ্লাইকোমেট|గ్లైకోమెట్|ಗ್ಲೈಕೋಮೆಟ್', 'metformin', BIG, '500 mg', D],
  ['Glycomet GP', 'glycomet g p|glycomate gp|glycomet gp1|glycomet gp2|கிளைகோமெட் ஜிபி|கிளைகோமெட் ஜி பி|ग्लाइकोमेट जीपी|ग्लाइकोमेट जी पी', 'glimepiride + metformin', SU_BIG, 'glimepiride 1 mg + metformin 500 mg', D, { strengths: suMet('glimepiride') }],
  ['Gluconorm', 'glucanorm|gluconorm sr|குளுக்கோநார்ம்|ग्लूकोनॉर्म', 'metformin', BIG, '500 mg', D],
  ['Gluconorm-G', 'gluconorm g', 'glimepiride + metformin', SU_BIG, 'glimepiride 1 mg + metformin 500 mg', D, { strengths: suMet('glimepiride') }],
  ['Obimet', '', 'metformin', BIG, '500 mg', D],
  ['Glyciphage', '', 'metformin', BIG, '500 mg', D],
  ['Cetapin', 'cetapin xr', 'metformin', BIG, '500 mg', D],
  ['Istamet', 'istamet 50|இஸ்டாமெட்|इस्टामेट', 'sitagliptin + metformin', DPP4_BIG, 'sitagliptin 50 mg + metformin 500 mg', D, { strengths: metCombo('sitagliptin', '50 mg', ['500', '850', '1000']) }],
  ['Istavel', '', 'sitagliptin', DPP4, '100 mg', D],
  ['Januvia', '', 'sitagliptin', DPP4, '100 mg', D],
  ['Janumet', 'janumet xr|ஜானுமெட்|जानुमेट', 'sitagliptin + metformin', DPP4_BIG, 'sitagliptin 50 mg + metformin 500 mg', D, { strengths: metCombo('sitagliptin', '50 mg', ['500', '850', '1000']) }],
  ['Zita', '', 'teneligliptin', DPP4, '20 mg', D],
  ['Zita Met', 'zita met|zitamet', 'teneligliptin + metformin', DPP4_BIG, 'teneligliptin 20 mg + metformin 500 mg', D],
  ['Galvus', 'கால்வஸ்|गैल्वस', 'vildagliptin', DPP4, '50 mg', D],
  ['Galvus Met', 'galvus met|galvusmet|கால்வஸ் மெட்|गैल्वस मेट', 'vildagliptin + metformin', DPP4_BIG, 'vildagliptin 50 mg + metformin 500 mg', D, { strengths: metCombo('vildagliptin', '50 mg', ['500', '850', '1000']) }],
  ['Jalra', 'jalraa|ஜால்ரா|जालरा', 'vildagliptin', DPP4, '50 mg', D],
  ['Jalra-M', 'jalra m', 'vildagliptin + metformin', DPP4_BIG, 'vildagliptin 50 mg + metformin 500 mg', D, { strengths: metCombo('vildagliptin', '50 mg', ['500', '850', '1000']) }],
  ['Trajenta', 'trajenta 5|டிராஜெண்டா|ट्राजेंटा', 'linagliptin', DPP4, '5 mg', D],
  ['Trajenta Duo', 'trajenta duo', 'linagliptin + metformin', DPP4_BIG, 'linagliptin 2.5 mg + metformin 500 mg', D],
  ['Amaryl', 'amaril|amaryl 1|அமரில்|அமாரில்|एमारिल|अमेरिल|अमारिल', 'glimepiride', SU, '1 mg', D],
  ['Amaryl M', 'amaryl m', 'glimepiride + metformin', SU_BIG, 'glimepiride 1 mg + metformin 500 mg', D, { strengths: suMet('glimepiride') }],
  ['Zoryl', 'zoril|சோரில்|जोरिल', 'glimepiride', SU, '1 mg', D],
  ['Zoryl M', 'zoryl m', 'glimepiride + metformin', SU_BIG, 'glimepiride 1 mg + metformin 500 mg', D, { strengths: suMet('glimepiride') }],
  ['Glimy', '', 'glimepiride', SU, '1 mg', D],
  ['Glimestar', '', 'glimepiride', SU, '1 mg', D],
  ['Glimestar M', 'glimestar m', 'glimepiride + metformin', SU_BIG, 'glimepiride 1 mg + metformin 500 mg', D, { strengths: suMet('glimepiride') }],
  ['Glynase', 'glynaze|கிளைனேஸ்|ग्लाइनेज', 'glipizide', SU, '5 mg', D],
  ['Daonil', '', 'glibenclamide', SU, '5 mg', D],
  ['Diamicron', 'diamicron mr', 'gliclazide', SU, '60 mg', D],
  ['Reclide', '', 'gliclazide', SU, '40 mg', D],
  ['Glizid', '', 'gliclazide', SU, '40 mg', D],
  ['Jardiance', 'jardiens|ஜார்டியன்ஸ்|जार्डियंस', 'empagliflozin', SGLT2, '10 mg', D],
  ['Gibtulio', '', 'empagliflozin', SGLT2, '10 mg', D],
  ['Forxiga', 'forziga|farxiga|ஃபார்சிகா|ஃபோர்க்சிகா|फॉर्क्सिगा|फोरक्सिगा', 'dapagliflozin', SGLT2, '10 mg', D],
  ['Oxra', '', 'dapagliflozin', SGLT2, '10 mg', D],
  ['Volix', '', 'voglibose', AGI, '0.2 mg', D],
  ['Glucobay', '', 'acarbose', AGI, '50 mg', D],
  ['Pioz', '', 'pioglitazone', TZD, '15 mg', D],
  ['Rybelsus', '', 'semaglutide (oral)', GLP1, '3 mg', D],
  ['Mixtard', 'mixtard 30|mixtard 30/70|மிக்ஸ்டார்ட்|मिक्सटार्ड', 'insulin human (premixed 30/70)', INS_PRE, '30/70, 40 IU/mL', D],
  ['Huminsulin', 'humin insulin|huminsulin 30/70|ஹூமின்சுலின்|ह्यूमिनसुलिन', 'insulin human', INS_HUMAN, '40 IU/mL', D],
  ['Insugen', '', 'insulin human', INS_HUMAN, '40 IU/mL', D],
  ['Wosulin', '', 'insulin human', INS_HUMAN, '40 IU/mL', D],
  ['Actrapid', '', 'insulin regular', INS_HUMAN, '40 IU/mL', D],
  ['Lantus', 'lentus|லாண்டஸ்|लैंटस', 'insulin glargine', INS_BASAL, '100 IU/mL', D],
  ['Basalog', '', 'insulin glargine', INS_BASAL, '100 IU/mL', D],
  ['Tresiba', '', 'insulin degludec', INS_BASAL, '100 IU/mL', D],
  ['Ryzodeg', '', 'insulin degludec + insulin aspart', INS_PRE, '100 IU/mL', D],
  ['Humalog', '', 'insulin lispro', INS_RAPID, '100 IU/mL', D],
  ['NovoRapid', 'novo rapid', 'insulin aspart', INS_RAPID, '100 IU/mL', D],
  // ---------- thyroid ----------
  ['Thyronorm', 'thyronorm 50|thyronorme|thaironorm|thyro norm|தைரோநார்ம்|தைராநார்ம்|थायरोनॉर्म|थायरोनोर्म|थायरोनार्म|থাইরোনর্ম|థైరోనార్మ్|ಥೈರೋನಾರ್ಮ್', 'levothyroxine', THYRO, '50 mcg', T, { unit: 'mcg' }],
  ['Eltroxin', 'eltroxine|எல்ட்ராக்சின்|एल्ट्रोक्सिन', 'levothyroxine', THYRO, '50 mcg', T, { unit: 'mcg' }],
  ['Thyrox', '', 'levothyroxine', THYRO, '50 mcg', T, { unit: 'mcg' }],
  ['Neo-Mercazole', 'neo mercazole|neomercazole', 'carbimazole', ANTITHYRO, '5 mg', T],
  // ---------- common OTC and others ----------
  ['Dolo', 'dolo 650|dollo|டோலோ|டோலோ 650|डोलो|डोलो 650|ডোলো|డోలో|ಡೋಲೋ', 'paracetamol', ANALG, '650 mg'],
  ['Crocin', 'crocine|krosin|குரோசின்|க்ரோசின்|क्रोसिन', 'paracetamol', ANALG, '500 mg'],
  ['Calpol', '', 'paracetamol', ANALG, '500 mg'],
  ['Combiflam', 'combiflame|காம்பிஃப்ளாம்|காம்பிப்ளாம்|कॉम्बिफ्लेम|कॉम्बिफ्लाम', 'ibuprofen + paracetamol', NSAID, 'ibuprofen 400 mg + paracetamol 325 mg'],
  ['Saridon', '', 'propyphenazone + paracetamol + caffeine', ANALG, 'propyphenazone 150 mg + paracetamol 250 mg + caffeine 50 mg'],
  ['Voveran', 'voveran sr', 'diclofenac', NSAID, '50 mg'],
  ['Volini', '', 'diclofenac (gel)', NSAID],
  ['Zerodol', 'zerodol p', 'aceclofenac', NSAID, '100 mg'],
  ['Ultracet', '', 'tramadol + paracetamol', ANALG, 'tramadol 37.5 mg + paracetamol 325 mg'],
  ['Pan', 'pan 40|pan 20|pan40|பான் 40|पैन 40|पान 40', 'pantoprazole', PPI, '40 mg'],
  ['Pan-D', 'pan d|pand|பான் டி|पैन डी', 'pantoprazole + domperidone', PPI, 'pantoprazole 40 mg + domperidone 30 mg'],
  ['Pantocid', 'pantocid 40|பான்டோசிட்|पैंटोसिड', 'pantoprazole', PPI, '40 mg'],
  ['Pantop', '', 'pantoprazole', PPI, '40 mg'],
  ['Omez', '', 'omeprazole', PPI, '20 mg'],
  ['Razo', '', 'rabeprazole', PPI, '20 mg'],
  ['Rablet', '', 'rabeprazole', PPI, '20 mg'],
  ['Rantac', 'rantac 150|ranitac|ரான்டாக்|रैनटैक|रेनटेक', 'ranitidine', H2, '150 mg'],
  ['Aciloc', '', 'ranitidine', H2, '150 mg'],
  ['Digene', '', 'antacid (magnesium/aluminium hydroxide + simethicone)', ANTACID],
  ['Gelusil', '', 'antacid (aluminium/magnesium hydroxide + simethicone)', ANTACID],
  ['Ondem', '', 'ondansetron', PROKIN, '4 mg'],
  ['Domstal', '', 'domperidone', PROKIN, '10 mg'],
  ['Cremaffin', '', 'liquid paraffin + milk of magnesia', LAX],
  ['Dulcoflex', '', 'bisacodyl', LAX, '5 mg'],
  ['Electral', '', 'oral rehydration salts', SUPP],
  ['Shelcal', 'shelcal 500|shell cal|ஷெல்கால்|शेलकाल|शेलकैल', 'calcium carbonate + vitamin D3', SUPP, 'calcium 500 mg + vitamin D3 250 IU', undefined, { strengths: { 500: 'calcium 500 mg + vitamin D3 250 IU' } }],
  ['Calcimax', '', 'calcium + vitamin D3', SUPP],
  ['Becosules', 'becosule|becozules|பிகோசூல்ஸ்|बिकोस्यूल्स|बीकोस्यूल्स', 'vitamin B-complex + vitamin C', SUPP],
  ['Neurobion Forte', 'neurobion|neurobian|நியூரோபியான்|न्यूरोबियन', 'vitamin B1 + B6 + B12', SUPP],
  ['Nurokind', 'nurokind od', 'methylcobalamin', SUPP, '1500 mcg', undefined, { unit: 'mcg' }],
  ['Zincovit', '', 'multivitamin + zinc', SUPP],
  ['Supradyn', '', 'multivitamin', SUPP],
  ['Limcee', '', 'vitamin C', SUPP, '500 mg'],
  ['Evion', '', 'vitamin E', SUPP, '400 mg'],
  ['Uprise D3', 'uprise|uprise d3', 'cholecalciferol (vitamin D3)', SUPP, '60000 IU', undefined, { unit: 'IU' }],
  ['Allegra', '', 'fexofenadine', ANTIHIST, '120 mg'],
  ['Cetzine', '', 'cetirizine', ANTIHIST, '10 mg'],
  ['Avil', '', 'pheniramine', ANTIHIST, '25 mg'],
  ['Montair LC', 'montair', 'montelukast + levocetirizine', ANTIHIST, 'montelukast 10 mg + levocetirizine 5 mg', AS],
  ['Ascoril LS', 'ascoril', 'ambroxol + levosalbutamol + guaifenesin', 'cough syrup (expectorant)'],
  ['Asthalin', 'asthalin inhaler', 'salbutamol', BRONCHO, '100 mcg/puff', AS],
  ['Budecort', '', 'budesonide', ICS, '200 mcg/puff', AS],
  ['Foracort', '', 'formoterol + budesonide', ICS_LABA, 'formoterol 6 mcg + budesonide 200 mcg', AS],
  ['Seroflo', '', 'salmeterol + fluticasone', ICS_LABA, 'salmeterol 50 mcg + fluticasone 250 mcg', AS],
  ['Deriphyllin', '', 'etofylline + theophylline', 'methylxanthine (bronchodilator)', 'etofylline 77 mg + theophylline 23 mg', AS],
  ['Azithral', '', 'azithromycin', ABX, '500 mg'],
  ['Augmentin', '', 'amoxicillin + clavulanic acid', ABX, '625 mg'],
  ['Cifran', '', 'ciprofloxacin', ABX, '500 mg'],
  ['Metrogyl', '', 'metronidazole', ABX, '400 mg'],
  ['Zyloric', '', 'allopurinol', GOUT, '100 mg'],
  ['Gabapin', '', 'gabapentin', NEURO, '300 mg'],
  ['Lyrica', '', 'pregabalin', NEURO, '75 mg'],
  ['Urimax', '', 'tamsulosin', BPH, '0.4 mg'],
  ['Alprax', '', 'alprazolam', ANXIO, '0.25 mg'],
];

export const BRANDS: Brand[] = ROWS.map(([brand, aliases, generic, drugClass, strength, forCondition, extra]) => ({
  brand, aliases: aliases ? aliases.split('|') : [], generic, drugClass,
  ...(strength ? { strength } : {}), ...(forCondition ? { forCondition } : {}), ...(extra ?? {}),
}));

// Generic names people also say, with their ASR / native spellings. Class and condition come from the first brand.
const GENERIC_ALIASES: Record<string, string> = {
  amlodipine: 'amlo|amlodipin|amlodepine|amlodipine besylate|அம்லோடிபின்|एमलोडिपिन|अमलोडिपिन|एम्लोडिपिन',
  telmisartan: 'telmisarton|telmisartan 40|டெல்மிசார்டன்|टेल्मिसार्टन|टेल्मिसर्टन',
  losartan: 'லோசார்டன்|लोसार्टन', metformin: 'metformine|metphormin|மெட்ஃபார்மின்|மெட்பார்மின்|मेटफॉर्मिन|मेटफोर्मिन|মেটফরমিন|మెట్‌ఫార్మిన్|ಮೆಟ್‌ಫಾರ್ಮಿನ್',
  glimepiride: 'glimipiride|glimepride|கிளிமிபிரைடு|ग्लिमेपिराइड', atorvastatin: 'atorvastin|அடோர்வாஸ்டாடின்|एटोरवास्टेटिन',
  rosuvastatin: 'rosuvastin', aspirin: 'asprin|ஆஸ்பிரின்|एस्पिरिन|ऐस्पिरिन', paracetamol: 'paracetmol|பாராசிட்டமால்|पैरासिटामोल',
  levothyroxine: 'thyroxine|eltroxine|தைராக்சின்|थायरोक्सिन', voglibose: 'vogli|voglibos|வோக்ளிபோஸ்|वोग्लिबोस',
  pantoprazole: 'pantop', clopidogrel: 'clopidogril',
};

// =====================================================================================
// Matching
// =====================================================================================
interface Entry { brand?: Brand; generic: string; drugClass: string; forCondition?: Condition; strength?: string; unit?: string; strengths?: Record<string, string> }
const keysOf = (phrase: string) => tokenize(phrase).filter((t) => !/^[-–—/]$/.test(t.low)).map((t) => t.key);
const EXACT = new Map<string, Entry>(); // "telma h" (token keys joined) -> entry
let MAX_LEN = 1;
const LATIN_FUZZY: { key: string; e: Entry }[] = [];
const PHONETIC: { key: string; e: Entry }[] = [];

function index(names: string[], e: Entry) {
  for (const n of names) {
    const ks = keysOf(n);
    if (!ks.length) continue;
    const k = ks.join(' ');
    if (!EXACT.has(k)) EXACT.set(k, e);
    MAX_LEN = Math.max(MAX_LEN, ks.length);
    if (ks.length === 1 && /^[a-z]+$/.test(ks[0])) {
      if (ks[0].length >= 5) LATIN_FUZZY.push({ key: ks[0], e });
      const p = pkey(ks[0]);
      if (p.length >= 4) PHONETIC.push({ key: p, e });
    }
  }
}
for (const b of BRANDS) index([b.brand, ...b.aliases], { brand: b, generic: b.generic, drugClass: b.drugClass, forCondition: b.forCondition, strength: b.strength, unit: b.unit, strengths: b.strengths });
const generics = new Map<string, Entry>();
for (const b of BRANDS) if (!b.generic.includes('+') && !b.generic.includes('(') && !generics.has(b.generic))
  generics.set(b.generic, { generic: b.generic, drugClass: b.drugClass, forCondition: b.forCondition, unit: b.unit });
for (const [g, e] of generics) index([g, ...(GENERIC_ALIASES[g]?.split('|') ?? [])], e);

// ---- phonetic key, so a native-script ASR spelling meets the Latin brand name (கிளைகோமெட் ~ glycomet) ----
const CONS = 'k kh g gh n ch chh j jh ny t th d dh n t th d dh n n p ph b bh m y r r l l zh v sh sh s h'.split(' ');
const VOWEL: Record<number, string> = { 0x05: 'a', 0x06: 'a', 0x07: 'i', 0x08: 'i', 0x09: 'u', 0x0a: 'u', 0x0b: 'ri', 0x0e: 'e', 0x0f: 'e', 0x10: 'ai', 0x11: 'o', 0x12: 'o', 0x13: 'o', 0x14: 'au' };
const SIGN: Record<number, string> = { 0x3e: 'a', 0x3f: 'i', 0x40: 'i', 0x41: 'u', 0x42: 'u', 0x43: 'ri', 0x45: 'e', 0x46: 'e', 0x47: 'e', 0x48: 'ai', 0x49: 'o', 0x4a: 'o', 0x4b: 'o', 0x4c: 'au' };
/** Rough Brahmic-script -> Latin, same table for every Indic block (they share offsets). */
export function translit(word: string): string {
  let out = '';
  const cs = [...word];
  for (let i = 0; i < cs.length; i++) {
    const cp = cs[i].codePointAt(0)!;
    if (cp < 0x0900 || cp >= 0x0d80) { out += cs[i]; continue; }
    const o = cp & 0x7f;
    if (o >= 0x15 && o <= 0x39) {
      out += CONS[o - 0x15];
      const nx = (cs[i + 1]?.codePointAt(0) ?? 0) & 0x7f;
      if (nx === 0x4d) i++; else if (SIGN[nx]) { out += SIGN[nx]; i++; } else out += 'a';
    } else if (o === 0x5c || o === 0x5d) out += 'r';
    else if (o === 0x5f) out += 'y';
    else if (o === 0x4e) out += 't';
    else if (VOWEL[o]) out += VOWEL[o];
    else if (o === 0x02) out += 'n';
  }
  return out;
}
/** Consonant skeleton with voicing merged (Tamil script does not mark it): glycomet -> klkmt, amlong -> amlnk. */
function pkey(latin: string): string {
  const s = latin.toLowerCase().replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f').replace(/x/g, 'ks').replace(/q/g, 'k').replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's').replace(/ch/g, 's').replace(/c/g, 'k').replace(/sh/g, 's').replace(/zh/g, 'l')
    .replace(/h/g, '').replace(/w/g, 'v').replace(/[zj]/g, 's').replace(/g/g, 'k').replace(/d/g, 't').replace(/[bf]/g, 'p');
  return (/^[aeiouy]/.test(s) ? 'a' : '') + s.replace(/[aeiouy]/g, '').replace(/(.)\1+/g, '$1');
}
function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...cur) > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
// everyday English words within one or two edits of a brand: every false hit from a scan of /usr/share/dict/words (196,618 words of 6+ letters)
const FUZZY_STOP = new Set([
  'alkamin', 'allegro', 'amarillo', 'amarin', 'amylon', 'anguished', 'arbiter', 'aspiring', 'aspring', 'augmented', 'augmenter',
  'augmentive', 'azlactone', 'carbazole', 'carlot', 'chromaffin', 'concorder', 'concourse', 'concur', 'condor', 'coumarone', 'creator',
  'cremation', 'crocein', 'croceine', 'crotin', 'cyanidine', 'diaene', 'diamicton', 'diaspirin', 'digeny', 'digitoxin', 'disprince',
  'disprison', 'electoral', 'electorally', 'electorial', 'electragy', 'electrical', 'flavedo', 'forecourt', 'gallous', 'glimmerite',
  'glycerate', 'glycolate', 'insurgent', 'lanolin', 'lantum', 'lentous', 'leptus', 'linoxin', 'lorica', 'ministress', 'monotremate',
  'monotreme', 'monstrate', 'neuration', 'pantod', 'panton', 'phenylamine', 'rabbler', 'raglet', 'rantan', 'raylet', 'rebase', 'recase',
  'reface', 'relace', 'repack', 'repage', 'repale', 'repasser', 'repast', 'repaste', 'repave', 'rephase', 'repose', 'reslide', 'respace',
  'riblet', 'sardel', 'silladar', 'thyronine', 'tonant', 'uparise', 'uppoise', 'upraise', 'uprisen', 'upriser', 'uprist', 'uprive',
  'uprose', 'volent', 'waddent', 'warfaring', 'wayfaring', 'wowserian', 'ziamet', 'zorilla', 'zorillo', 'zorrillo',
  'replace', 'replaced', 'replaces', 'repaces', 'concord', 'conker', 'pantos', 'logins', 'ladies', 'atones', 'actress', 'lantern',
  'lattes', 'latus', 'loser', 'losers', 'telmas', 'derail', 'tenors', 'cardiac', 'inferal', 'avail', 'atone', 'omega', 'zebra', 'aspire',
  'retire', 'remark', 'renter', 'center', 'velour', 'linger', 'kinder', 'delete', 'metal', 'motor', 'mortal', 'portal', 'parlor', 'carload',
  'warfare', 'colder', 'dollar', 'reclined', 'recline', 'raced', 'certain', 'supreme', 'citrin', 'abortion', 'auditor', 'genital', 'gentian',
  'pentosan', 'senior', 'glimpse', 'galvan', 'nitrate', 'jardine', 'mixture', 'mixtures', 'starlet', 'stilton', 'tension', 'denial',
  'devil', 'avid', 'oxford', 'zeroed', 'rabbet', 'tablet', 'lyric', 'lyrical', 'erica', 'allergy',
]);

function lookupFuzzy(t: Tok): Entry | undefined {
  if (isKnownWord(t.key) || OWN_WORDS.has(t.key)) return undefined; // a word we already understand is never a misheard brand
  if (/^[a-z]+$/.test(t.low)) {
    if (t.key.length < 6 || FUZZY_STOP.has(t.low)) return undefined;
    const max = t.key.length >= 9 ? 2 : 1;
    let best: { d: number; e: Entry } | undefined;
    for (const f of LATIN_FUZZY) {
      if (f.key[0] !== t.key[0]) continue;
      const d = lev(t.key, f.key, max);
      if (d <= max && (!best || d < best.d)) best = { d, e: f.e };
    }
    return best?.e;
  }
  if (!/[ऀ-ൿ]/.test(t.raw)) return undefined;
  const p = pkey(translit(t.key));
  if (p.length < 5) return undefined; // short consonant skeletons collide with ordinary words
  const exact = PHONETIC.find((f) => f.key === p);
  if (exact || p.length < 7) return exact?.e;
  return PHONETIC.find((f) => f.key[0] === p[0] && lev(p, f.key, 1) <= 1)?.e;
}

// ---- vague mentions: "BP maathirai", "sugar ki goli", "insulin oosi" ----
const VAGUE_COND: [Condition, string, string][] = [
  ['hypertension', 'antihypertensive (name not given)', 'bp|b p|pressure|பிபி|பீபி|பிரஷர்|ப்ரஷர்|बीपी|बी पी|प्रेशर|বিপি|প্রেশার|బీపీ|ಬಿಪಿ'],
  ['diabetes', 'antidiabetic (name not given)', 'sugar|shugar|suger|diabetes|சுகர்|சர்க்கரை|शुगर|सुगर|সুগার|షుగర్|ಶುಗರ್|साखर'],
  ['thyroid', 'thyroid medicine (name not given)', 'thyroid|தைராய்டு|थायराइड|थायरॉइड'],
  ['high_cholesterol', 'lipid-lowering (name not given)', 'cholesterol|கொலஸ்ட்ரால்|कोलेस्ट्रॉल'],
  ['heart_disease', 'heart medicine (name not given)', 'heart|dil|ஹார்ட்|இதய|हार्ट|दिल'],
];
const TABLET = new Set('maathirai|mathirai|matrai|tablet|tablets|tab|tabs|goli|goliyan|golee|dawai|dawa|dava|davai|medicine|medicines|marunthu|marundhu|pill|pills|மாத்திரை|மாத்திரைகள்|மருந்து|गोली|गोलियां|दवा|दवाई|দবাই|ওষুধ|বড়ি|ట్యాబ్లెట్|మాత్ర|మందు|ಮಾತ್ರೆ|ಔಷಧ|गोळी|औषध'.split('|').map(wordKey));
const LINK = new Set('ki|ka|ke|ku|kku|oda|ukku|की|का|के|க்கு|ஓட|ర|ರ'.split('|').map(wordKey));
const INSULIN = new Set('insulin|insuline|இன்சுலின்|इंसुलिन|इन्सुलिन|ইনসুলিন|ఇన్సులిన్|ಇನ್ಸುಲಿನ್|इन्शुलिन'.split('|').map(wordKey));
const INJECT = new Set('oosi|usi|injection|injections|shot|ஊசி|इंजेक्शन|सुई|ইনজেকশন|ఇంజెక్షన్|ಇಂಜೆಕ್ಷನ್'.split('|').map(wordKey));
const OWN_WORDS = new Set([...TABLET, ...LINK, ...INJECT, ...INSULIN]);
const VAGUE_KEYS = VAGUE_COND.map(([c, cls, words]) => ({ c, cls, keys: new Set(words.split('|').flatMap(keysOf)) }));

const NONE_PHRASES = ['maathirai illa', 'mathirai illa', 'maathirai edhuvum illa', 'onnum illa', 'edhuvum illa', 'koi dawai nahi', 'koi dawa nahi',
  'koi dawai nahin', 'kuch nahi', 'no medicines', 'no medicine', 'no tablets', 'no tablet', 'none', 'nothing', 'not taking any', 'not taking anything',
  'மாத்திரை இல்ல', 'மாத்திரை இல்லை', 'மாத்திரை எதுவும் இல்ல', 'மாத்திரை எதுவும் இல்லை', 'ஒன்னும் இல்ல', 'எதுவும் இல்ல', 'कोई दवा नहीं', 'कोई दवाई नहीं',
  'कुछ नहीं', 'দবাই নেই', 'কোনো ওষুধ নেই', 'ఏమీ లేదు', 'ಏನೂ ಇಲ್ಲ', 'काही नाही'].map((p) => keysOf(p).join(' '));

/** Meds in an utterance: brands ("amlong 5", "glycomet"), generics ("metformin"), vague ("BP tablet" -> drugClass only). ids 'm1','m2'... in order. none=true for "maathirai illa"/"koi dawai nahi"/"no medicines". */
export function parseMeds(text: string): { meds: Med[]; none: boolean } {
  const toks = tokenize(text).filter((t) => !/^[-–—/]$/.test(t.low));
  const found: { e: Entry; raw: string[]; strength?: string; at: number }[] = [];
  const vague: { c: Condition; cls: string; raw: string[]; at: number }[] = [];
  for (let i = 0; i < toks.length;) {
    let hit: { e: Entry; len: number } | undefined;
    for (let len = Math.min(MAX_LEN, toks.length - i); len >= 1 && !hit; len--) {
      const e = EXACT.get(toks.slice(i, i + len).map((t) => t.key).join(' '));
      if (e) hit = { e, len };
    }
    if (!hit) { const e = lookupFuzzy(toks[i]); if (e) hit = { e, len: 1 }; }
    if (hit) {
      const raw = toks.slice(i, i + hit.len).map((t) => t.raw);
      let strength = hit.e.strength;
      let end = i + hit.len;
      const aliasNum = /^\d+(\.\d+)?$/.test(raw[raw.length - 1]) ? raw[raw.length - 1] : undefined;
      const spoken = aliasNum ? undefined : leadingNumber(toks.slice(end, end + 3));
      const n = aliasNum ?? (spoken ? String(spoken.v) : undefined);
      if (spoken) { raw.push(...toks.slice(end, end + spoken.used).map((t) => t.raw)); end += spoken.used; }
      if (n !== undefined && Number(n) > 0 && Number(n) <= 100000) {
        if (hit.e.strengths) strength = hit.e.strengths[n] ?? strength;
        else if (!hit.e.generic.includes('+')) strength = `${n} ${hit.e.unit ?? 'mg'}`;
      }
      if (toks[end] && wordKey(toks[end].low) === 'mg') { raw.push(toks[end].raw); end++; }
      found.push({ e: hit.e, raw, strength, at: i });
      i = end;
      continue;
    }
    const k = toks[i].key;
    if (INSULIN.has(k)) {
      const len = INJECT.has(toks[i + 1]?.key ?? '') ? 2 : 1;
      vague.push({ c: 'diabetes', cls: 'insulin (type not given)', raw: toks.slice(i, i + len).map((t) => t.raw), at: i });
      i += len; continue;
    }
    const vc = VAGUE_KEYS.find((v) => v.keys.has(k) || (toks[i + 1] && v.keys.has(`${k} ${toks[i + 1].key}`)));
    if (vc) {
      const w = vc.keys.has(k) ? 1 : 2;
      let j = i + w;
      while (j < toks.length && j - (i + w) < 2 && LINK.has(toks[j].key)) j++;
      if (toks[j] && TABLET.has(toks[j].key)) { vague.push({ c: vc.c, cls: vc.cls, raw: toks.slice(i, j + 1).map((t) => t.raw), at: i }); i = j + 1; continue; }
    }
    i++;
  }
  const specific = new Set(found.map((f) => f.e.forCondition));
  const all = [
    ...found.filter((f, x) => found.findIndex((g) => (g.e.brand ?? g.e) === (f.e.brand ?? f.e)) === x)
      .map((f) => ({ at: f.at, med: { raw: f.raw.join(' '), generic: f.e.generic, drugClass: f.e.drugClass, ...(f.strength ? { strength: f.strength } : {}), ...(f.e.forCondition ? { forCondition: f.e.forCondition } : {}) } })),
    ...vague.filter((v, x) => !specific.has(v.c) && vague.findIndex((w) => w.cls === v.cls) === x)
      .map((v) => ({ at: v.at, med: { raw: v.raw.join(' '), drugClass: v.cls, forCondition: v.c } })),
  ].sort((a, b) => a.at - b.at);
  const meds: Med[] = all.map((x, i) => ({ id: `m${i + 1}`, ...x.med }));
  const joined = toks.map((t) => t.key).join(' ');
  const none = !meds.length && (NONE_PHRASES.some((p) => ` ${joined} `.includes(` ${p} `) || joined.startsWith(p)) || parseYesNo(text) === 'no');
  return { meds, none: !meds.length && none && !isDontKnow(text) };   // "naam yaad nahi" is not "no tablets"
}
