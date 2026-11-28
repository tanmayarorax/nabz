// Lead fix: "stroke patient" names someone else ("TV la oru stroke patient kaatunanga"), not the patient's event.
import { describe, it, expect } from 'vitest';
import { extractSymptoms } from '../src/symptoms';
import type { Lang } from '../src/types';

const ids = (t: string, l: Lang) => extractSymptoms(t, l).filter((h) => !h.negated).map((h) => h.id);

describe('"stroke patient" is not the patient having a stroke', () => {
  it.each([
    ['TV la oru stroke patient kaatunanga', 'ta'],
    ['hospital mein stroke ke mareez dekhe', 'hi'],
    ['we visited a stroke patient today', 'en'],
  ] as [string, Lang][])('%s', (t, l) => expect(ids(t, l)).not.toContain('stroke_suspected'));

  it.each([
    ['amma ku stroke vandhuchu', 'ta'],
    ['papa ko stroke aaya hai', 'hi'],
    ['I think she is having a stroke', 'en'],
  ] as [string, Lang][])('still fires: %s', (t, l) => expect(ids(t, l)).toContain('stroke_suspected'));
});
