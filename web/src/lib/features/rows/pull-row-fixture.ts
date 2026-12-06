// A pull request row as the board says it to the list, for the tests that draw
// one.

import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import type { PullPart } from './index.js';

export type Part = PullPart<never>;
export type One = Extract<Part, { kind: 'row' }>;

const REPO = 'demo-owner/demo-repo';

export type Over = Partial<One['row']> & {
  title?: string;
  built?: Partial<One['built']>;
  drawn?: One['drawn'];
};

/** What a row's title or CI pill was clicked for, oldest first. */
export const opened: string[] = [];

export function pullRow(number: number, over: Over = {}): One {
  const { title = `Pull ${number}`, built, drawn, ...props } = over;
  const item = {
    forge: 'github',
    repo: REPO,
    number,
    title,
    url: `https://example.com/${REPO}/pull/${number}`,
    labels: [],
    author: 'demo-user',
    authorUrl: 'https://example.com/demo-user',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
  };
  return {
    kind: 'row',
    row: {
      rowKey: `github/${REPO}#${number}`,
      item,
      logoUrl: undefined,
      triggerId: `details-trigger-${number}`,
      activeLabel: '',
      detailsRef: {
        forge: 'github',
        repo: REPO,
        subject: 'pull-request',
        number,
      },
      pills: [],
      release: false,
      armed: false,
      blockedReason: null,
      closeLock: null,
      queue: null,
      autoMerge: null,
      mergeAction: null,
      close: null,
      renovate: null,
      renovateFix: null,
      dependabot: null,
      dependabotFix: null,
      update: null,
      updateFix: null,
      chips: [{ name: 'draft', label: 'Draft' }],
      status: null,
      stack: null,
      ci: {
        model: ciPillModel({
          cls: 'failure',
          glyph: 'failure',
          word: 'Failed',
        }),
        id: `pipeline-trigger-${number}`,
        onopen: () => opened.push(`pipeline ${title}`),
      },
      merge: { status: 'blocked', ci: 'success', conflict: {}, earlier: '' },
      review: {
        item: { reviewComments: 0 },
        triggerId: `review-pill-${number}`,
        onOpen: () => {},
      },
      onOpen: () => opened.push(title),
      onLabelClick: () => {},
      onOpenLinked: () => {},
      ...props,
    },
    built: { wait: null, leading: [], actions: [], fix: null, ...built },
    drawn,
  };
}
