/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  ApiError,
  checkRegistration,
  failedRequest,
  loginFailure,
  loginFailureTracker,
  registrationFailure,
  setupCodeFailure,
} from './login-flow.js';

describe('loginFailure', () => {
  test('a 404 while registration is open sends the visitor to register', () => {
    const got = loginFailure(
      new ApiError('no passkey is registered yet', 404),
      true,
    );
    expect(got.action).toBe('register');
  });

  test('says why the page switched', () => {
    const got = loginFailure(
      new ApiError('no passkey is registered yet', 404),
      true,
    );
    expect(got.message).toBe(
      'No passkey is registered yet. Create the first one.',
    );
  });

  test('a 404 while registration is closed is shown as it came', () => {
    const got = loginFailure(
      new ApiError('no passkey is registered yet', 404),
      false,
    );
    expect(got).toEqual({
      action: 'show',
      message: 'no passkey is registered yet',
    });
  });

  test('another status is shown as it came, even with registration open', () => {
    const got = loginFailure(new ApiError('could not start login', 500), true);
    expect(got).toEqual({ action: 'show', message: 'could not start login' });
  });

  test('an error with no message falls back to a generic one', () => {
    expect(loginFailure(new Error(''), true)).toEqual({
      action: 'show',
      message: 'Sign-in failed.',
    });
  });

  const notAllowed = () => {
    const err = new Error('The operation either timed out or was not allowed.');
    err.name = 'NotAllowedError';
    return err;
  };

  test('a first cancel or timeout is a short retry message', () => {
    expect(loginFailure(notAllowed(), false)).toEqual({
      action: 'show',
      message: 'Sign-in was cancelled or timed out. Try again.',
    });
  });

  test('a repeat names the missing passkey and the reset command', () => {
    const got = loginFailure(notAllowed(), false, true);
    expect(got.action).toBe('show');
    expect(got.message).toContain('may have no passkey saved');
    expect(got.message).toContain('forge-dashboard reset-passkeys');
    expect(got.message).toContain('Account page');
  });

  test('a repeat puts the reset command in a sentence of its own', () => {
    const sentences = loginFailure(notAllowed(), false, true).message.split(
      /(?<=\.)\s+/,
    );
    const withCommand = sentences.filter((s) =>
      s.includes('forge-dashboard reset-passkeys'),
    );
    expect(withCommand).toHaveLength(1);
    expect(withCommand[0]).not.toContain(':');
  });
});

describe('loginFailureTracker', () => {
  const notAllowed = () => {
    const err = new Error('timed out');
    err.name = 'NotAllowedError';
    return err;
  };

  test('the first cancelled prompt gets the short retry line', () => {
    const next = loginFailureTracker();
    expect(next(notAllowed(), false).message).toBe(
      'Sign-in was cancelled or timed out. Try again.',
    );
  });

  test('the second cancelled prompt in a row names the reset command', () => {
    const next = loginFailureTracker();
    next(notAllowed(), false);
    expect(next(notAllowed(), false).message).toContain(
      'forge-dashboard reset-passkeys',
    );
  });

  test('a different failure in between starts the count again', () => {
    const next = loginFailureTracker();
    next(notAllowed(), false);
    next(new ApiError('could not start login', 500), false);
    expect(next(notAllowed(), false).message).toBe(
      'Sign-in was cancelled or timed out. Try again.',
    );
  });

  test('the long message keeps showing while prompts keep failing', () => {
    const next = loginFailureTracker();
    next(notAllowed(), false);
    next(notAllowed(), false);
    expect(next(notAllowed(), false).message).toContain(
      'forge-dashboard reset-passkeys',
    );
  });
});

describe('checkRegistration', () => {
  const answer = (body: unknown, ok = true) =>
    (async () =>
      ({ ok, json: async () => body }) as Response) as unknown as typeof fetch;
  const closed = { open: false, reset: false, codeRequired: false };

  test('says an unowned board is open and needs no code', async () => {
    const got = await checkRegistration(
      answer({ open: true, reset: false, setupCodeRequired: false }),
    );
    expect(got).toEqual({ open: true, reset: false, codeRequired: false });
  });

  test('says a reset board asks this browser for the code', async () => {
    const got = await checkRegistration(
      answer({ open: true, reset: true, setupCodeRequired: true }),
    );
    expect(got).toEqual({ open: true, reset: true, codeRequired: true });
  });

  test('says which forge this browser holds setup for', async () => {
    const got = await checkRegistration(
      answer({ open: true, holding: 'forgejo' }),
    );
    expect(got.holding).toBe('forgejo');
    expect(got.heldUntil).toBeUndefined();
  });

  test('says until when another browser holds setup', async () => {
    const got = await checkRegistration(
      answer({ open: true, heldUntil: '2026-01-02T14:32:00Z' }),
    );
    expect(got.heldUntil).toBe('2026-01-02T14:32:00Z');
  });

  test('reads a failed response as closed', async () => {
    expect(await checkRegistration(answer({}, false))).toEqual(closed);
  });

  test('reads a request that throws as closed', async () => {
    const down = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await checkRegistration(down)).toEqual(closed);
  });
});

describe('setupCodeFailure', () => {
  test('words a refused code', () => {
    const err = new ApiError(
      "that code didn't work",
      403,
      undefined,
      'setup_code_refused',
    );
    expect(setupCodeFailure(err)).toBe(
      "That code didn't work. Check it, or run the reset command again for a new one.",
    );
  });

  test('says how long to wait after too many tries', () => {
    const err = new ApiError('too many tries', 429, 300);
    expect(setupCodeFailure(err)).toBe(
      'Too many tries. Try again in 5 minutes.',
    );
  });

  test('does not call a server fault a wrong code', () => {
    const err = new ApiError('could not check the setup code', 500);
    expect(setupCodeFailure(err)).toBe("Couldn't check the code. Try again.");
  });
});

describe('failedRequest', () => {
  const reply = (status: number, headers: Record<string, string>) =>
    new Response('{}', { status, headers });

  test('keeps the status and the server message', () => {
    const err = failedRequest(reply(400, {}), 'login failed', {
      error: 'login failed',
    });
    expect(err.status).toBe(400);
    expect(err.message).toBe('login failed');
  });

  test('reads Retry-After as whole seconds', () => {
    const err = failedRequest(reply(429, { 'Retry-After': '6' }), 'x', {});
    expect(err.retryAfter).toBe(6);
  });

  test('ignores a Retry-After that is not a count of seconds', () => {
    const err = failedRequest(
      reply(429, { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }),
      'x',
      {},
    );
    expect(err.retryAfter).toBeUndefined();
  });

  test('falls back to the status when the body names no error', () => {
    const err = failedRequest(reply(502, {}), 'sign-in failed', {});
    expect(err.message).toBe('sign-in failed');
  });
});

describe('a rate-limited sign-in', () => {
  test('says to wait, and for how long', () => {
    const got = loginFailure(
      new ApiError('too many sign-in attempts', 429, 7),
      false,
    );
    expect(got).toEqual({
      action: 'show',
      message: 'Too many sign-in attempts. Try again in 7 seconds.',
    });
  });

  test('says "1 second" in the singular', () => {
    expect(loginFailure(new ApiError('x', 429, 1), false).message).toBe(
      'Too many sign-in attempts. Try again in 1 second.',
    );
  });

  test('turns a long wait into minutes', () => {
    expect(loginFailure(new ApiError('x', 429, 150), false).message).toBe(
      'Too many sign-in attempts. Try again in 3 minutes.',
    );
  });

  test('without a Retry-After still asks the visitor to wait', () => {
    expect(loginFailure(new ApiError('x', 429), false).message).toBe(
      'Too many sign-in attempts. Wait a moment, then try again.',
    );
  });

  test('is not taken for a missing passkey, whatever registration says', () => {
    const got = loginFailure(new ApiError('x', 429, 5), true);
    expect(got.action).toBe('show');
  });

  test('does not count towards the missing-passkey hint', () => {
    const next = loginFailureTracker();
    const notAllowed = Object.assign(new Error('x'), {
      name: 'NotAllowedError',
    });
    next(notAllowed, false);
    next(new ApiError('x', 429, 5), false);
    expect(next(notAllowed, false).message).toBe(
      'Sign-in was cancelled or timed out. Try again.',
    );
  });
});

describe('registrationFailure', () => {
  test('a cancelled prompt says no passkey was created', () => {
    const err = new Error('The operation is not allowed.');
    err.name = 'NotAllowedError';
    expect(registrationFailure(err)).toBe(
      'No passkey was created. Try again, or choose another way.',
    );
  });

  test('says to wait on a 429', () => {
    expect(registrationFailure(new ApiError('x', 429, 12))).toBe(
      'Too many sign-in attempts. Try again in 12 seconds.',
    );
  });

  test('shows any other failure as it came', () => {
    expect(registrationFailure(new Error('registration failed'))).toBe(
      'registration failed',
    );
  });

  test('has a message when there is none', () => {
    expect(registrationFailure(new Error(''))).toBe('Registration failed.');
  });
});
