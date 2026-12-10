/// <reference types="bun" />
import { expect, test } from 'bun:test';
import {
  GENERIC_SIGN_IN_ICON,
  SIGN_IN_ICONS,
  signInIconPath,
} from './sign-in-icons';

test('a known icon id gets its own mark', () => {
  expect(signInIconPath('github')).toBe(SIGN_IN_ICONS.github);
  expect(signInIconPath('forgejo')).toBe(SIGN_IN_ICONS.forgejo);
});

test('an unknown id, or one named like an object member, gets the key', () => {
  expect(signInIconPath('gitea')).toBe(GENERIC_SIGN_IN_ICON);
  expect(signInIconPath('constructor')).toBe(GENERIC_SIGN_IN_ICON);
});
