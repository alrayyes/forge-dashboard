import { describe, expect, test } from 'bun:test';
import {
  earlierDataNotice,
  earlierForges,
  isEarlierData,
  isEarlierRow,
  isSaidAbove,
} from './earlier-data';

const ago = () => '10m ago';
const text = (n: ReturnType<typeof earlierDataNotice>) =>
  `${n.before}${n.age?.text ?? ''}${n.after}`;

describe('isEarlierData', () => {
  test('is the status the server gives a carried-over row', () => {
    expect(isEarlierData({ code: 'forge_unreachable' })).toBe(true);
  });

  test('is not a row-specific status, or none', () => {
    expect(isEarlierData({ code: 'held' })).toBe(false);
    expect(isEarlierData(undefined)).toBe(false);
  });
});

describe('earlierForges', () => {
  const marked = { forge: 'github', status: { code: 'forge_unreachable' } };
  const down = { forge: 'github', reachable: false };
  const up = { forge: 'github', reachable: true };

  test('names a forge once while it does not answer', () => {
    expect(earlierForges([marked, marked], [down])).toEqual(['github']);
    expect(
      earlierForges(
        [marked],
        [{ forge: 'github', reachable: true, starting: true }],
      ),
    ).toEqual(['github']);
  });

  test('names none once the forge answers, whatever the held rows say', () => {
    expect(earlierForges([marked], [up])).toEqual([]);
    expect(earlierForges([marked], [])).toEqual([]);
  });

  test('names none while another host of the kind answers', () => {
    expect(earlierForges([marked], [down, up])).toEqual([]);
  });

  test('names none for rows without the status', () => {
    expect(earlierForges([{ forge: 'github' }], [down])).toEqual([]);
  });
});

describe('earlierDataNotice', () => {
  test('names the forge and how old the answer is', () => {
    const notice = earlierDataNotice(
      [{ label: 'GitHub', staleSince: '2026-01-01T10:00:00Z' }],
      ago,
    );
    expect(text(notice)).toBe(
      "GitHub isn't answering yet, so rows marked Earlier data may be an earlier answer from 10m ago, and no action can run on them until it does.",
    );
    expect(notice.age?.since).toBe('2026-01-01T10:00:00Z');
  });

  test('leaves the age out when it is not known', () => {
    const notice = earlierDataNotice([{ label: 'Forgejo' }], ago);
    expect(text(notice)).toBe(
      "Forgejo isn't answering yet, so rows marked Earlier data may be an earlier answer, and no action can run on them until it does.",
    );
    expect(notice.age).toBeUndefined();
  });

  test('names two forges once, with the oldest age', () => {
    const notice = earlierDataNotice(
      [
        { label: 'GitHub', staleSince: '2026-01-01T10:00:00Z' },
        { label: 'Forgejo', staleSince: '2026-01-01T09:00:00Z' },
      ],
      ago,
    );
    expect(text(notice)).toStartWith(
      "GitHub and Forgejo aren't answering yet, so",
    );
    expect(text(notice)).toEndWith('until they do.');
    expect(notice.age?.since).toBe('2026-01-01T09:00:00Z');
  });

  test('names the forge that is not answering beside a refused one', () => {
    const notice = earlierDataNotice(
      [{ label: 'GitHub' }, { label: 'Forgejo', refused: true }],
      ago,
    );
    expect(text(notice)).toContain("GitHub isn't answering yet");
  });

  test('says the refused forge was refused for its rate limit', () => {
    const notice = earlierDataNotice(
      [{ label: 'GitHub' }, { label: 'Forgejo', refused: true }],
      ago,
    );
    expect(text(notice)).toContain('rate limit refused');
  });

  test('does not say no action can run beside a refused forge', () => {
    const notice = earlierDataNotice(
      [{ label: 'GitHub' }, { label: 'Forgejo', refused: true }],
      ago,
    );
    expect(text(notice)).not.toContain('no action can run');
  });

  test('is short beside a banner that already carries the sentence', () => {
    const notice = earlierDataNotice(
      [{ label: 'Forgejo', staleSince: '2026-01-01T10:00:00Z' }],
      ago,
      true,
    );
    expect(text(notice)).toBe(
      "Forgejo isn't answering yet either, and its rows are from 10m ago.",
    );
    expect(text(earlierDataNotice([{ label: 'Forgejo' }], ago, true))).toBe(
      "Forgejo isn't answering yet either.",
    );
  });

  test('says the dashboard is starting when every forge is saved rows from a restart', () => {
    const notice = earlierDataNotice(
      [
        { label: 'GitHub', staleSince: '2026-01-01T10:00:00Z', starting: true },
        { label: 'Forgejo', starting: true },
      ],
      ago,
    );
    expect(text(notice)).toBe(
      'Forge Board is starting up, so rows marked Earlier data are saved from 10m ago until GitHub and Forgejo answer, and no action can run on them until then.',
    );
    expect(text(notice)).not.toContain('answering yet');
    expect(notice.age?.since).toBe('2026-01-01T10:00:00Z');
  });

  test('says it for one starting forge, with no age when none is known', () => {
    expect(
      text(earlierDataNotice([{ label: 'Forgejo', starting: true }], ago)),
    ).toBe(
      'Forge Board is starting up, so rows marked Earlier data are saved until Forgejo answers, and no action can run on them until then.',
    );
  });

  test('keeps "isn\'t answering yet" for the forge that was asked, and does not blame the starting one', () => {
    const notice = earlierDataNotice(
      [
        { label: 'GitHub', staleSince: '2026-01-01T10:00:00Z' },
        { label: 'Forgejo', starting: true },
      ],
      ago,
    );
    expect(text(notice)).toBe(
      "GitHub isn't answering yet, and Forgejo is still starting up, so rows marked Earlier data may be an earlier answer from 10m ago, and no action can run on them until they do.",
    );
  });

  test('beside the banner, a starting forge is said to be starting', () => {
    expect(
      text(
        earlierDataNotice(
          [
            {
              label: 'Forgejo',
              staleSince: '2026-01-01T10:00:00Z',
              starting: true,
            },
          ],
          ago,
          true,
        ),
      ),
    ).toBe('Forgejo is still starting up too, and its rows are from 10m ago.');
    expect(
      text(
        earlierDataNotice(
          [{ label: 'GitHub' }, { label: 'Forgejo', starting: true }],
          ago,
          true,
        ),
      ),
    ).toBe(
      "GitHub isn't answering yet either, and Forgejo is still starting up.",
    );
  });
});

describe('after a rate-limited refresh (#6348)', () => {
  const forges = [
    {
      forge: 'github',
      reachable: false,
      errorKind: 'rate_limited' as const,
      rateLimits: [
        {
          name: 'rest' as const,
          limit: 5000,
          remaining: 0,
          resetsAt: '2030-01-01T00:00:00Z',
        },
      ],
    },
  ];

  test('rows with no forge_unreachable status are still earlier data', () => {
    const row = { forge: 'github', status: { code: 'rate_limited' } };
    expect(isEarlierRow(row, forges)).toBe(true);
    expect(earlierForges([row], forges)).toEqual(['github']);
    expect(isEarlierRow(row, [{ forge: 'github', reachable: true }])).toBe(
      false,
    );
  });

  test('no row prints the rate-limit sentence of its own', () => {
    expect(isSaidAbove({ code: 'rate_limited' })).toBe(true);
    expect(isSaidAbove({ code: 'forge_unreachable' })).toBe(true);
    expect(isSaidAbove({ code: 'conflict' })).toBe(false);
  });

  test('the notice does not say no action can run', () => {
    const says = earlierDataNotice(
      [{ label: 'GitHub', staleSince: '2026-10-22T11:00:00Z', refused: true }],
      () => '1h ago',
    );
    expect(`${says.before}${says.age?.text}${says.after}`).toBe(
      "GitHub's rate limit refused the last read, so rows marked Earlier data may be an earlier answer from 1h ago.",
    );
  });
});
