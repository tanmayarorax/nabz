// FHIR R4 collection Bundle: Patient (no name/identifier), Condition, MedicationStatement, Observation (LOINC 8480-6, 8462-4, 2339-0 / 1558-6), symptoms as Observation.
import type { Checkin, Condition, Profile, SugarKind } from './types.js';

const LOINC = 'http://loinc.org';
const SCT = 'http://snomed.info/sct';
const UCUM = 'http://unitsofmeasure.org';
const OBS_CAT = 'http://terminology.hl7.org/CodeSystem/observation-category';

// SNOMED CT only where the concept is unambiguous; every other condition goes as text (never guess a code).
const SNOMED: Partial<Record<Condition, [string, string]>> = {
  hypertension: ['38341003', 'Hypertensive disorder, systemic arterial'],
  diabetes: ['73211009', 'Diabetes mellitus'],
};
const CONDITION_TEXT: Record<Condition, string> = {
  hypertension: 'Hypertension', diabetes: 'Diabetes mellitus', heart_disease: 'Heart disease', kidney_disease: 'Kidney disease',
  thyroid: 'Thyroid disorder', asthma_copd: 'Asthma or COPD', stroke_history: 'History of stroke', high_cholesterol: 'High cholesterol',
};
const SUGAR_NOTE: Record<SugarKind, string> = {
  fasting: 'Fasting. Self-measured at home (glucometer), patient-reported.',
  post_meal: 'After a meal. Self-measured at home (glucometer), patient-reported.',
  random: 'Random. Self-measured at home (glucometer), patient-reported.',
};

/** Deterministic urn:uuid from a seed: four FNV-1a lanes → 128 bits, stamped as an RFC 9562 version-8 (custom) UUID. */
function uuid(seed: string): string {
  const hex = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35].map((off, lane) => {
    let h = off >>> 0;
    for (const ch of `${lane}|${seed}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0; // final avalanche so near-identical seeds differ everywhere
    return (h ^ (h >>> 16)) >>> 0;
  }).map((h) => h.toString(16).padStart(8, '0')).join('');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const qty = (value: number, unit: string, code = unit) => ({ value, unit, system: UCUM, code });
const loinc = (code: string, display: string) => ({ coding: [{ system: LOINC, code, display }] });
const vitalSigns = [{ coding: [{ system: OBS_CAT, code: 'vital-signs', display: 'Vital Signs' }] }];

export function toFhirBundle(p: Profile, history: Checkin[]): Record<string, unknown> {
  const seed = `nabz|${p.createdAt}`;
  const entry: { fullUrl: string; resource: Record<string, unknown> }[] = [];
  const add = (key: string, resource: Record<string, unknown>) => { const fullUrl = uuid(`${seed}|${key}`); entry.push({ fullUrl, resource }); return fullUrl; };

  const patient = add('patient', { resourceType: 'Patient', ...(p.sex ? { gender: p.sex } : {}) }); // no name, phone or identifier, by design
  const subject = { reference: patient };

  for (const c of p.conditions) {
    const sct = SNOMED[c];
    add(`condition|${c}`, {
      resourceType: 'Condition',
      clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }] },
      verificationStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-ver-status', code: 'unconfirmed' }] }, // patient-reported
      category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-category', code: 'problem-list-item' }] }],
      code: { ...(sct ? { coding: [{ system: SCT, code: sct[0], display: sct[1] }] } : {}), text: CONDITION_TEXT[c] },
      subject,
    });
  }

  for (const m of p.meds) {
    const answered = history.filter((c) => typeof c.medsTaken[m.id] === 'boolean');
    const taken = answered.filter((c) => c.medsTaken[m.id]).length;
    const text = m.generic ? `${[m.generic, m.strength].filter(Boolean).join(' ')} (${m.raw})` : m.drugClass ? `${m.raw} (${m.drugClass})` : m.raw;
    add(`med|${m.id}`, {
      resourceType: 'MedicationStatement',
      status: 'active',
      medicationCodeableConcept: { text },
      subject,
      informationSource: subject,
      ...(m.forCondition ? { reasonCode: [{ text: CONDITION_TEXT[m.forCondition] }] } : {}),
      ...(answered.length ? { note: [{ text: `Patient-reported: taken on ${taken} of ${answered.length} days asked.` }] } : {}),
    });
  }

  history.forEach((c, i) => {
    const base = { resourceType: 'Observation', status: 'final', subject, performer: [subject], effectiveDateTime: c.at };
    if (c.bp) {
      add(`bp|${i}|${c.date}`, {
        ...base, category: vitalSigns, code: { ...loinc('85354-9', 'Blood pressure panel with all children optional'), text: 'Blood pressure' },
        component: [
          { code: loinc('8480-6', 'Systolic blood pressure'), valueQuantity: qty(c.bp.sys, 'mmHg', 'mm[Hg]') },
          { code: loinc('8462-4', 'Diastolic blood pressure'), valueQuantity: qty(c.bp.dia, 'mmHg', 'mm[Hg]') },
        ],
      });
      if (c.bp.pulse) add(`hr|${i}|${c.date}`, { ...base, category: vitalSigns, code: { ...loinc('8867-4', 'Heart rate'), text: 'Pulse' }, valueQuantity: qty(c.bp.pulse, '/min') });
    }
    if (c.sugar) {
      const fasting = c.sugar.kind === 'fasting';
      add(`glucose|${i}|${c.date}`, {
        ...base,
        code: fasting ? { ...loinc('1558-6', 'Fasting glucose [Mass/volume] in Serum or Plasma'), text: 'Fasting blood sugar' } : { ...loinc('2339-0', 'Glucose [Mass/volume] in Blood'), text: 'Blood sugar' },
        valueQuantity: { ...qty(c.sugar.mgdl, 'mg/dL'), ...(c.sugar.cmp ? { comparator: c.sugar.cmp === 'below' ? '<' : '>' } : {}) },   // "below 70": FHIR Quantity.comparator
        note: [{ text: SUGAR_NOTE[c.sugar.kind] }],
      });
    }
    for (const h of c.symptoms) {
      add(`symptom|${i}|${c.date}|${h.id}`, {
        ...base,
        code: { text: h.en }, // no symptom codes: text only rather than a guessed code
        valueBoolean: !h.negated,
        note: [{ text: h.source === 'ai' ? 'Detected by AI from the patient\'s words; not confirmed by rules.' : `${h.negated ? 'Denied' : 'Reported'} by the patient: "${h.span}"` }],
      });
    }
  });

  return { resourceType: 'Bundle', type: 'collection', timestamp: history[history.length - 1]?.at ?? p.createdAt, entry };
}
