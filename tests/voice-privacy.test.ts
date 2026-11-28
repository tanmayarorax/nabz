// Privacy: the family's phone number (and the name read back with it) never goes to the cloud voice provider.
import { describe, it, expect } from 'vitest';
import { apiAllowed } from '../src/voice';

describe('apiAllowed', () => {
  it('refuses text carrying a phone-length digit run, spaced or not', () => {
    expect(apiAllowed('Karthik, 98400 12345, சரியா?')).toBe(false);
    expect(apiAllowed('9840012345')).toBe(false);
    expect(apiAllowed('+91 98-400-12345')).toBe(false);
  });
  it('allows readings and ordinary lines', () => {
    expect(apiAllowed('BP 180 by 90, சரியா?')).toBe(true);
    expect(apiAllowed('sugar 210, right?')).toBe(true);
  });
});
