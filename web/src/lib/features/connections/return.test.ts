import { describe, expect, test } from 'bun:test';
import {
  forgetInstall,
  parseSignInReturn,
  rememberAppCreation,
  rememberInstall,
  rememberRevokeUnconfirmed,
  takeAppCreation,
  takeInstallReturn,
  takeRevokeUnconfirmed,
} from './return';

function memory() {
  const held = new Map<string, string>();
  const store = {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
  };
  return () => store;
}

describe('parseSignInReturn', () => {
  test('reads a failed attempt and its forge', () => {
    expect(parseSignInReturn('?error=access_denied&forge=forgejo')).toEqual({
      forge: 'forgejo',
      message:
        'Authorization was cancelled or denied, so nothing was saved. Start again when you are ready.',
      installRequested: false,
      installationsUnreadable: false,
    });
  });

  test('a rejected link after a forge sign-in says to sign in again', () => {
    const back = parseSignInReturn('?error=needs_reconnect&forge=github');
    expect(back.forge).toBe('github');
    expect(back.message).toBe(
      'You are signed in, but the forge rejected the saved connection. Use Sign in again below to reconnect it.',
    );
  });

  test('a failed app creation is left to the app card, which says what to do', () => {
    for (const code of [
      'app_creation_failed',
      'apply_failed',
      'app_save_failed',
    ]) {
      expect(parseSignInReturn(`?error=${code}&forge=github`).message).toBe('');
    }
  });

  test("app_invalid_state is the setup page's, so Settings words it itself", () => {
    expect(parseSignInReturn('?error=app_invalid_state').message).not.toBe('');
  });

  test('a failed app creation that names Forgejo is not left to the app card', () => {
    // The app card ignores a Forgejo return, so the sign-in must still speak.
    for (const code of ['app_creation_failed', 'apply_failed']) {
      expect(
        parseSignInReturn(`?error=${code}&forge=forgejo`).message,
      ).not.toBe('');
    }
  });

  test('unreadable installations are left to the card, which can check again', () => {
    expect(
      parseSignInReturn('?error=installations_unavailable&forge=github'),
    ).toEqual({
      forge: 'github',
      message: '',
      installRequested: false,
      installationsUnreadable: true,
    });
  });

  test('an error with no or an unknown forge belongs to GitHub', () => {
    expect(parseSignInReturn('?error=save_failed').forge).toBe('github');
    expect(parseSignInReturn('?error=save_failed&forge=x').forge).toBe(
      'github',
    );
  });

  test('no error, and a pending install request', () => {
    expect(parseSignInReturn('?install=requested')).toEqual({
      forge: 'github',
      message: '',
      installRequested: true,
      installationsUnreadable: false,
    });
  });
});

describe('the revocation warning carried to /setup', () => {
  const blocked = () => {
    throw new Error('blocked');
  };

  test('is read once', () => {
    const store = memory();
    expect(takeRevokeUnconfirmed(store)).toBe(false);
    expect(rememberRevokeUnconfirmed(store)).toBe(true);
    expect(takeRevokeUnconfirmed(store)).toBe(true);
    expect(takeRevokeUnconfirmed(store)).toBe(false);
  });

  test('without storage it says it could not be kept', () => {
    expect(rememberRevokeUnconfirmed(blocked)).toBe(false);
    expect(takeRevokeUnconfirmed(blocked)).toBe(false);
  });
});

describe('the way back from a GitHub App install started in Settings', () => {
  const minute = 60_000;

  test('goes to Settings, once', () => {
    const store = memory();
    rememberInstall(store, 1000);
    expect(takeInstallReturn(store, '', 2000)).toBe(
      '/settings.html#connections',
    );
    expect(takeInstallReturn(store, '', 2000)).toBeNull();
  });

  test('keeps the error, naming GitHub, and the pending request', () => {
    const store = memory();
    rememberInstall(store, 0);
    expect(takeInstallReturn(store, '?error=save_failed', 1)).toBe(
      '/settings.html?error=save_failed&forge=github#connections',
    );
    rememberInstall(store, 0);
    expect(takeInstallReturn(store, '?install=requested', 1)).toBe(
      '/settings.html?install=requested#connections',
    );
  });

  test('a marker older than half an hour is dropped', () => {
    const store = memory();
    rememberInstall(store, 0);
    expect(takeInstallReturn(store, '', 31 * minute)).toBeNull();
    expect(takeInstallReturn(store, '', 1)).toBeNull();
  });

  test('a forgotten marker takes nobody anywhere', () => {
    const store = memory();
    rememberInstall(store, 0);
    forgetInstall(store);
    expect(takeInstallReturn(store, '', 1)).toBeNull();
  });

  test('storage that throws is the same as none', () => {
    const broken = () => {
      throw new Error('blocked');
    };
    expect(() => rememberInstall(broken, 0)).not.toThrow();
    expect(() => forgetInstall(broken)).not.toThrow();
    expect(takeInstallReturn(broken, '', 1)).toBeNull();
  });
});

describe('an app creation started from the setup page', () => {
  test('is noted once and read once', () => {
    const store = memory();
    expect(takeAppCreation(store, 1)).toBe(false);
    rememberAppCreation(store, 0);
    expect(takeAppCreation(store, 1)).toBe(true);
    expect(takeAppCreation(store, 1)).toBe(false);
  });

  test('is forgotten after the hour GitHub allows, and a bit more', () => {
    const store = memory();
    rememberAppCreation(store, 0);
    expect(takeAppCreation(store, 2 * 60 * 60_000 + 1)).toBe(false);
    expect(takeAppCreation(store, 1)).toBe(false);
  });

  test('storage that throws is the same as none', () => {
    const broken = () => {
      throw new Error('blocked');
    };
    expect(() => rememberAppCreation(broken, 0)).not.toThrow();
    expect(takeAppCreation(broken, 1)).toBe(false);
  });
});

test('a refused last way in is worded, not the catch-all', () => {
  const back = parseSignInReturn('?error=last_way_in&forge=github');
  expect(back.message).toContain('no way to sign in');
});
