import { describe, expect, it } from 'vitest';
import {
  emailProblemOrTypo,
  emailTypoSuggestion,
  friendlyAuthError,
  passwordProblem,
  passwordStrength,
  validateEmail,
} from '../authValidation';

describe('validateEmail', () => {
  it('accepts normal addresses', () => {
    expect(validateEmail('user@example.com')).toBeNull();
    expect(validateEmail('first.last+tag@sub.example.co.uk')).toBeNull();
  });

  it('rejects with a human message', () => {
    expect(validateEmail('')).toBe('Enter your email address.');
    expect(validateEmail('no-at-sign')).toMatch(/doesn't look valid/);
    expect(validateEmail('a b@example.com')).toMatch(/cannot contain spaces/);
    expect(validateEmail('a..b@example.com')).toMatch(/consecutive dots/);
    expect(validateEmail(`${'x'.repeat(255)}@example.com`)).toMatch(/too long/);
  });
});

describe('emailTypoSuggestion', () => {
  it('suggests the nearest known domain', () => {
    expect(emailTypoSuggestion('user@gmial.com')).toBe('user@gmail.com');
    expect(emailTypoSuggestion('user@gmail.con')).toBe('user@gmail.com');
  });

  it('never suggests for exact known domains or broken input', () => {
    expect(emailTypoSuggestion('user@gmail.com')).toBeNull();
    expect(emailTypoSuggestion('no-at-sign')).toBeNull();
    expect(emailTypoSuggestion('@example.com')).toBeNull();
  });
});

describe('emailProblemOrTypo', () => {
  it('surfaces typos as a correctable problem', () => {
    expect(emailProblemOrTypo('user@hotmial.com')).toContain(
      'Did you mean user@hotmail.com',
    );
  });

  it('passes valid, non-typo addresses through', () => {
    expect(emailProblemOrTypo('user@example.com')).toBeNull();
  });
});

describe('passwordStrength + passwordProblem (app-parity rules)', () => {
  it('gates on 8+ characters only — no uppercase/number demand', () => {
    expect(passwordProblem('short')).toMatch(/at least 8/);
    expect(passwordProblem('alllowercase1')).toBeNull();
    expect(passwordProblem('')).toBe('Create a password.');
    expect(passwordProblem('x'.repeat(73))).toMatch(/at most 72/);
  });

  it('scores strength for the meter', () => {
    expect(passwordStrength('short').score).toBe(0);
    // 8 chars, letters only: length met, nothing else
    expect(passwordStrength('abcdefgh').score).toBe(1);
    // mixed letter+digit
    expect(passwordStrength('abcdefg9').score).toBe(2);
    // symbol replaces the 12-char rule for "strong"
    expect(passwordStrength('abcdefg9!').score).toBe(3);
    // 12+ chars alone also count as strong
    expect(passwordStrength('abcdefghijkl').score).toBe(2);
  });
});

describe('friendlyAuthError', () => {
  it('maps the Supabase errors users actually hit', () => {
    expect(
      friendlyAuthError({ code: 'user_already_exists', message: '' }),
    ).toMatch(/already has an account/);
    expect(
      friendlyAuthError({ code: 'over_email_send_rate_limit', message: '' }),
    ).toMatch(/Too many confirmation emails/);
    expect(
      friendlyAuthError({ message: 'Password should be at least 8' }),
    ).toMatch(/too weak/i);
    expect(
      friendlyAuthError({ message: 'Legacy API keys are disabled: legacy' }),
    ).toMatch(/not available in this environment/);
  });

  it('keeps unknown messages verbatim', () => {
    expect(friendlyAuthError({ message: 'Something odd' })).toBe(
      'Something odd',
    );
    expect(friendlyAuthError(null)).toBe(
      'Authentication could not be completed.',
    );
  });
});
