import { describe, it, expect } from 'vitest';
import { toFhirBundle } from '../src/fhir';
import { seedDemo } from '../src/history';
import type { Checkin, Profile } from '../src/types';

const NOW = new Date(2026, 10, 24, 9, 0);
const UUID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LOINC = 'http://loinc.org';
const SCT = 'http://snomed.info/sct';
const UCUM = 'http://unitsofmeasure.org';

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- test-side traversal of an untyped FHIR JSON tree
const { profile, history } = seedDemo('ta', NOW);
const bundle = toFhirBundle(profile, history) as R;
const entries = bundle.entry as { fullUrl: string; resource: R }[];
const of = (t: string) => entries.filter((e) => e.resource.resourceType === t).map((e) => e.resource);
const codes = (r: R) => (r.code?.coding ?? []).map((c: R) => `${c.system}|${c.code}`);

describe('FHIR R4 collection bundle', () => {
  it('is a collection with unique deterministic urn:uuid fullUrls and resolvable references', () => {
    expect(bundle.resourceType).toBe('Bundle');
    expect(bundle.type).toBe('collection');
    const urls = entries.map((e) => e.fullUrl);
    for (const u of urls) expect(u).toMatch(UUID);
    expect(new Set(urls).size).toBe(urls.length);
    const refs = JSON.stringify(bundle).match(/"reference":"([^"]+)"/g)!.map((m) => m.slice(13, -1));
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(urls).toContain(r);
    expect(JSON.stringify(toFhirBundle(profile, history))).toBe(JSON.stringify(bundle));
  });

  it('Patient carries gender only: no name, phone or identifier', () => {
    const [pt] = of('Patient');
    expect(pt.gender).toBe('female');
    expect(pt.name).toBeUndefined();
    expect(pt.telecom).toBeUndefined();
    expect(pt.identifier).toBeUndefined();
    expect(JSON.stringify(bundle)).not.toMatch(/Meenakshi|Karthik/);
  });

  it('Conditions use SNOMED only where certain, text otherwise', () => {
    const conds = toFhirBundle({ ...profile, conditions: ['hypertension', 'diabetes', 'asthma_copd'] }, []) as R;
    const cs = (conds.entry as { resource: R }[]).map((e) => e.resource).filter((r) => r.resourceType === 'Condition');
    expect(cs.map(codes)).toEqual([[`${SCT}|38341003`], [`${SCT}|73211009`], []]);
    expect(cs[2].code.text).toMatch(/asthma/i);
    for (const c of cs) {
      expect(c.clinicalStatus.coding[0].code).toBe('active');
      expect(c.subject.reference).toMatch(UUID);
    }
  });

  it('MedicationStatements give brand and generic text', () => {
    const ms = of('MedicationStatement');
    expect(ms.length).toBe(2);
    expect(ms[0].medicationCodeableConcept.text).toBe('amlodipine 5 mg (Amlong 5)');
    expect(ms[1].medicationCodeableConcept.text).toBe('metformin 500 mg (Glycomet 500)');
    for (const m of ms) { expect(m.status).toBe('active'); expect(m.subject.reference).toMatch(UUID); }
  });

  it('BP panels use LOINC 85354-9 with 8480-6 / 8462-4 components in mm[Hg]', () => {
    const bps = of('Observation').filter((o) => codes(o).includes(`${LOINC}|85354-9`));
    expect(bps.length).toBe(30);
    const c0 = history[0];
    const first = bps.find((o) => o.effectiveDateTime === c0.at)!;
    expect(first.status).toBe('final');
    expect(first.category[0].coding[0].code).toBe('vital-signs');
    const comp = (code: string) => first.component.find((c: R) => c.code.coding[0].code === code).valueQuantity;
    expect(comp('8480-6')).toEqual({ value: c0.bp!.sys, unit: 'mmHg', system: UCUM, code: 'mm[Hg]' });
    expect(comp('8462-4')).toEqual({ value: c0.bp!.dia, unit: 'mmHg', system: UCUM, code: 'mm[Hg]' });
  });

  it('glucose: fasting is 1558-6, other readings 2339-0, in mg/dL', () => {
    const fasting = of('Observation').filter((o) => codes(o).includes(`${LOINC}|1558-6`));
    expect(fasting.length).toBe(30);
    expect(fasting[0].valueQuantity).toEqual({ value: history[0].sugar!.mgdl, unit: 'mg/dL', system: UCUM, code: 'mg/dL' });
    const day: Checkin = { ...history[0], sugar: { mgdl: 250, kind: 'post_meal' }, bp: { sys: 150, dia: 90, pulse: 82 } };
    const b = toFhirBundle(profile, [day]) as R;
    const obs = (b.entry as { resource: R }[]).map((e) => e.resource).filter((r) => r.resourceType === 'Observation');
    const g = obs.find((o) => codes(o).includes(`${LOINC}|2339-0`))!;
    expect(g.valueQuantity.value).toBe(250);
    expect(g.note[0].text).toMatch(/after a meal/i);
    expect(obs.find((o) => codes(o).includes(`${LOINC}|8867-4`))!.valueQuantity).toEqual({ value: 82, unit: '/min', system: UCUM, code: '/min' });
  });

  it('symptoms are text-coded Observations, present or denied, marked when AI-detected', () => {
    const sym = of('Observation').filter((o) => o.code.text && !o.code.coding);
    const present = sym.filter((o) => o.valueBoolean === true).map((o) => o.code.text.toLowerCase());
    expect(present.filter((t: string) => t.includes('dizz')).length).toBe(2);
    expect(sym.some((o) => o.valueBoolean === false)).toBe(true);
    const ai: Checkin = { ...history[0], symptoms: [{ id: 'cough', en: 'Cough', family: 'respiratory', span: 'irumal', negated: false, source: 'ai' }] };
    const o = ((toFhirBundle(profile, [ai]) as R).entry as { resource: R }[]).map((e) => e.resource).find((r) => r.code?.text === 'Cough')!;
    expect(o.note[0].text).toMatch(/AI/);
  });

  it('works for an empty profile and history', () => {
    const p: Profile = { v: 1, lang: 'en', conditions: [], meds: [], createdAt: '2026-01-01T00:00:00.000Z' };
    const b = toFhirBundle(p, []) as R;
    expect(b.entry.length).toBe(1);
    expect(b.entry[0].resource.resourceType).toBe('Patient');
  });
});
