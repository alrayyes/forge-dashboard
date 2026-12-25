import { expect, test } from 'bun:test';
import { ACCOUNT_HREF, initial, signedInWith } from './account';

test('Account leads to the Account page', () => {
  expect(ACCOUNT_HREF).toBe('/account.html');
});

test('the initial is the first letter of the name, whole', () => {
  expect(initial(' demo owner')).toBe('D');
  expect(initial('𝒜da')).toBe('𝒜');
  expect(initial('')).toBe('');
});

test('how the session began is said in words', () => {
  expect(signedInWith('passkey')).toBe('with a passkey');
  expect(signedInWith('forge')).toBe('with a forge account');
});
