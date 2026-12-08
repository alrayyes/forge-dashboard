import { afterEach, expect, test, vi } from 'vitest';
import type { AutoUpdate } from '#lib/auto-update.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createAutoUpdate } from './auto-update.js';

const fromRepo = { enabled: false, source: 'repo', unavailable: null };
const pull = (autoUpdate = fromRepo) =>
  ({
    forge: 'f',
    repo: 'o/n',
    number: 7,
    autoUpdate: { ...autoUpdate } as AutoUpdate,
  }) as PullRequestItem;

function setUp(item = pull()) {
  const page = {
    failures: {} as Record<string, string>,
    seq: () => 5,
    lists: () => [] as PullRequestItem[][],
    refresh: vi.fn(async () => {}),
    drawDialog: vi.fn(),
    redraw: vi.fn(),
    announce: vi.fn(),
    isSettled: () => false,
    scope: () => 'dialog-',
  };
  return { page, item, update: createAutoUpdate(page) };
}

// Each write waits until the test answers it.
function server() {
  const sent: unknown[] = [];
  const answers: ((status: number) => void)[] = [];
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string).enabled);
    return new Promise((resolve) => {
      answers.push((status) => resolve({ status }));
    });
  });
  return { sent, answer: (status: number) => answers.shift()?.(status) };
}

const boxOf = (option: HTMLElement | null) =>
  option?.querySelector('input') as HTMLInputElement;

// A checkbox off the document fires no change event.
function draw(option: HTMLElement | null) {
  document.body.append(option as HTMLElement);
  return boxOf(option);
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test('a settled pull request has no checkbox', () => {
  const { page, item } = setUp();
  const update = createAutoUpdate({ ...page, isSettled: () => true });

  expect(update.option(item)).toBeNull();
});

test('the last click wins while a write is in flight', async () => {
  const forge = server();
  const { page, item, update } = setUp();
  const box = draw(update.option(item));
  expect(box.id).toContain('dialog-auto-update-');

  box.click();
  box.click();
  expect(forge.sent).toEqual([true]);
  expect(update.option(item)?.textContent).toContain('Saving…');
  expect(boxOf(update.option(item)).checked).toBe(false);

  forge.answer(204);
  await vi.waitFor(() => expect(forge.sent).toEqual([true, false]));
  forge.answer(204);

  await vi.waitFor(() => expect(page.redraw).toHaveBeenCalledOnce());
  expect(item.autoUpdate).toMatchObject({
    enabled: false,
    source: 'pullRequest',
  });
  expect(page.refresh).toHaveBeenCalledOnce();
  expect(page.announce).toHaveBeenCalledWith(
    'Automatic updates saved for o/n#7.',
  );
});

test('a refused change is said and leaves the pull request alone', async () => {
  const forge = server();
  const { page, item, update } = setUp();

  draw(update.option(item)).click();
  forge.answer(500);

  await vi.waitFor(() => expect(page.redraw).toHaveBeenCalledOnce());
  expect(page.failures[prKey(item)]).toBe(
    "Couldn't change automatic updates for o/n#7. Try again.",
  );
  expect(item.autoUpdate).toMatchObject(fromRepo);
  expect(page.refresh).not.toHaveBeenCalled();
});

test('an accepted choice covers an older read, not a later one', async () => {
  const forge = server();
  const { page, item, update } = setUp();
  draw(update.option(item)).click();
  forge.answer(204);
  await vi.waitFor(() => expect(page.redraw).toHaveBeenCalledOnce());

  expect(update.withChoices([pull()], 5)[0].autoUpdate).toMatchObject({
    enabled: true,
    source: 'pullRequest',
  });
  expect(update.withChoices([pull()], 6)[0].autoUpdate).toMatchObject(fromRepo);
  expect(update.withChoices([pull()], 5)[0].autoUpdate).toMatchObject(fromRepo);
});
