import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { AutoUpdate } from '#lib/data/auto-update.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createAutoUpdate } from './auto-update.js';

const fromRepo: AutoUpdate = {
  enabled: false,
  source: 'repo',
  unavailable: null,
};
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

// The option's switch, with its state read the way a screen reader does.
const boxOf = (option: HTMLElement | null) => {
  const button = option?.querySelector('[role="switch"]') as HTMLButtonElement;
  return Object.assign(button, {
    get checked() {
      return button.getAttribute('aria-checked') === 'true';
    },
  });
};

// A control off the document gets no click.
function draw(option: HTMLElement | null) {
  document.body.append(option as HTMLElement);
  return boxOf(option);
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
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

// Criteria 1 to 3 of #6817: the dialog's control is the shared switch, with the
// note that says where the value comes from and the reset to the repo.
test('is the shared switch, not a checkbox, named by its fixed label', () => {
  const { item, update } = setUp();
  const option = update.option(item) as HTMLElement;
  draw(option);

  expect(option.querySelector('input')).toBeNull();
  const box = boxOf(option);
  expect(box.getAttribute('role')).toBe('switch');
  expect(box.querySelector('.row-action-switch')).not.toBeNull();
  expect(box.textContent).toBe('Auto-update');
});

test('following the repo, the note says so and that a change is for this pull request only', () => {
  const { item, update } = setUp();
  const option = update.option(item) as HTMLElement;
  draw(option);

  const note = option.querySelector('.auto-update-note') as HTMLElement;
  expect(note.textContent).toBe(
    "Follows the repo's setting. Changing it here applies to this pull request only.",
  );
  expect(boxOf(option).getAttribute('aria-describedby')).toBe(note.id);
  expect(option.querySelector('.auto-update-reset')).toBeNull();
});

test('a choice of its own keeps the reset, which hands it back to the repo', async () => {
  const forge = server();
  const { page, item, update } = setUp(
    pull({ enabled: true, source: 'pullRequest', unavailable: null }),
  );
  const option = update.option(item) as HTMLElement;
  draw(option);

  const reset = option.querySelector('.auto-update-reset') as HTMLElement;
  expect(reset.textContent).toBe("Use the repo's setting");
  reset.click();
  forge.answer(204);

  await vi.waitFor(() => expect(page.redraw).toHaveBeenCalledOnce());
  expect(forge.sent).toEqual([null]);
});

// #6851: handing the setting back to the repo finishes no job, so it is not
// drawn as the Automation card's primary action beside Merge.
test('the reset is outlined, not solid accent', () => {
  const { item, update } = setUp(
    pull({ enabled: true, source: 'pullRequest', unavailable: null }),
  );
  const option = update.option(item) as HTMLElement;
  draw(option);
  const probe = document.body.appendChild(document.createElement('span'));
  probe.style.backgroundColor = 'var(--accent)';
  const reset = option.querySelector('.auto-update-reset') as HTMLElement;

  expect(getComputedStyle(reset).backgroundColor).not.toBe(
    getComputedStyle(probe).backgroundColor,
  );
});

test('where it cannot apply it is aria-disabled, still focusable, with the reason linked', () => {
  const forge = server();
  const { item, update } = setUp(
    pull({
      enabled: false,
      source: 'repo',
      unavailable: { code: 'draft', reason: 'A draft is never updated.' },
    } as never),
  );
  const option = update.option(item) as HTMLElement;
  const box = draw(option);

  box.focus();
  box.click();

  expect(box.getAttribute('aria-disabled')).toBe('true');
  expect(box.disabled).toBe(false);
  expect(document.activeElement).toBe(box);
  const note = document.getElementById(
    box.getAttribute('aria-describedby') as string,
  );
  expect(note?.textContent).toBe('A draft is never updated.');
  expect(forge.sent).toEqual([]);
});

// #8509: "repo's setting" leads to the repo's switches in Settings.
const noteIn = (option: HTMLElement) =>
  option.querySelector('.auto-update-note') as HTMLElement;

test.each(['light', 'dark'])(
  'following the repo, "repo\'s setting" links to it and reads as before, axe clean, %s',
  async (scheme) => {
    document.documentElement.setAttribute('data-theme', scheme);
    const { item, update } = setUp();
    const host = document.body.appendChild(document.createElement('div'));
    host.style.background = 'var(--surface)';
    const option = update.option(item) as HTMLElement;
    host.append(option);

    const link = noteIn(option).querySelector('a') as HTMLAnchorElement;
    expect(link.textContent).toBe("repo's setting");
    expect(link.getAttribute('href')).toBe('/settings.html#repositories');
    expect(link.id).toBe(`${noteIn(option).id.replace(/note$/, 'setting')}`);
    expect(noteIn(option).textContent).toBe(
      "Follows the repo's setting. Changing it here applies to this pull request only.",
    );

    // A native link in the tab order, so Enter follows it.
    boxOf(option).focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(link);
    const followed = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', followed);
    await userEvent.keyboard('{Enter}');
    expect(followed).toHaveBeenCalledOnce();

    const { violations } = await axe.run(host, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  },
);

test.each<[string, Partial<AutoUpdate>]>([
  ['a choice for this pull request', { source: 'pullRequest' }],
  ['auto-merge', { enabled: true, source: 'autoMerge' }],
  [
    'unavailable',
    {
      unavailable: { code: 'draft', reason: 'A draft is never updated.' },
    } as never,
  ],
  [
    'a failed update',
    { enabled: true, failure: { reason: 'Conflict.' } } as never,
  ],
])('%s has no link in its note', (_name, state) => {
  const { item, update } = setUp(pull({ ...fromRepo, ...state } as AutoUpdate));

  expect(
    noteIn(update.option(item) as HTMLElement).querySelector('a'),
  ).toBeNull();
});

test('a note that is saving has no link', () => {
  server();
  const { item, update } = setUp();
  draw(update.option(item)).click();

  const note = noteIn(update.option(item) as HTMLElement);
  expect(note.textContent).toBe('Saving…');
  expect(note.querySelector('a')).toBeNull();
});

// Criteria 4 and 5, measured on the real stylesheet: no lower layer resolves
// the cascade, the tokens or the layout. WCAG 1.4.11 asks 3:1 of the control's
// edge against what is behind it, here the dialog's surface.
const rgb = (value: string) =>
  (value.match(/[\d.]+/g) as string[]).slice(0, 3).map(Number);
const lum = (c: number[]) => {
  const [r, g, b] = c.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test.each(['light', 'dark'])(
  "the off switch's track edge holds 3:1 against the dialog surface, %s",
  (scheme) => {
    document.documentElement.setAttribute('data-theme', scheme);
    const { item, update } = setUp();
    const surface = document.body.appendChild(document.createElement('div'));
    surface.style.background = 'var(--surface)';
    const option = update.option(item) as HTMLElement;
    surface.append(option);

    const track = option.querySelector('.row-action-switch') as HTMLElement;
    const edge = rgb(getComputedStyle(track).borderTopColor);
    const behind = rgb(getComputedStyle(surface).backgroundColor);
    expect(boxOf(option).checked).toBe(false);
    expect(contrast(edge, behind)).toBeGreaterThanOrEqual(3);
  },
);

test.each([358, 720])(
  'is at least 44px tall and fits a %ipx dialog, axe clean',
  async (width) => {
    const { item, update } = setUp();
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = `width:${width}px;box-sizing:border-box;padding:10px 18px 0`;
    const option = update.option(item) as HTMLElement;
    host.append(option);

    const box = boxOf(option).getBoundingClientRect();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(option.scrollWidth).toBeLessThanOrEqual(option.clientWidth);
    for (const part of option.children) {
      expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(
        host.getBoundingClientRect().right,
      );
    }
    const { violations } = await axe.run(host, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  },
);

test.each(['light', 'dark'])(
  'the switch that cannot apply is axe clean, %s',
  async (scheme) => {
    document.documentElement.setAttribute('data-theme', scheme);
    const { item, update } = setUp(
      pull({
        enabled: false,
        source: 'repo',
        unavailable: { code: 'draft', reason: 'A draft is never updated.' },
      } as never),
    );
    const host = document.body.appendChild(document.createElement('div'));
    host.style.background = 'var(--surface)';
    host.append(update.option(item) as HTMLElement);

    const { violations } = await axe.run(host, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  },
);

// A pull request holding the given automatic update, as a read would carry it.
const read = (autoUpdate: Partial<AutoUpdate>) =>
  [pull({ ...fromRepo, ...autoUpdate } as AutoUpdate)] as PullRequestItem[];

// Accepts one choice, then returns the reads' filter.
async function accept(start: AutoUpdate, press: (option: HTMLElement) => void) {
  const forge = server();
  const { page, item, update } = setUp(pull(start));
  const option = update.option(item) as HTMLElement;
  draw(option);
  press(option);
  forge.answer(204);
  await vi.waitFor(() => expect(page.redraw).toHaveBeenCalledOnce());
  return update.withChoices;
}

test('a read that says the same drops the choice', async () => {
  const withChoices = await accept(fromRepo, (o) => boxOf(o).click());
  const same: Partial<AutoUpdate> = { enabled: true, source: 'pullRequest' };

  expect(withChoices(read(same), 5)[0].autoUpdate).toMatchObject(same);
  expect(withChoices(read({}), 5)[0].autoUpdate).toMatchObject(fromRepo);
});

test('a reset is held until a read follows the repo', async () => {
  const own: AutoUpdate = { ...fromRepo, enabled: true, source: 'pullRequest' };
  const withChoices = await accept(own, (o) =>
    (o.querySelector('.auto-update-reset') as HTMLElement).click(),
  );

  expect(withChoices(read(own), 5)[0].autoUpdate).toMatchObject({
    source: 'repo',
  });
  withChoices(read({ enabled: true }), 5);
  expect(withChoices(read(own), 5)[0].autoUpdate).toEqual(own);
});

test('an unavailable read is left as it is, and the choice kept', async () => {
  const withChoices = await accept(fromRepo, (o) => boxOf(o).click());
  const unavailable = { code: 'draft', reason: 'A draft is never updated.' };

  expect(
    withChoices(read({ unavailable } as never), 5)[0].autoUpdate,
  ).toMatchObject({ enabled: false, source: 'repo' });
  expect(withChoices(read({}), undefined)[0].autoUpdate).toMatchObject({
    enabled: true,
    source: 'pullRequest',
  });
});

// The row draws the same switch beside Auto-merge (#5886), as an offer the
// row's own component draws, so a press is the dialog's write.
test('the row offer is the switch state, and a press writes it', async () => {
  const forge = server();
  const { page, item, update } = setUp();
  const offer = update.rowOffer(item);

  expect(offer).toMatchObject({ on: false });
  expect(offer?.unavailable).toBeUndefined();
  offer?.press(true);
  expect(forge.sent).toEqual([true]);
  expect(update.rowOffer(item)?.on).toBe(true);

  forge.answer(204);
  await vi.waitFor(() => expect(page.redraw).toHaveBeenCalledOnce());
  expect(update.rowOffer(item)?.on).toBe(true);
});

test('the row offer follows a choice of the pull request, and the repo otherwise', () => {
  const { item, update } = setUp(
    pull({ enabled: true, source: 'pullRequest', unavailable: null }),
  );

  expect(update.rowOffer(item)?.on).toBe(true);
  expect(update.rowOffer(pull())?.on).toBe(false);
});

test('the row has no offer where the dialog has no switch', () => {
  const { page } = setUp();
  const update = createAutoUpdate({ ...page, isSettled: () => true });
  const bare = { ...pull(), autoUpdate: undefined } as PullRequestItem;

  expect(update.rowOffer(pull())).toBeNull();
  expect(createAutoUpdate(page).rowOffer(bare)).toBeNull();
});

test('an unavailable row offer is inert and says why', () => {
  const { item, update } = setUp(
    pull({
      enabled: false,
      source: 'repo',
      unavailable: { code: 'no_permission', reason: 'Not allowed here.' },
    }),
  );

  expect(update.rowOffer(item)).toMatchObject({
    on: false,
    unavailable: 'Not allowed here.',
  });
});

// The page keeps every pull request up to date (#8611): the switches are
// locked on, and the line above the rows says why, so there is no hover title.
const kept: AutoUpdate = { enabled: true, source: 'page', unavailable: null };

test('a row kept by the page is on, locked and described by the line above the rows', () => {
  const { item, update } = setUp(pull(kept));
  const offer = update.rowOffer(item);

  expect(offer).toMatchObject({
    on: true,
    unavailable: 'Auto-update all set it. Turn that off to change this.',
    describedBy: 'page-auto-update-line',
  });
  expect(offer?.title).toBeUndefined();
});

test('the dialog switch kept by the page is locked on, with its own note', () => {
  const forge = server();
  const { item, update } = setUp({
    ...pull(kept),
    kind: 'dependency',
  } as PullRequestItem);
  const option = update.option(item) as HTMLElement;
  const box = draw(option);

  expect(box.checked).toBe(true);
  expect(box.getAttribute('aria-disabled')).toBe('true');
  const note = option.querySelector('.auto-update-note') as HTMLElement;
  expect(note.textContent).toBe(
    'Auto-rebase all set it. Turn that off to change this.',
  );
  expect(box.getAttribute('aria-describedby')).toBe(note.id);
  expect(option.querySelector('.auto-update-reset')).toBeNull();
  box.click();
  expect(forge.sent).toEqual([]);
});
