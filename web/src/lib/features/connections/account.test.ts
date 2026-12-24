import { describe, expect, test } from 'bun:test';
import {
  onlyWayIn,
  onlyWayReason,
  pictureOf,
  signedInLine,
} from './account.js';

const nothing = {
  githubOAuthConnected: false,
  forgejoOAuthConnected: false,
};

describe('pictureOf', () => {
  const both = {
    githubOAuthConnected: true,
    githubAvatarUrl: 'https://avatars.example.com/gh',
    forgejoOAuthConnected: true,
    forgejoAvatarUrl: 'https://forge.example.com/fj',
  };

  test('takes GitHub over Forgejo', () => {
    expect(pictureOf(both)).toEqual({
      forge: 'github',
      url: 'https://avatars.example.com/gh',
    });
  });

  test('takes Forgejo when GitHub has none', () => {
    expect(pictureOf({ ...both, githubOAuthConnected: false })?.forge).toBe(
      'forgejo',
    );
    expect(pictureOf({ ...both, githubAvatarUrl: '' })?.forge).toBe('forgejo');
  });

  test('is null with nothing linked', () => {
    expect(pictureOf(nothing)).toBeNull();
    expect(pictureOf(null)).toBeNull();
  });
});

describe('signedInLine', () => {
  test('says a passkey session', () => {
    expect(signedInLine({ username: 'demo-owner', kind: 'passkey' })).toBe(
      'demo-owner · signed in with a passkey',
    );
  });

  test('names the forge of a forge session', () => {
    expect(
      signedInLine({
        username: 'demo-owner',
        kind: 'forge',
        signedInWith: 'GitHub',
      }),
    ).toBe('demo-owner · signed in with GitHub');
  });
});

describe('onlyWayIn', () => {
  const linked = {
    githubOAuthConnected: true,
    githubSignInEnabled: true,
    forgejoOAuthConnected: true,
    forgejoSignInEnabled: false,
  };

  test('is the one passkey with no forge allowed', () => {
    expect(onlyWayIn(1, nothing)).toBe('passkey');
    expect(onlyWayIn(1, { ...linked, githubSignInEnabled: false })).toBe(
      'passkey',
    );
  });

  test('is the one forge allowed with no passkey', () => {
    expect(onlyWayIn(0, linked)).toBe('github');
    expect(
      onlyWayIn(0, {
        ...linked,
        githubSignInEnabled: false,
        forgejoSignInEnabled: true,
      }),
    ).toBe('forgejo');
  });

  test('is nothing with two ways in', () => {
    expect(onlyWayIn(1, linked)).toBeNull();
    expect(onlyWayIn(2, nothing)).toBeNull();
    expect(onlyWayIn(0, { ...linked, forgejoSignInEnabled: true })).toBeNull();
  });

  test('does not count a switch left on for an unlinked account', () => {
    expect(onlyWayIn(1, { ...nothing, githubSignInEnabled: true })).toBe(
      'passkey',
    );
  });

  test('is unknown until the passkeys and settings are read', () => {
    expect(onlyWayIn(null, linked)).toBeNull();
    expect(onlyWayIn(1, null)).toBeNull();
  });
});

describe('onlyWayReason', () => {
  test('says what to add first', () => {
    expect(onlyWayReason('passkey')).toBe(
      "This passkey is your only way to sign in, so you can't remove it. Add another, or allow signing in with a linked account first.",
    );
    expect(onlyWayReason('github')).toBe(
      "GitHub is your only way to sign in, so you can't turn this off or disconnect it. Add a passkey or allow Forgejo first.",
    );
    expect(onlyWayReason('forgejo')).toBe(
      "Forgejo is your only way to sign in, so you can't turn this off or disconnect it. Add a passkey or allow GitHub first.",
    );
  });
});
