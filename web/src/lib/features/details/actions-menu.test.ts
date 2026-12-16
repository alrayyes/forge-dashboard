import { describe, expect, test } from 'bun:test';
import { menuFromCells } from './actions-menu.js';

function cell(id: string, text: string, pending = false) {
  const log: string[] = [];
  const node = {
    id,
    textContent: `  ${text}\n`,
    getAttribute: (name: string) =>
      name === 'aria-disabled' && pending ? 'true' : null,
    querySelector: () => null,
    click: () => log.push('click'),
  } as unknown as HTMLElement;
  return { node, log };
}

describe('menuFromCells', () => {
  test('keeps the groups and reads each label and pending state', () => {
    const a = cell('a', 'Request Renovate rebase');
    const b = cell('b', 'Hide this pull request');
    const c = cell('c', 'Cancelling…', true);
    const menu = menuFromCells([[a.node], [b.node, c.node]]);
    expect(menu.map((g) => g.map((i) => [i.id, i.label, i.pending]))).toEqual([
      [['a', 'Request Renovate rebase', false]],
      [
        ['b', 'Hide this pull request', false],
        ['c', 'Cancelling…', true],
      ],
    ]);
  });

  test('running an item presses the cell it came from', () => {
    const a = cell('a', 'Hide for 7 days');
    menuFromCells([[a.node]])[0]![0]!.run();
    expect(a.log).toEqual(['click']);
  });

  test('no cells is no menu', () => {
    expect(menuFromCells([])).toEqual([]);
  });

  test('reads a locked action from the button inside its wrapper, with the reason', () => {
    const log: string[] = [];
    const button = {
      id: '',
      textContent: 'Renovate: Rebase',
      getAttribute: (n: string) => (n === 'aria-disabled' ? 'true' : null),
      click: () => log.push('click'),
    };
    const wrapper = {
      id: 'x',
      querySelector: (sel: string) =>
        sel === 'button' ? button : { textContent: ' Rate limited. ' },
    } as unknown as HTMLElement;

    const [[item]] = menuFromCells([[wrapper]]);

    expect(item?.label).toBe('Renovate: Rebase');
    expect(item?.pending).toBe(true);
    expect(item?.reason).toBe('Rate limited.');
    item?.run();
    expect(log).toEqual(['click']);
  });

  test('pending follows the cell as it changes, not as it was when built', () => {
    let held = 'false';
    const button = {
      id: '',
      textContent: 'Renovate: Rebase',
      getAttribute: (n: string) => (n === 'aria-disabled' ? held : null),
      querySelector: () => null,
      click: () => {},
    };
    const item = menuFromCells([[button as unknown as HTMLElement]])[0]![0]!;
    expect(item.pending).toBe(false);
    held = 'true';
    expect(item.pending).toBe(true);
  });
});
