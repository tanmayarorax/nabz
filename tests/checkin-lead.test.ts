// Lead fix: the step engine must pass the check-in date and a stated fever duration to assess (engine-a request).
import { describe, it, expect } from 'vitest';
import { newProfile, startCheckin, applyAnswer, nextStep } from '../src/checkin';
import type { Profile } from '../src/types';

describe('fever duration reaches the alert rules', () => {
  it('a diabetic with fever for 3 days is CHECK TODAY', () => {
    const now = new Date('2026-11-24T08:00:00+05:30');
    const p: Profile = { ...newProfile('en', now), conditions: ['diabetes'], meds: [] };
    let s = startCheckin(p, [], now);
    s = applyAnswer(s, nextStep(s)!, 'fever for 3 days', now).session;
    expect(s.checkin.triage.flags.map((f) => f.id)).toContain('fever_3d_diabetic');
  });
});
