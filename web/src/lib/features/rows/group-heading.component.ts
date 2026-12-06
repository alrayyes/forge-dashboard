import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '#lib/forges.js';
import { teachShippedForges } from '../../forges-fixture';
import { createRowCells } from './index.js';
import { type Part, pullRow } from './pull-row-fixture.js';

beforeEach(teachShippedForges);

// A group's heading in the list, with the note that follows it, then the
// group's rows.

type Cells = ReturnType<typeof createRowCells>;
type Heading = Extract<Part, { kind: 'heading' }>['heading'];

const all: Cells[] = [];

function props(over: Partial<Heading> = {}): Heading {
  return {
    group: {
      forge: 'github',
      repo: 'demo-owner/demo-repo',
      name: 'demo-owner/demo-repo',
      count: 3,
    },
    by: 'repo',
    info: { url: 'https://git.example.com/demo-owner/demo-repo' },
    pulls: true,
    ...over,
  };
}

function draw(...headings: Heading[]) {
  const cells = createRowCells({
    ago: () => '',
    titleHover: { track: () => {}, prune: () => {} },
    prefetch: () => {},
  } as unknown as Parameters<typeof createRowCells>[0]);
  all.push(cells);
  const list = document.body.appendChild(document.createElement('div'));
  const pulls = cells.pullList<never>(list);
  const again = (...next: Heading[]) =>
    pulls.draw(
      next.flatMap((heading, i): Part[] => [
        { kind: 'heading', heading },
        // The group's rows.
        pullRow(i + 1),
      ]),
      { oneLine: false, phone: false },
    );
  again(...headings);
  return { list, again };
}

/** The list's elements, by tag and class, in order. */
const order = (list: Element) =>
  [...list.children].map((el) =>
    el.className ? `${el.localName}.${el.classList[0]}` : el.localName,
  );

const parts = (heading: Element) =>
  [...heading.children].map((el) => [el.className, el.textContent]);

// The server sends each forge's badge tone; the badge reads it from there.
beforeEach(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { badgeTone: 'slate' } },
  ]);
});
afterEach(resetForgeCapabilities);

afterEach(() => {
  for (const cells of all.splice(0)) cells.destroy();
  document.body.replaceChildren();
});

test('a repository heading says forge, host, name, sync status and count', () => {
  const { list } = draw(
    props({ info: { url: 'https://git.example.com/a', hasWebhook: true } }),
  );

  const heading = list.querySelector('h3.group-heading') as HTMLElement;
  expect(parts(heading)).toEqual([
    ['forge-badge tone-slate', 'GitHub'],
    ['group-host', 'git.example.com'],
    ['group-name', 'demo-owner/demo-repo'],
    ['group-sync webhook', 'Webhook'],
    ['group-count', '3'],
  ]);
  // No text between the parts: the stylesheet alone spaces them.
  expect(heading.textContent).toBe(
    'GitHubgit.example.comdemo-owner/demo-repoWebhook3',
  );
  expect(heading.querySelector('.forge-badge > .dot')).not.toBeNull();
});

test('a repository with no webhook says it is polled', () => {
  const { list } = draw(props({ info: { hasWebhook: false } }));

  expect(list.querySelector('.group-sync.polling')?.textContent).toBe(
    'Polling',
  );
  expect(list.querySelector('.group-host')).toBeNull();
});

test('a repository the page knows nothing about gets no host or status', () => {
  const { list } = draw(props({ info: undefined }));

  expect(parts(list.querySelector('h3') as Element)).toEqual([
    ['forge-badge tone-slate', 'GitHub'],
    ['group-name', 'demo-owner/demo-repo'],
    ['group-count', '3'],
  ]);
});

test('a forge heading is its name and the count', () => {
  const { list } = draw(
    props({
      by: 'forge',
      group: { forge: 'github', repo: 'a/b', name: 'GitHub', count: 12 },
    }),
  );

  const heading = list.querySelector('h3') as HTMLElement;
  expect(heading.textContent).toBe('GitHub12');
  expect(parts(heading)).toEqual([['group-count', '12']]);
});

const forgejo = { forge: 'forgejo', repo: 'a/b', name: 'a/b', count: 1 };

test('a Forgejo pull request group says who merges, with a way to more', () => {
  const { list } = draw(props({ group: forgejo }));

  expect(order(list)).toEqual([
    'h3.group-heading',
    'p.group-callout',
    'div.row',
  ]);
  const note = list.querySelector('p.group-callout') as HTMLElement;
  expect(note.textContent).toBe(
    'Auto-merge on Forgejo is handled by Forge Dashboard, not Forgejo itself. Manage it in Settings.',
  );
  expect(note.querySelector('a')?.getAttribute('href')).toBe(
    '/settings.html#forgejo-auto-merge',
  );
});

test('an issue group has no auto-merge note', () => {
  const { list } = draw(props({ group: forgejo, pulls: false }));

  expect(order(list)).toEqual(['h3.group-heading', 'div.row']);
});

test('each heading goes before the rows of its group', () => {
  const { list } = draw(props(), props({ group: forgejo }));

  expect(order(list)).toEqual([
    'h3.group-heading',
    'div.row',
    'h3.group-heading',
    'p.group-callout',
    'div.row',
  ]);
});

test('a list drawn again holds only the new headings', () => {
  const { list, again } = draw(props({ group: forgejo }));

  again(props());

  expect(order(list)).toEqual(['h3.group-heading', 'div.row']);
});

test('a heading leaves the forge badge off when one forge is in the rows', () => {
  const { list } = draw(props({ fields: { forge: false } }));

  const heading = list.querySelector('h3') as Element;
  expect(heading.querySelector('.forge-badge')).toBeNull();
  expect(parts(heading).map(([cls]) => cls)).toEqual([
    'group-host',
    'group-name',
    'group-sync polling',
    'group-count',
  ]);
});
