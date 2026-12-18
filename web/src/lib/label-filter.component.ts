import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { type LabelFilterControl, mountLabelFilter } from './label-filter.js';

// The Label filter as the pages mount it: a button that opens a group of
// checkboxes. The page's part is only to hand each pick back to render().

const hosts: { host: HTMLElement; control: LabelFilterControl }[] = [];

function draw(offered: string[], picked: string[] = []) {
  const host = document.body.appendChild(document.createElement('div'));
  host.id = 'shared-label-filter';
  let now = picked;
  const changes: string[][] = [];
  const control = mountLabelFilter(host, (next) => {
    changes.push(next);
    now = next;
    control.render(offered, now);
  });
  control.render(offered, now);
  hosts.push({ host, control });
  const button = host.querySelector<HTMLButtonElement>('button') as HTMLElement;
  const panel = host.querySelector<HTMLElement>('.label-filter-panel');
  const box = (name: string) =>
    [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (b) => b.closest('label')?.textContent?.trim() === name,
    ) as HTMLInputElement;
  return { host, button, panel, box, changes, control };
}

afterEach(() => {
  for (const { host, control } of hosts.splice(0)) {
    control.destroy();
    host.remove();
  }
});

test('says that it shows items with any of the ticked labels', async () => {
  const { button, panel } = draw(['bug', 'docs']);

  button.click();

  expect(panel?.hidden).toBe(false);
  expect(panel?.textContent).toContain(
    'Shows items with any of the ticked labels.',
  );
});

test('the button names itself and what is picked', () => {
  const { button, control } = draw(['bug', 'docs', 'security']);
  expect(button.getAttribute('aria-label')).toBe('Filter by label: All labels');
  expect(
    page.getByRole('button', { name: 'Filter by label: All labels' }).element(),
  ).toBe(button);

  control.render(['bug', 'docs', 'security'], ['bug', 'docs']);

  expect(button.getAttribute('aria-label')).toBe('Filter by label: 2 labels');
  expect(button.textContent).toBe('2 labels');
});

test('opens with Enter, ticks with Space, closes with Escape and returns focus', async () => {
  const { button, panel, box, changes } = draw(['bug', 'docs', 'security']);
  button.focus();
  expect(button.getAttribute('aria-expanded')).toBe('false');

  await userEvent.keyboard('{Enter}');
  expect(button.getAttribute('aria-expanded')).toBe('true');
  await expect
    .element(page.getByRole('group', { name: 'Label' }))
    .toBeVisible();

  await userEvent.keyboard('{Tab}');
  expect(document.activeElement).toBe(box('bug'));
  await userEvent.keyboard(' ');
  expect(changes).toEqual([['bug']]);
  // Focus stays on the box through the rebuild of the choices.
  expect(document.activeElement).toBe(box('bug'));
  expect(box('bug').checked).toBe(true);

  await userEvent.keyboard('{Tab}');
  expect(document.activeElement).toBe(box('docs'));
  await userEvent.keyboard(' ');
  expect(changes).toEqual([['bug'], ['bug', 'docs']]);

  await userEvent.keyboard('{Escape}');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(panel?.hidden).toBe(true);
  expect(document.activeElement).toBe(button);
  expect(button.textContent).toBe('2 labels');
});

test('stops at twenty labels: the other boxes are disabled', () => {
  const offered = Array.from({ length: 22 }, (_, i) => `l${i}`);
  const { button, panel, box } = draw(offered);
  button.click();

  for (let i = 0; i < 20; i++) box(`l${i}`).click();

  expect(button.textContent).toBe('20 labels');
  expect(box('l20').disabled).toBe(true);
  expect(box('l21').disabled).toBe(true);
  expect(box('l0').disabled).toBe(false);
  expect(panel?.textContent).toContain('Up to 20');
});
