/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { earlierDataNotice } from '../earlier-data';
import { teachForgeLabels } from './forge-labels-fixture';
import { forgeLockReason } from './forge-lock';
import {
  chipClass,
  healthSentence,
  quietRestart,
  staleNote,
  startingRowsBanner,
} from './forge-starting';
import { resetForgeCapabilities } from './forges';
import { liveStatus } from './live-control';

// A forge read again while the server keeps running is not the server
// starting, and nothing on the page says it is.

const reconnect = {
  forge: 'github',
  reachable: false,
  starting: true,
  startingReason: 'reconnect' as const,
  cause: 'starting' as const,
  staleSince: '2026-01-01T10:00:00Z',
};
const restart = { ...reconnect, startingReason: 'server_start' as const };
const ago = () => '14m ago';

const text = (n: ReturnType<typeof earlierDataNotice>) =>
  `${n.before}${n.age?.text ?? ''}${n.after}`;

describe('a forge being read again', () => {
  // The labels are module state other files teach and reset, so this one says
  // what it starts from rather than take what the last file left.
  beforeEach(() => {
    resetForgeCapabilities();
    teachForgeLabels();
  });
  afterEach(resetForgeCapabilities);

  test('the notice says so, with the age and what waits', () => {
    const forges = [
      {
        label: 'github',
        staleSince: reconnect.staleSince,
        starting: true,
        reconnecting: true,
      },
    ];

    expect(text(earlierDataNotice(forges, ago))).toBe(
      'Forge Board is reading github again, so rows marked Earlier data are saved from 14m ago until github answers, and no action can run on them until then.',
    );
  });

  test('the notice says so beside a forge that is not answering', () => {
    const n = earlierDataNotice(
      [
        { label: 'Forgejo' },
        { label: 'GitHub', starting: true, reconnecting: true },
      ],
      ago,
    );

    expect(text(n)).toStartWith(
      "Forgejo isn't answering yet, and GitHub is being read again, so",
    );
  });

  test('its chip, announcement and age line say so', () => {
    expect(healthSentence('GitHub', reconnect)).toBe('GitHub being read again');
    expect(staleNote(reconnect, '14m ago')).toBe(
      'Being read again, showing data from 14m ago',
    );
    expect(chipClass(reconnect)).toBe('forge-health starting');
  });

  test('the live control says so', () => {
    expect(liveStatus(false, [reconnect])).toBe('Reading again');
    expect(liveStatus(false, [restart])).toBe('Starting up');
  });

  test('its actions stay locked, and the reason names no start', () => {
    const lock = forgeLockReason([reconnect], 'github');

    expect(lock?.code).toBe('forge_starting');
    expect(lock?.reason).toBe('Still reading this forge again.');
  });

  test('the Main branches banner says so', () => {
    expect(
      startingRowsBanner(
        [{ forge: 'github' }, { forge: 'github' }],
        [reconnect, { ...reconnect, forge: 'forgejo' }],
      ),
    ).toBe(
      'Forge Board is reading GitHub again, so 2 repositories show the saved status until GitHub answers. Those rows are marked stale.',
    );
    expect(startingRowsBanner([{ forge: 'github' }], [restart])).toBe(
      'The app is starting up, so 1 repository shows the status saved by the last run until the first refresh answers. Those rows are marked stale.',
    );
  });

  test('saved rows only moments old stay quiet', () => {
    const [quiet] = quietRestart(
      [reconnect],
      Date.parse('2026-01-01T10:01:00Z'),
    );

    expect<object>(quiet).toEqual({ forge: 'github', reachable: true });
  });
});
