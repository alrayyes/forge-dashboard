import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import MilestoneChip from './MilestoneChip.svelte';

// The milestone chip fills from the left to the share of its issues that are
// closed, the way the CI pill fills (#7360).

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.theme;
});

const base = {
  title: 'v2.0',
  id: 'chip',
  targets: [{ forge: 'forge', repo: 'o/a', number: 1 }],
  onOpenIssue: () => {},
  onOpenLinked: () => {},
};

async function pill(extra: Record<string, unknown> = {}) {
  const screen = await render(MilestoneChip, { ...base, ...extra });
  return screen.container.querySelector('.milestone-pill') as HTMLElement;
}
const chipOf = (p: HTMLElement) =>
  p.querySelector('button.milestone-chip') as HTMLElement;
const countOf = (p: HTMLElement) =>
  p.querySelector('.milestone-count')?.textContent?.trim() ?? null;
const css = (el: Element, prop: string) =>
  getComputedStyle(el).getPropertyValue(prop);

test('the fill is the share of closed issues', async () => {
  const chip = chipOf(await pill({ openCount: 5, closedCount: 3 }));
  expect(chip.style.getPropertyValue('--fill')).toBe('37.5%');
  expect(chip.classList.contains('filled')).toBe(true);
});

test('all closed fills the whole pill', async () => {
  const p = await pill({ openCount: 0, closedCount: 3 });
  expect(chipOf(p).style.getPropertyValue('--fill')).toBe('100%');
  expect(countOf(p)).toBeNull();
});

test('an odd ratio fills to its exact share', async () => {
  const chip = chipOf(await pill({ openCount: 2, closedCount: 1 }));
  const share = Number.parseFloat(chip.style.getPropertyValue('--fill'));
  expect(share).toBeCloseTo(100 / 3, 5);
});

test('the copy over the fill and the bar are hidden from assistive tech', async () => {
  const chip = chipOf(await pill({ openCount: 5, closedCount: 3 }));
  const over = chip.querySelector('.milestone-over');
  expect(over?.getAttribute('aria-hidden')).toBe('true');
  expect(
    chip.querySelector('.milestone-clip')?.getAttribute('aria-hidden'),
  ).toBe('true');
});

test('the button holds the name once, with no whitespace between nodes', async () => {
  const p = await pill({ openCount: 5, closedCount: 3 });
  expect(chipOf(p).textContent).toBe('v2.0');
  expect(p.textContent).toBe('v2.03/8');
  const plain = await pill({ id: 'p' });
  expect(chipOf(plain).textContent).toBe('v2.0');
});

// #8613: the chip gets a ring on hover, so neither copy of the name underlines.
test('hovering underlines neither copy of the name', async () => {
  const chip = chipOf(await pill({ openCount: 5, closedCount: 3 }));
  const over = chip.querySelector('.milestone-over') as HTMLElement;
  await userEvent.hover(chip);
  expect(css(over, 'text-decoration-line')).toBe('none');
  expect(css(chip, 'text-decoration-line')).toBe('none');
});

test('a milestone with no issues has no fill and no count', async () => {
  const p = await pill({ openCount: 0, closedCount: 0 });
  expect(chipOf(p).classList.contains('filled')).toBe(false);
  expect(chipOf(p).querySelector('.milestone-fill')).toBeNull();
  expect(countOf(p)).toBeNull();
  expect(chipOf(p).getAttribute('aria-label')).toBe('Milestone: v2.0');
});

test('a chip with no counts, like a pull request row, draws neither', async () => {
  const p = await pill();
  expect(chipOf(p).classList.contains('filled')).toBe(false);
  expect(countOf(p)).toBeNull();
  expect(chipOf(p).getAttribute('aria-label')).toBe('Milestone: v2.0');
});

test('the accessible name carries the progress', async () => {
  const p = await pill({ openCount: 5, closedCount: 3 });
  expect(chipOf(p).getAttribute('aria-label')).toBe(
    'Milestone: v2.0, 3 of 8 issues closed',
  );
  const zero = await pill({ id: 'z', openCount: 4, closedCount: 0 });
  expect(chipOf(zero).getAttribute('aria-label')).toBe(
    'Milestone: v2.0, 0 of 4 issues closed',
  );
  const one = await pill({ id: 'o', openCount: 0, closedCount: 1 });
  expect(chipOf(one).getAttribute('aria-label')).toBe(
    'Milestone: v2.0, 1 of 1 issue closed',
  );
});

test('the count sits beside the pill, outside it, and is not read twice', async () => {
  const p = await pill({ openCount: 2, closedCount: 13 });
  const count = p.querySelector('.milestone-count') as HTMLElement;
  expect(count.textContent?.trim()).toBe('13/15');
  expect(count.getAttribute('aria-hidden')).toBe('true');
  expect(chipOf(p).contains(count)).toBe(false);
  expect(count.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    chipOf(p).getBoundingClientRect().right,
  );
});

test('zero closed shows 0/N, and all closed shows no count', async () => {
  expect(countOf(await pill({ id: 'a', openCount: 8, closedCount: 0 }))).toBe(
    '0/8',
  );
  expect(countOf(await pill({ id: 'b', openCount: 0, closedCount: 8 }))).toBe(
    null,
  );
});

test('the outline is dashed always; green once an issue is closed', async () => {
  const none = chipOf(await pill({ id: 'a', openCount: 0, closedCount: 0 }));
  const zero = chipOf(await pill({ id: 'b', openCount: 8, closedCount: 0 }));
  const part = chipOf(await pill({ id: 'c', openCount: 5, closedCount: 3 }));
  const all = chipOf(await pill({ id: 'd', openCount: 0, closedCount: 3 }));
  const ink3 = css(document.documentElement, '--ink-3');
  const good = css(document.documentElement, '--good');
  for (const el of [none, zero, part, all]) {
    expect(css(el, 'border-top-style')).toBe('dashed');
  }
  const colour = (v: string) => {
    const probe = document.createElement('i');
    probe.style.color = v;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  };
  expect(css(none, 'border-top-color')).toBe(colour(ink3));
  expect(css(zero, 'border-top-color')).toBe(colour(ink3));
  expect(css(part, 'border-top-color')).toBe(colour(good));
  expect(css(all, 'border-top-color')).toBe(colour(good));
  expect(css(part, 'background-color')).toBe(
    colour(css(document.documentElement, '--surface-sunken')),
  );
});

test.each(['light', 'dark'])(
  'the name is 10.5px in the chip ink, and in the fill ink over the fill (%s)',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    const chip = chipOf(await pill({ openCount: 5, closedCount: 3 }));
    const [name, over] = chip.querySelectorAll('.milestone-chip-name');
    const colour = (v: string) => {
      const probe = document.createElement('i');
      probe.style.color = v;
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    };
    for (const el of [name, over]) {
      expect(css(el, 'font-size')).toBe('10.5px');
    }
    expect(css(name, 'color')).toBe(colour('var(--ink-2)'));
    expect(css(over, 'color')).toBe(colour('var(--ci-ink-on-fill)'));
  },
);

test('the fill changes neither size nor ellipsis', async () => {
  const long = 'a-very-long-milestone-name-that-has-to-be-cut-by-the-chip-cap';
  const plain = chipOf(await pill({ title: long, id: 'a' }));
  const filled = chipOf(
    await pill({ title: long, id: 'b', openCount: 5, closedCount: 3 }),
  );
  const a = plain.getBoundingClientRect();
  const b = filled.getBoundingClientRect();
  expect(b.width).toBe(a.width);
  expect(b.height).toBe(a.height);
  const [name, over] = filled.querySelectorAll('.milestone-chip-name');
  expect(over.getBoundingClientRect().width).toBe(
    name.getBoundingClientRect().width,
  );
  expect(css(name, 'text-overflow')).toBe('ellipsis');
});

test.each(['light', 'dark'])(
  'the pill has no axe violations in the %s theme',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    for (const closedCount of [0, 3, 8]) {
      const p = await pill({
        id: `c${closedCount}`,
        openCount: 8 - closedCount,
        closedCount,
      });
      const result = await axe.run(p);
      expect(result.violations).toEqual([]);
    }
  },
);
