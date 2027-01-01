import { flushSync, mount, tick, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import ListPager from '#lib/ui/ListPager.svelte';

// The page buttons under a board's list. They stay as the page changes, so a
// keyboard user's button is still there; focus moves only when it can't hold it.

const mounted: ReturnType<typeof mount>[] = [];

function draw(page: number, pages: number) {
  const at = new SvelteMap([
    ['page', page],
    ['pages', pages],
  ]);
  const asked: number[] = [];
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(ListPager, {
      target: el,
      props: {
        get page() {
          return at.get('page') ?? 1;
        },
        get pages() {
          return at.get('pages') ?? 1;
        },
        onpage: (to: number) => asked.push(to),
      },
    }),
  );
  flushSync();
  /** Moves the list to another page, as a render does. */
  const show = async (to: number, of = at.get('pages') ?? 1) => {
    at.set('page', to);
    at.set('pages', of);
    await tick();
  };
  const button = (text: string) =>
    [...el.querySelectorAll('button')].find(
      (b) => b.textContent === text,
    ) as HTMLButtonElement;
  return { el, asked, show, button };
}

const said = () => document.activeElement?.textContent;

/** A pager whose presses move it, as a board's does. */
function wired(page: number, pages: number) {
  const at = new SvelteMap([['page', page]]);
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(ListPager, {
      target: el,
      props: {
        get page() {
          return at.get('page') ?? 1;
        },
        pages,
        onpage: (to: number) => {
          at.set('page', to);
        },
      },
    }),
  );
  flushSync();
  const button = (text: string) =>
    [...el.querySelectorAll('button')].find(
      (b) => b.textContent === text,
    ) as HTMLButtonElement;
  const shown = () => el.querySelector('[aria-current="page"]')?.textContent;
  const press = async (text?: string) => {
    if (text) button(text).focus();
    await userEvent.keyboard('{Enter}');
    await tick();
  };
  return { shown, press };
}

// The keyboard journeys of #3290: the button pressed keeps focus, and at either
// end focus lands on the nearest button that remains, never on the body.
const focused = () => [document.activeElement?.tagName, said()];

test('Enter on Next keeps focus on Next, and Previous steps back', async () => {
  const { shown, press } = wired(1, 3);

  await press('Next');
  expect(shown()).toBe('2');
  expect(focused()).toEqual(['BUTTON', 'Next']);

  await press('Previous');
  expect(shown()).toBe('1');
  expect(focused()).toEqual(['BUTTON', 'Next']);
});

test('Previous keeps focus while earlier pages remain', async () => {
  const { shown, press } = wired(3, 3);

  await press('Previous');

  expect(shown()).toBe('2');
  expect(focused()).toEqual(['BUTTON', 'Previous']);
});

test('Enter on Next up to the last page lands on Previous', async () => {
  const { shown, press } = wired(1, 3);

  await press('Next');
  await press();

  expect(shown()).toBe('3');
  expect(focused()).toEqual(['BUTTON', 'Previous']);
});

test('a page number keeps focus on that page number', async () => {
  const { shown, press } = wired(1, 3);

  await press('2');

  expect(shown()).toBe('2');
  expect(focused()).toEqual(['BUTTON', '2']);
});

const drawnNumbers = (el: Element) =>
  [...el.querySelectorAll('.pagination-page, .pagination-ellipsis')].map(
    (node) => node.textContent,
  );

test('a long list shows the pages near the current one, with ellipses', async () => {
  const { el, show } = draw(10, 20);
  expect(drawnNumbers(el)).toEqual(['1', '…', '9', '10', '11', '…', '20']);

  await show(1);

  expect(drawnNumbers(el)).toEqual(['1', '2', '…', '20']);
});

test('focus on a number that left the window moves to the page shown', async () => {
  const { show, button } = draw(10, 20);
  button('9').focus();

  await show(15);

  expect(focused()).toEqual(['BUTTON', '15']);
});

// The window slides under the keyboard: the pressed number stays, moved along.
for (const [from, to] of [
  [5, 6],
  [6, 5],
  [4, 5],
  [1, 20],
  [20, 1],
] as const)
  test(`Enter on page ${to} from page ${from} keeps focus on it`, async () => {
    const { shown, press } = wired(from, 20);

    await press(String(to));

    expect(shown()).toBe(String(to));
    expect(focused()).toEqual(['BUTTON', String(to)]);
  });

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('draws nothing while there is one page', () => {
  const { el } = draw(1, 1);

  expect(el.children).toHaveLength(0);
  expect(el.textContent).toBe('');
});

test('draws Previous, the page status, each page and Next, text touching', () => {
  const { el } = draw(2, 3);

  expect(
    [...el.children].map((c) => [c.tagName, c.className.split(' ')[0]]),
  ).toEqual([
    ['BUTTON', 'pagination-nav'],
    ['SPAN', 'pagination-status'],
    ['BUTTON', 'pagination-page'],
    ['BUTTON', 'pagination-page'],
    ['BUTTON', 'pagination-page'],
    ['BUTTON', 'pagination-nav'],
  ]);
  expect(el.textContent).toBe('PreviousPage 2 of 3123Next');
  expect([...el.querySelectorAll('button')].map((b) => b.type)).toEqual(
    Array(5).fill('button'),
  );
});

test('marks the page that is shown, and only that one', async () => {
  const { el, show, button } = draw(1, 3);
  const marked = () =>
    [...el.querySelectorAll('[aria-current="page"]')].map((b) => [
      b.textContent,
      b.classList.contains('active'),
    ]);

  expect(marked()).toEqual([['1', true]]);
  await show(3);

  expect(marked()).toEqual([['3', true]]);
  expect(button('1').classList.contains('active')).toBe(false);
});

test('Previous and Next are disabled at the ends', async () => {
  const { show, button } = draw(1, 3);
  const disabled = () =>
    ['Previous', 'Next'].map((name) => button(name).disabled);

  expect(disabled()).toEqual([true, false]);
  await show(2);
  expect(disabled()).toEqual([false, false]);
  await show(3);
  expect(disabled()).toEqual([false, true]);
});

test('asks for the page a button leads to', () => {
  const { asked, button } = draw(2, 4);

  button('Previous').click();
  button('Next').click();
  button('4').click();

  expect(asked).toEqual([1, 3, 4]);
});

test('keeps its buttons as the page changes, so focus stays on one', async () => {
  const { show, button } = draw(1, 3);
  const next = button('Next');
  next.focus();

  await show(2);

  expect(button('Next')).toBe(next);
  expect(document.activeElement).toBe(next);
});

for (const [held, from, to, lands] of [
  ['Next', 2, 3, 'Previous'],
  ['Previous', 2, 1, 'Next'],
] as const)
  test(`focus leaves a disabled ${held} for ${lands}`, async () => {
    const { show, button } = draw(from, 3);
    button(held).focus();

    await show(to);

    expect(said()).toBe(lands);
  });

test('focus on a page number that went away moves to the page shown', async () => {
  const { show, button } = draw(1, 4);
  button('4').focus();

  await show(2, 2);

  expect(said()).toBe('2');
});

test('focus elsewhere is left where it is', async () => {
  const { show } = draw(2, 3);
  const other = document.body.appendChild(document.createElement('button'));
  other.focus();

  await show(3);

  expect(document.activeElement).toBe(other);
});

// A render can move a person to another page and then focus a row.
test('focus moved off the pager before it redraws is not taken back', async () => {
  const { show, button } = draw(2, 3);
  const other = document.body.appendChild(document.createElement('button'));
  button('Next').focus();

  const redrawn = show(3);
  other.focus();
  await redrawn;

  expect(document.activeElement).toBe(other);
});

// The guard for this comes after the buttons have changed: focus can be taken
// while the redraw is under way.
test('focus taken while the pager redraws is not taken back', async () => {
  const { show, button } = draw(2, 3);
  const other = document.body.appendChild(document.createElement('button'));
  const next = button('Next');
  next.focus();
  const disabled = Object.getOwnPropertyDescriptor(
    HTMLButtonElement.prototype,
    'disabled',
  ) as PropertyDescriptor;
  Object.defineProperty(next, 'disabled', {
    get: () => disabled.get?.call(next),
    set: (value: boolean) => {
      disabled.set?.call(next, value);
      other.focus();
    },
  });

  await show(3);

  expect(next.disabled).toBe(true);
  expect(document.activeElement).toBe(other);
});

test('moving focus does not scroll the page to the buttons', async () => {
  const { el, show, button } = draw(2, 3);
  el.style.marginTop = '200vh';
  button('Next').focus({ preventScroll: true });
  window.scrollTo(0, 0);

  await show(3);

  expect(said()).toBe('Previous');
  expect(window.scrollY).toBe(0);
});

test('a focused button leaves with the pager when one page is left', async () => {
  const { el, show, button } = draw(2, 3);
  button('Next').focus();

  await show(1, 1);

  expect(el.querySelectorAll('button')).toHaveLength(0);
  expect(document.activeElement).toBe(document.body);

  // The buttons that left are forgotten: the new ones take focus as before.
  await show(2, 3);
  button('Next').focus();
  await show(3);

  expect(said()).toBe('Previous');
});
