/// <reference types="bun" />
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  forgeIds,
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './lib/data/forges';
import { allowLeaving, leaveAllowed } from './lib/data/settings-leave';
import { goToSignIn, signOut } from './lib/data/sign-in';
import {
  hasTouched,
  heldPicks,
  holdStale,
  type SharedFilterState,
  touchKey,
} from './lib/filters';
import { resetFilterState } from './test-setup';

// A test that leaves filter state behind fails another one under some random
// orders (#4206). The preload clears it; these pin that it does, and that
// bun runs it. They read state and a file, so no order changes the outcome.
describe('the unit test preload', () => {
  // The last test leaves its state behind too, and nothing follows it in this
  // file. Clear it here, so the next file starts clean with or without the
  // preload (#4214).
  afterAll(() => {
    resetFilterState();
    resetForgeCapabilities();
  });
  // Every test here leaves state behind, then the next one checks it is gone.
  // Hooks run preload first, so only the preload can make this pass. It holds
  // in any order, since each test but the first follows a leaving one.
  afterEach(() => {
    touchKey('pr', 'ci');
    holdStale(
      { shared: { author: 'ryan' }, pr: {}, issue: {}, view: {} },
      'shared',
      'author',
    );
    registerForgeCapabilities([{ forge: 'forgejo' }]);
  });
  beforeEach(() => {
    expect(hasTouched()).toBe(false);
    expect(heldPicks()).toHaveLength(0);
    expect(forgeIds()).toEqual([]);
  });

  test('clears touched keys and held picks', () => {
    const state: SharedFilterState = {
      shared: { author: 'ryan' },
      pr: {},
      issue: {},
      view: {},
    };
    touchKey('pr', 'ci');
    holdStale(state, 'shared', 'author');
    expect(hasTouched()).toBe(true);
    expect(heldPicks()).toHaveLength(1);

    resetFilterState();

    expect(hasTouched()).toBe(false);
    expect(heldPicks()).toHaveLength(0);
  });

  test('is named in bunfig.toml, so bun runs it before every test', () => {
    const bunfig = readFileSync(
      new URL('../../bunfig.toml', import.meta.url),
      'utf8',
    );
    const test = bunfig.split(/^\[test\]$/m)[1] ?? '';
    expect(test).toMatch(/preload\s*=\s*\[[^\]]*\.\/web\/src\/test-setup\.ts/);
  });

  // time.svelte.ts is a rune module that bun loads as plain TypeScript, where
  // $state is undefined (#4466). action-error.test.ts reaches it with no mock
  // of its own, so it passed only after another file had mocked the module
  // for the whole process, and failed under the random orders that ran it
  // first. Run it alone in a fresh process: the preload has to be enough.
  test('a file that reaches a rune module passes without another file first', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const run = Bun.spawnSync(
      ['bun', 'test', 'web/src/lib/action-error.test.ts'],
      { cwd: root, stdout: 'pipe', stderr: 'pipe' },
    );
    expect(run.stderr.toString() + run.stdout.toString()).not.toContain(
      '$state is not defined',
    );
    expect(run.exitCode).toBe(0);
  });

  // Leaving on purpose and signing out are module state too. A file that sets
  // them and doesn't undo them changed the first test of whichever file ran
  // next (#6702). Each test here leaves both set; the next must find them clear.
  describe('leave and sign-out state', () => {
    afterEach(() => {
      allowLeaving();
      const { window, fetch } = globalThis;
      Object.assign(globalThis, {
        window: {
          location: {
            origin: 'https://b.example',
            pathname: '/',
            search: '',
            href: '',
          },
        },
        fetch: () => new Promise(() => {}),
      });
      try {
        signOut();
      } finally {
        Object.assign(globalThis, { window, fetch });
      }
    });

    for (const n of [1, 2]) {
      test(`starts clear, run ${n}`, () => {
        expect(leaveAllowed()).toBe(false);
        const location = {
          origin: 'https://b.example',
          pathname: '/bots.html',
          search: '',
          href: '',
        };
        const { window } = globalThis;
        Object.assign(globalThis, { window: { location } });
        try {
          goToSignIn();
        } finally {
          Object.assign(globalThis, { window });
        }
        expect(location.href).toBe('/login.html?next=%2Fbots.html');
      });
    }
  });
});
