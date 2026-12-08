import { describe, expect, test } from 'bun:test';
import { armedRowActions } from './armed-row-actions';

const open = { kind: 'open' };
const offers = {
  update: () => ({ ...open }),
  renovate: () => ({ label: 'Renovate: Rebase' }),
  dependabot: () => ({ ...open }),
};
const pr = (...actions: string[]) => ({
  behind: true,
  allowedActions: actions.map((action) => ({ action }) as never),
});
const NONE = { update: null, renovate: null, dependabot: null };

describe('armedRowActions (#6380)', () => {
  test('draws the listed bot rebase as a secondary button', () => {
    expect(armedRowActions(pr('renovate_rebase'), false, offers)).toEqual({
      ...NONE,
      renovate: { label: 'Renovate: Rebase', secondary: true },
    });
    // Rebase alone: Recreate stays in the pop-up.
    expect(armedRowActions(pr('dependabot_rebase'), false, offers)).toEqual({
      ...NONE,
      dependabot: { kind: 'single', main: open, secondary: true },
    });
  });

  test('draws Update branch where that is what is listed', () => {
    expect(armedRowActions(pr('update_branch'), false, offers)).toEqual({
      ...NONE,
      update: { ...open, secondary: true },
    });
  });

  test('draws nothing for a rebase already requested', () => {
    expect(
      armedRowActions(pr('dependabot_rebase'), false, {
        ...offers,
        dependabot: () => 'requested' as const,
      }),
    ).toEqual(NONE);
  });

  test('draws nothing when not behind, queued or held back', () => {
    const bot = pr('renovate_rebase', 'dependabot_rebase', 'update_branch');
    expect(armedRowActions({ ...bot, behind: false }, false, offers)).toEqual(
      NONE,
    );
    expect(armedRowActions({ ...bot, queued: {} }, false, offers)).toEqual(
      NONE,
    );
    expect(armedRowActions(bot, true, offers)).toEqual(NONE);
  });
});
