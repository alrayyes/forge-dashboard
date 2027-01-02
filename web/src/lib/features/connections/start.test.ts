/// <reference types="bun" />
import { afterEach, expect, test } from 'bun:test';
import { leaveAllowed, resetLeave } from '../../data/settings-leave';
import { startSignIn } from './start';

afterEach(resetLeave);

function stub(res: Response) {
  const location = { href: '' };
  const { window, fetch } = globalThis;
  Object.assign(globalThis, {
    window: { location },
    fetch: () => Promise.resolve(res),
  });
  return {
    location,
    restore: () => Object.assign(globalThis, { window, fetch }),
  };
}

test('going to the forge to sign in is not asked about', async () => {
  const s = stub(Response.json({ authorizeUrl: 'https://forge.example/auth' }));
  try {
    expect(await startSignIn('forgejo', {} as never)).toBeNull();
    expect(s.location.href).toBe('https://forge.example/auth');
    expect(leaveAllowed()).toBe(true);
  } finally {
    s.restore();
  }
});

test('a refused sign-in stays, so it stays asked about', async () => {
  const s = stub(Response.json({ error: 'no' }, { status: 400 }));
  try {
    expect(await startSignIn('forgejo', {} as never)).toEqual({ error: 'no' });
    expect(leaveAllowed()).toBe(false);
  } finally {
    s.restore();
  }
});
