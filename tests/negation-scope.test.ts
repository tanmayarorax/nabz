// Safety: a negator must apply only to the nearest symptom; speech recognition usually returns no punctuation,
// so "chest pain and sweating, no headache" arrives as one clause. Found in review (LOGGED instead of EMERGENCY).
import { describe, it, expect } from 'vitest';
import { extractSymptoms } from '../src/symptoms';
import type { Lang } from '../src/types';

const state = (t: string, l: Lang) => Object.fromEntries(extractSymptoms(t, l).map((h) => [h.id, h.negated ? 'denied' : 'present']));

describe('negation does not jump over another symptom', () => {
  it.each([
    ['सीने में दर्द और पसीना सिर दर्द नहीं', 'hi'],
    ['seene mein dard aur pasina sir dard nahi', 'hi'],
    ['nenju vali viyarvai thalai vali illa', 'ta'],
    ['நெஞ்சு வலி வியர்வை தலை வலி இல்ல', 'ta'],
  ] as [string, Lang][])('%s keeps chest pain and sweating present, headache denied', (t, l) => {
    expect(state(t, l)).toMatchObject({ chest_pain: 'present', sweating: 'present', headache: 'denied' });
  });
  it('Tamil: dizziness stays present when only the chest pain after it is denied', () => {
    expect(state('கொஞ்சம் தலை சுத்துது நெஞ்சு வலி இல்ல', 'ta')).toMatchObject({ dizziness: 'present', chest_pain: 'denied' });
  });
  it('English: "no headache sweating" denies only the headache', () => {
    expect(state('no headache sweating', 'en')).toMatchObject({ headache: 'denied', sweating: 'present' });
  });
  it('still denies a single symptom', () => {
    expect(state('bukhar nahi hai', 'hi')).toMatchObject({ fever: 'denied' });
    expect(state('thalai vali illa', 'ta')).toMatchObject({ headache: 'denied' });
  });
});
