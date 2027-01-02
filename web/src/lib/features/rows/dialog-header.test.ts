import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { forgeLabelOf } from '#lib/data/forges.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createDialogHeader, type DialogHeaderPage } from './dialog-header.js';

// No DOM in a unit test: just enough of an element to read back what was built.
class Element {
  className = '';
  textContent = '';
  children: Element[] = [];
  attributes: Record<string, string> = {};
  classList = { add: (name: string) => (this.className += ` ${name}`) };
  constructor(readonly tag: string) {}
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  appendChild(child: Element) {
    this.children.push(child);
    return child;
  }
  append(...children: Element[]) {
    this.children.push(...children);
  }
}

const real = globalThis.document;
beforeAll(() => {
  globalThis.document = {
    createElement: (tag: string) => new Element(tag),
  } as never;
});
afterAll(() => {
  globalThis.document = real;
});

const pr = (over: Record<string, unknown> = {}) =>
  ({
    forge: 'github',
    repo: 'demo-owner/demo-repo',
    number: 7,
    title: 'Demo',
    labels: [],
    ...over,
  }) as unknown as PullRequestItem;

function header(over: Partial<DialogHeaderPage<string>> = {}) {
  const drawn: { chips: string[]; scoped: boolean[] } = {
    chips: [],
    scoped: [],
  };
  let inScope = false;
  const page: DialogHeaderPage<string> = {
    parts: {
      drawCi: () => {},
      drawMerge: () => {},
      drawStatusBlock: () => null,
      cluster: (_name, chips) => {
        drawn.chips = chips.map((chip) => chip.name ?? chip.label);
        return new Element('div') as never;
      },
    },
    ciPillProps: () => ({}) as never,
    mergeFacts: () => {
      drawn.scoped.push(inScope);
      return {} as never;
    },
    attributeChips: () => [],
    statusModel: () => null,
    inDialogScope: (build) => {
      inScope = true;
      try {
        return build();
      } finally {
        inScope = false;
      }
    },
    isSettled: () => false,
    claimed: (pill) => pill,
    armedChipOf: () => null,
    hasAutoMergeSwitch: () => false,
    related: (item) => `related-${item.number}`,
    ...over,
  };
  return { drawn, ...createDialogHeader(page) };
}

describe('the dialog of a queued pull request', () => {
  const texts = (node: unknown) =>
    (node as Element).children.map((child) => child.textContent);

  test('says its position and what happens next, and nothing else', () => {
    const h = header({
      statusModel: () => ({ earlier: null }) as never,
    });
    const block = h.dialogStatus(
      pr({ mergeQueuePlace: { state: 'queued', position: 3 } }),
    );
    expect((block as never as Element).className).toBe('details-merge-queue');
    expect(texts(block)).toEqual([
      'In merge queue',
      'Position 3.',
      // Another file's seeded names may still be in the registry.
      `${forgeLabelOf('github')} merges it when its turn comes and its checks pass there.`,
    ]);
  });
});

describe('the dialog header', () => {
  test('is a Status group, the attributes and the related band', () => {
    const h = header();
    const got = h.detailsStatus(pr());
    expect((got.state as never as Element).attributes).toEqual({
      role: 'group',
      'aria-label': 'Status',
    });
    expect(got.related).toBe('related-7');
    expect(h.drawn.scoped).toEqual([true]);
  });

  test('draws the CI pill so it opens the checks dialog, as a row does', () => {
    const asked: Array<boolean | undefined> = [];
    const h = header({
      ciPillProps: (_item, interactive) => {
        asked.push(interactive);
        return {} as never;
      },
    });
    h.detailsStatus(pr());
    expect(asked).toEqual([true]);
  });

  test('draws no Out of date chip, only the release version (#8472)', () => {
    const h = header();
    h.detailsStatus(
      pr({ behind: true, kind: 'release', title: 'chore: release 1.2.3' }),
    );
    expect(h.drawn.chips).toEqual(['mono']);
  });

  test('leaves the conflict files to the dialog note, not the header', () => {
    const facts: unknown[] = [];
    const h = header({
      mergeFacts: () =>
        ({
          status: 'conflicting',
          conflict: { confirmed: true, files: ['a.ts'] },
        }) as never,
      parts: {
        drawCi: () => {},
        drawMerge: (_host, merge) => void facts.push(merge),
        drawStatusBlock: () => null,
        cluster: () => new Element('div') as never,
      },
    });
    h.detailsStatus(
      pr({
        mergeStatus: 'conflicting',
        conflictConfirmed: true,
        conflictFiles: ['a.ts'],
      }),
    );
    expect(facts).toEqual([
      {
        status: 'conflicting',
        conflict: { confirmed: true, files: [] },
      },
    ]);
  });

  test('leaves the auto-merge chip to the switch where there is one', () => {
    const attributeChips = () => [{ name: 'auto-merge', label: 'on' } as never];
    const without = header({ attributeChips });
    without.detailsStatus(pr());
    expect(without.drawn.chips).toEqual(['auto-merge']);
    const switched = header({
      attributeChips,
      hasAutoMergeSwitch: () => true,
    });
    switched.detailsStatus(pr());
    expect(switched.drawn.chips).toEqual([]);
  });

  test('leaves the auto-merge chip to the armed block where there is no switch', () => {
    const attributeChips = () => [{ name: 'auto-merge', label: 'on' } as never];
    const armedBlock = header({
      attributeChips,
      armedChipOf: () =>
        ({
          state: 'waiting',
          icon: 'hourglass',
          label: 'Waiting for CI',
          detail: '',
          tooltip: 'Auto-merge is waiting for checks to finish.',
          showAgo: false,
          countdown: false,
        }) as never,
    });
    armedBlock.detailsStatus(pr());
    expect(armedBlock.drawn.chips).toEqual([]);
    const settled = header({
      attributeChips,
      isSettled: () => true,
      armedChipOf: () => ({ label: 'x' }) as never,
    });
    settled.detailsStatus(pr());
    expect(settled.drawn.chips).toEqual(['auto-merge']);
  });

  test('leaves the auto-update chip to the switch in the Automation card', () => {
    const attributeChips = () => [
      { name: 'auto-update', label: 'Auto-update on' } as never,
      { name: 'bot', label: 'bot' } as never,
    ];
    const item = pr({ autoUpdate: { enabled: true, source: 'pullRequest' } });
    const open = header({ attributeChips });
    open.detailsStatus(item);
    expect(open.drawn.chips).toEqual(['bot']);
    // A settled pull request has no switch, so the chip is the one statement.
    const settled = header({ attributeChips, isSettled: () => true });
    settled.detailsStatus(item);
    expect(settled.drawn.chips).toEqual(['auto-update', 'bot']);
  });

  test('drops only the auto-merge chip, and keeps the others', () => {
    const attributeChips = () => [
      { name: 'auto-merge', label: 'on' } as never,
      { name: 'bot', label: 'bot' } as never,
    ];
    const switched = header({ attributeChips, hasAutoMergeSwitch: () => true });
    switched.detailsStatus(pr());
    expect(switched.drawn.chips).toEqual(['bot']);
    const armedBlock = header({
      attributeChips,
      armedChipOf: () => ({ label: 'x' }) as never,
    });
    armedBlock.detailsStatus(pr());
    expect(armedBlock.drawn.chips).toEqual(['bot']);
  });

  const conflicted = (code: string) =>
    pr({
      mergeStatus: 'conflicting',
      conflictConfirmed: true,
      conflictFiles: ['a.ts'],
      baseBranch: 'main',
      status: { code, message: 'words' },
    } as never);
  const model = () => ({ earlier: null }) as never;

  test('leaves the conflict words to the dialog note', () => {
    const h = header({ statusModel: model });
    expect(h.dialogStatus(conflicted('conflict'))).toBeNull();
  });

  test('keeps another status on a conflicting pull request', () => {
    const h = header({ statusModel: model });
    expect(h.dialogStatus(conflicted('stacked'))).not.toBeNull();
  });

  test('keeps the armed wait where the conflict note replaces the status', () => {
    const h = header({
      statusModel: model,
      armedChipOf: () =>
        ({
          state: 'waiting',
          label: 'Waiting',
          detail: '',
          tooltip: 'T',
        }) as never,
    });
    const status = h.dialogStatus(conflicted('conflict')) as never as Element;
    expect(status.className).toBe('details-auto-merge');
  });

  test('gives the note the base, the files and the earlier-answer mark', () => {
    const marked: unknown[] = [];
    const item = conflicted('conflict');
    const h = header({
      claimed: (node, of) => {
        marked.push(of);
        return node;
      },
    });
    const conflict = h.conflict(item);
    expect(conflict).toMatchObject({ base: 'main', files: ['a.ts'] });
    conflict?.mark?.({} as HTMLElement);
    expect(marked).toEqual([item]);
    expect(h.conflict(pr())).toBeNull();
  });

  test('has no status block for a settled pull request', () => {
    const h = header({
      isSettled: () => true,
      statusModel: () => ({ earlier: null }) as never,
    });
    expect(h.dialogStatus(pr())).toBeNull();
  });

  const armed = () =>
    ({
      state: 'waiting',
      icon: 'hourglass',
      label: 'Waiting for CI',
      detail: '',
      tooltip: 'Auto-merge is waiting for checks to finish.',
      showAgo: false,
      countdown: false,
    }) as never;

  test('says the armed wait for the Automation card, not in the status block, where there is a switch', () => {
    const h = header({
      armedChipOf: armed,
      hasAutoMergeSwitch: () => true,
      statusModel: () => ({ earlier: null }) as never,
    });
    expect(h.armedWords(pr())).toEqual([
      'Waiting for CI',
      'Auto-merge is waiting for checks to finish.',
    ]);
    const area = h.dialogStatus(pr()) as never as Element;
    expect(area.className).toBe('status-area');
    expect(area.children).toEqual([]);
  });

  test('keeps the armed wait in the status block where no switch can show it', () => {
    const h = header({ armedChipOf: armed, hasAutoMergeSwitch: () => false });
    expect(h.armedWords(pr())).toBeNull();
    const block = h.dialogStatus(pr()) as never as Element;
    expect(block.className).toBe('details-auto-merge');
  });

  const stoppedFacts = () =>
    ({ stopped: { reason: 'No.', id: 'dialog-reason' } }) as never;

  test.each([true, false])(
    'leaves a Stopped chip to say it, with a switch: %s',
    (switched) => {
      const h = header({
        armedChipOf: armed,
        hasAutoMergeSwitch: () => switched,
        mergeFacts: stoppedFacts,
      });
      expect(h.armedWords(pr())).toBeNull();
      expect(h.dialogStatus(pr())).toBeNull();
    },
  );

  test("names the Stopped chip's reason, built in the dialog's scope", () => {
    const scoped: boolean[] = [];
    const h = header({
      inDialogScope: (build) => {
        scoped.push(true);
        return build();
      },
      mergeFacts: stoppedFacts,
    });
    expect(h.stoppedReasonId(pr())).toBe('dialog-reason');
    expect(scoped).toEqual([true]);
    expect(header().stoppedReasonId(pr())).toBeUndefined();
  });

  test('has no armed words when nothing is armed', () => {
    const h = header({ hasAutoMergeSwitch: () => true });
    expect(h.armedWords(pr())).toBeNull();
  });
});
