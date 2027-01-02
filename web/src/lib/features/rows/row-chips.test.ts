import { beforeEach, describe, expect, test } from 'bun:test';
import { prKey } from '#lib/data/pull-key.js';
import { rowClaim } from '#lib/data/row-claim.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { mergeParts } from '#lib/ui/merge-state.js';
import { updateRequestedIn } from '../../data/behind-signals.js';
import { teachShippedForges } from '../../data/forges-fixture';
import { createRowChips, type RowChipsPage } from './row-chips.js';

const pr = (over: Record<string, unknown> = {}) =>
  ({
    forge: 'github',
    repo: 'demo-owner/demo-repo',
    number: 7,
    title: 'Demo',
    ci: 'success',
    labels: [],
    ...over,
  }) as unknown as PullRequestItem;

function chips(over: Partial<RowChipsPage> = {}) {
  const page: RowChipsPage = {
    pipelineLive: () => null,
    rowFolds: () => new Map(),
    idScope: () => '',
    stateClaim: () => rowClaim({ kind: 'state', lock: null }),
    openPipelineDialog: () => {},
    proactiveActionLockReason: () => null,
    isSettled: () => false,
    fixRequested: () => false,
    updateRequested: () => false,
    queuedLive: () => null,
    checkingLineShown: () => false,
    forges: () => [],
    ciWaitIsStale: () => false,
    armedSaysCiWait: () => false,
    mergeWaitOf: () => null,
    statusAreaId: (item) => `status-${item.number}`,
    ...over,
  };
  return createRowChips(page);
}

describe('the Stopped chip of a pull request dropped from the merge queue', () => {
  const dropped = { state: 'dropped', reason: 'conflict' };

  test('says why, over what an armed auto-merge last said', () => {
    for (const autoMerge of [
      undefined,
      { state: 'waiting', message: 'Waiting for CI.' },
    ]) {
      const row = pr({ autoMerge, mergeQueuePlace: dropped });
      expect(chips().mergeFacts(row, true).stopped?.reason).toBe(
        "Dropped from the merge queue without merging: it conflicts with what's ahead of it.",
      );
    }
  });
});

describe('the CI pill', () => {
  test('is a plain badge when there is no pipeline, a button otherwise', () => {
    const c = chips();
    expect(c.ciPillProps(pr({ ci: 'none' })).onopen).toBeUndefined();
    expect(c.ciPillProps(pr()).onopen).toBeFunction();
    expect(c.ciPillProps(pr(), false).onopen).toBeUndefined();
    expect(c.ciPillProps(pr()).id).toBe(
      'pipeline-trigger-github-demo_howner-demo_hrepo-7',
    );
  });

  test('has its own id in the dialog, apart from the row behind it', () => {
    const c = chips({ idScope: () => 'dialog-' });
    expect(c.ciPillProps(pr()).id).toBe(
      'dialog-pipeline-trigger-github-demo_howner-demo_hrepo-7',
    );
  });

  test('reads the open dialog list over the snapshot', () => {
    const fold = {
      ci: 'failure',
      awaiting: false,
      counts: { failed: 1 },
    } as never;
    const c = chips({
      pipelineLive: () => ({ key: prKey(pr()), fold }),
    });
    expect(c.ciModel(pr()).status).toBe('failure');
    expect(c.ciModel(pr({ number: 8 })).status).toBe('success');
  });
});

describe('the state a row reads as running (#7714)', () => {
  const fold = (ci: string) => ({ ci, awaiting: false, counts: {} }) as never;
  const live = (ci: string) =>
    chips({
      pipelineLive: () => ({ key: prKey(pr()), fold: fold(ci) }),
    });

  test('is the snapshot, with no jobs read', () => {
    expect(chips().ciPillProps(pr({ ci: 'pending' })).status).toBe('pending');
    expect(chips().ciPillProps(pr({ ci: 'success' })).status).toBe('success');
  });

  test('is what the jobs say where they overrule a pending snapshot', () => {
    expect(live('success').ciPillProps(pr({ ci: 'pending' })).status).toBe(
      'success',
    );
  });

  test('is running where the jobs say so over a passed snapshot', () => {
    expect(live('pending').ciPillProps(pr({ ci: 'success' })).status).toBe(
      'pending',
    );
  });

  test('is pending after a branch update, as the pill is', () => {
    const c = chips({ updateRequested: () => true });
    expect(c.ciPillProps(pr({ ci: 'success' })).status).toBe('pending');
    expect(c.ciPillProps(pr({ ci: 'none' })).status).toBe('none');
  });

  test("is the pill's own state, whatever the rows read", () => {
    const c = live('success');
    const item = pr({ ci: 'pending' });
    expect(c.ciPillProps(item).status).toBe(c.ciModel(item).status);
  });
});

describe('the CI pill of a pipeline that is only queued', () => {
  const counts = { passed: 0, running: 0, waiting: 2, failed: 0, queued: 2 };
  const queued = { ci: 'pending', checks: counts, queuedOnly: true };

  test('says Queued from the snapshot, before any read of its jobs', () => {
    expect(chips().ciModel(pr(queued)).model.word).toBe('Queued');
  });

  test('keeps Running when the server does not say queued only', () => {
    const item = pr({ ...queued, queuedOnly: false });

    expect(chips().ciModel(item).model.word).toBe('Running');
  });

  test('lets the jobs it has read since overrule the snapshot', () => {
    const fold = {
      ci: 'pending',
      awaiting: false,
      counts: { passed: 0, running: 1, waiting: 1, failed: 0 },
      reportsQueued: true,
    } as never;
    const c = chips({ pipelineLive: () => ({ key: prKey(pr()), fold }) });

    expect(c.ciModel(pr(queued)).model.word).toBe('Running');
  });
});

describe('the CI pill during a branch update', () => {
  const counts = { passed: 2, running: 0, waiting: 0, failed: 1 };

  test('drops the old result, fill and count', () => {
    const fold = { ci: 'failure', awaiting: false, counts } as never;
    const c = chips({
      updateRequested: () => true,
      pipelineLive: () => ({ key: prKey(pr()), fold }),
    });
    const { status, model } = c.ciModel(
      pr({ ci: 'failure', checks: counts, runAwaitingApproval: 'waiting' }),
    );

    expect(status).toBe('pending');
    expect(model.word).toBe('Running');
    expect(model.fill).toBeUndefined();
    expect(model.count).toBe('');
  });

  test('leaves a pull request with no pipeline alone', () => {
    const c = chips({ updateRequested: () => true });

    expect(c.ciModel(pr({ ci: 'none' })).status).toBe('none');
  });
});

describe('a refused or expired branch update', () => {
  test('leaves the pill alone: only a queued one counts', () => {
    const item = pr();
    for (const phase of ['failed', 'expired', 'idle']) {
      expect(updateRequestedIn({ [prKey(item)]: { phase } })(item)).toBe(false);
    }
    expect(
      updateRequestedIn({ [prKey(item)]: { phase: 'queued' } })(item),
    ).toBe(true);
  });
});

describe('the attribute chips', () => {
  test('lists draft and bot in order, and leaves the bot out on request', () => {
    const c = chips();
    const item = pr({ draft: true, kind: 'dependency' });
    expect(c.attributeChips(item).map((x) => x.name)).toEqual(['draft', 'bot']);
    expect(c.attributeChips(item, false).map((x) => x.name)).toEqual(['draft']);
  });

  test('says auto-merge only when it is strictly enabled', () => {
    const c = chips();
    expect(c.autoMergePill(pr({ autoMergeEnabled: null }))).toBeNull();
    expect(c.autoMergePill(pr({ autoMergeEnabled: true }))?.label).toBe(
      'Auto-merge on',
    );
  });

  test('an armed row leaves the auto-merge chip to its toggle', () => {
    const c = chips();
    const item = pr({
      autoMergeEnabled: true,
      autoMerge: { state: 'waiting' },
    });
    expect(c.attributeChips(item, true, true).map((x) => x.name)).toEqual([]);
    expect(c.attributeChips(item).map((x) => x.name)).toEqual(['auto-merge']);
  });
});

describe('the status block', () => {
  const behind = pr({
    status: { code: 'behind', message: 'Behind', next: 'x' },
  });

  test('has a model with the server words and the status id', () => {
    const model = chips().statusModel(behind, false);
    expect(model?.id).toBe('status-7');
    expect(model?.message).toBe('Behind');
  });

  test('says nothing without a status', () => {
    expect(chips().statusModel(pr(), false)).toBeNull();
  });

  test('a stale CI wait hides it', () => {
    const c = chips({ ciWaitIsStale: () => true });
    expect(c.statusShown(behind, false)).toBeNull();
  });
});

describe('a confirmed conflict', () => {
  const conflicted = pr({
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    status: { code: 'conflict', message: 'Merge conflict', next: 'Resolve it' },
  });

  test.each([
    ['the row', true],
    ["the dialog's header", false],
  ])('draws the Conflict chip on %s', (_, onRow) => {
    const parts = mergeParts(chips().mergeFacts(conflicted, onRow));
    expect(parts?.pill?.label).toBe('Conflict');
  });
});

describe('a stopped auto-merge', () => {
  const refused = pr({
    autoMerge: { state: 'stopped', code: 'merge_refused', message: 'No.' },
  });

  test.each([
    ['the row', true, ''],
    ["the dialog's header", false, 'dialog-'],
  ])('draws the Stopped chip and its reason on %s', (_, onRow, scope) => {
    const facts = chips({ idScope: () => scope }).mergeFacts(refused, onRow);
    expect(mergeParts(facts)).toEqual({
      pill: { status: 'stopped', label: 'Stopped', earlier: '' },
      where: {
        text: 'No.',
        id: `${scope}stopped-reason-github-demo_howner-demo_hrepo-7`,
      },
    });
  });

  test('is left out of the header of a settled pull request', () => {
    const c = chips({ isSettled: () => true });
    expect(c.mergeFacts(refused, false).stopped).toBeUndefined();
  });
});

describe('the earlier-data marker', () => {
  const stale = pr({
    status: { code: 'forge_unreachable', message: 'Old data.' },
  });
  const marker = (c: ReturnType<typeof chips>, item = stale) =>
    c
      .attributeChips(item, true, true)
      .find((chip) => chip.name === 'earlier-data');

  // A held board keeps the marker after the forge answers again (#5169).
  test('says why in words that stay true once the forge answers, on the row only', () => {
    const c = chips();
    expect(marker(c)).toMatchObject({
      label: 'Earlier data',
      stale: {
        forge: 'github',
        message:
          "This may be an earlier answer, shown because the forge hadn't answered. No action can run on this row until it updates.",
        id: 'earlier-why-github-demo_howner-demo_hrepo-7',
      },
    });
    expect(c.attributeChips(stale).map((chip) => chip.name)).not.toContain(
      'earlier-data',
    );
  });

  test('is left out of a row with current data', () => {
    expect(marker(chips(), pr())).toBeUndefined();
  });
});

describe('which words say why a conflict locks a button', () => {
  const status = { code: 'conflict' };
  const conflicting = (over: Record<string, unknown> = {}) =>
    pr({ mergeStatus: 'conflicting', status, ...over });

  test('is the status block when the conflict is confirmed', () => {
    expect(chips().conflictReasonOf(conflicting())).toBe('status-7');
  });

  test('is the pill reason when the conflict is unconfirmed', () => {
    const item = conflicting({ conflictConfirmed: false });
    expect(chips({ idScope: () => 'a-' }).conflictReasonOf(item)).toBe(
      'a-conflict-reason-github-demo_howner-demo_hrepo-7',
    );
  });

  test('is nothing when the status is not a conflict', () => {
    expect(chips().conflictReasonOf(pr({ status: { code: 'ok' } }))).toBe(
      undefined,
    );
    expect(chips().conflictReasonOf(pr())).toBe(undefined);
  });
});

describe('what stands beside the pill reads the same CI (#8114)', () => {
  const counts = { passed: 0, running: 1, waiting: 0, failed: 0 };
  const running = { ci: 'pending', awaiting: false, counts } as never;
  const watched = () =>
    chips({ rowFolds: () => new Map([[prKey(pr()), running]]) });

  test('the merge-state facts', () => {
    expect(watched().mergeFacts(pr(), true).ci).toBe('pending');
    expect(chips().mergeFacts(pr(), true).ci).toBe('success');
  });

  test("a linked pull request's pill, counted from the live jobs", () => {
    const linked = { forge: 'github', repo: 'demo-owner/demo-repo', number: 7 };

    expect(
      watched().linkedCi({ ...linked, ci: 'success' } as never)?.label,
    ).toBe('Running');
  });
});

describe('a note that only repeats what the row draws (#4655)', () => {
  const blocked = (reason: string, message: string) => ({
    code: 'not_mergeable',
    message,
    reason,
  });
  const draft = pr({
    draft: true,
    status: blocked('draft', 'Draft pull request'),
  });
  const failing = pr({
    ci: 'failure',
    status: blocked('ci_failing', 'Blocked, CI is failing'),
  });

  test('is left off the row, and kept in the pop-up', () => {
    for (const item of [draft, failing]) {
      expect(chips().statusModel(item, true)).toBeNull();
      expect(chips().statusModel(item, false)).not.toBeNull();
    }
  });

  // #5879: in a stack the numbered step says it, so the row draws no note.
  test('leaves a stacked note off a row in a stack group, not off others', () => {
    const status = {
      code: 'stacked',
      message: 'Stacked on #1. Merge that one first.',
    };
    const grouped = pr({ stack: { position: 2, size: 2 }, status });

    expect(chips().statusModel(grouped, true)).toBeNull();
    expect(chips().statusModel(grouped, false)).not.toBeNull();
    expect(chips().statusModel(pr({ status }), true)).not.toBeNull();
  });

  test('stays where the pill does not read Failed', () => {
    const item = pr({ ci: 'success', status: failing.status });

    expect(chips().statusModel(item, true)).not.toBeNull();
  });

  test('stays where no Draft chip says it', () => {
    const item = pr({ draft: false, status: draft.status });

    expect(chips().statusModel(item, true)).not.toBeNull();
  });

  test("gives the row's Draft chip the note's id and words", () => {
    const [chip] = chips().attributeChips(draft, true, true);

    expect(chip).toMatchObject({
      label: 'Draft',
      id: 'status-7',
      more: 'pull request',
    });
  });

  test('leaves the id off the pop-up chip, which has the note', () => {
    const [chip] = chips().attributeChips(draft);

    expect(chip?.id).toBeUndefined();
  });
});

describe('the box a row says its reason in (#8934)', () => {
  beforeEach(teachShippedForges);

  const refused = pr({
    forge: 'forgejo',
    autoMerge: {
      state: 'stopped',
      code: 'permission',
      message: 'Long words.',
      notice: {
        level: 'error',
        title: 'The forge refused the merge',
        line: 'Permission missing. Check it in Settings',
      },
    },
  });
  const unconfirmed = pr({
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
    status: { code: 'conflict', message: 'Long words.' },
    conflictNotice: {
      level: 'warning',
      title: 'Conflict not confirmed',
      line: 'Update the branch to find out',
      unansweredLine: 'Check again once the forge answers',
    },
  });
  const stopId = 'stopped-reason-forgejo-demo_howner-demo_hrepo-7';

  test('holds a stop, with the id Cancel is described by', () => {
    const model = chips().statusModel(refused, true);

    expect(model).toMatchObject({
      id: 'status-7',
      level: 'error',
      next: 'Permission missing. Check it in Settings',
      second: null,
      stopId,
    });
    expect(chips().stoppedFacts(refused)).toMatchObject({ id: stopId });
  });

  test('takes the place of the Stopped pill on the row', () => {
    expect(mergeParts(chips().mergeFacts(refused, true))).toBeNull();
  });

  test('leaves the pop-up its pill, red for an error', () => {
    expect(mergeParts(chips().mergeFacts(refused, false))?.pill?.status).toBe(
      'stopped error',
    );
  });

  test('takes the place of the unconfirmed conflict pill', () => {
    const c = chips();

    expect(mergeParts(c.mergeFacts(unconfirmed, true))).toBeNull();
    expect(c.statusModel(unconfirmed, true)).toMatchObject({
      message: 'Conflict not confirmed',
      next: 'Update the branch to find out',
      earlier: null,
    });
    expect(c.conflictReasonOf(unconfirmed)).toBe('status-7');
  });

  test('marks an unconfirmed conflict its forge cannot be asked about', () => {
    const c = chips({
      stateClaim: () =>
        rowClaim({
          kind: 'state',
          lock: { code: 'forge_unreachable', reason: 'Down.' } as never,
        }),
    });
    const model = c.statusModel(unconfirmed, true);

    expect(model?.next).toBe('Check again once GitHub answers');
    expect(model?.earlier).toBe('This is an earlier answer.');
  });
});
