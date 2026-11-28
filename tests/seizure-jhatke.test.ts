// "jhatke" = jerks/shocks. Next to a pain or electric-shock word it is shooting pain, not a seizure (false 108 erodes trust).
import { describe, it, expect } from 'vitest';
import { extractSymptoms } from '../src/symptoms';
const ids = (t: string) => extractSymptoms(t, 'hi').filter((h) => !h.negated).map((h) => h.id);
describe('jhatke', () => {
  it('shooting pain is not a seizure', () => {
    expect(ids('pair mein jhatke se dard hota hai chalne par')).not.toContain('seizure');
    expect(ids('पैर में झटके से दर्द होता है')).not.toContain('seizure');
    expect(ids('haath mein bijli ke jhatke jaise lagte hain')).not.toContain('seizure');
  });
  it('real fits stay a seizure', () => {
    expect(ids('papa ko jhatke aa rahe hain, aankh upar chali gayi')).toContain('seizure');
    expect(ids('मम्मी को झटके आ रहे हैं')).toContain('seizure');
  });
});
