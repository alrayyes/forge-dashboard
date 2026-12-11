import { type ComponentProps, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import Switch from './Switch.svelte';

// The one switch the dashboard draws for a setting that acts at once (#6817):
// a name that never changes, and a track and thumb that say on or off. The
// rows' auto-merge and the pull request pop-up's automatic update both use it.
// A browser test, because focus and the click path need a real DOM.

const parts: ReturnType<typeof mount>[] = [];

function draw(props: Partial<ComponentProps<typeof Switch>> = {}) {
  parts.push(
    mount(Switch, {
      target: document.body,
      props: {
        label: 'Auto-merge',
        checked: false,
        onpress: () => {},
        ...props,
      },
    }),
  );
  flushSync();
  return document.querySelector('button') as HTMLButtonElement;
}

afterEach(() => {
  for (const part of parts.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('is a switch named by its label, with a track a screen reader skips', () => {
  const button = draw({ checked: true });

  expect(button.getAttribute('role')).toBe('switch');
  expect(button.getAttribute('aria-checked')).toBe('true');
  expect(button.type).toBe('button');
  const track = button.querySelector('.row-action-switch');
  expect(track?.getAttribute('aria-hidden')).toBe('true');
  expect(track?.querySelector('.row-action-thumb')).not.toBeNull();
  expect(button.textContent).toBe('Auto-merge');
});

test('a press calls back with the button', () => {
  const onpress = vi.fn();
  const button = draw({ onpress });

  button.click();

  expect(onpress).toHaveBeenCalledExactlyOnceWith(button);
});

test('busy or unavailable is aria-disabled, still focusable, and ignores a press', () => {
  const onpress = vi.fn();
  for (const over of [{ busy: true }, { unavailable: true }]) {
    document.body.replaceChildren();
    const button = draw({ onpress, ...over });

    button.focus();
    button.click();

    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
  }
  expect(onpress).not.toHaveBeenCalled();
});

test('busy turns the thumb into a spinner', () => {
  const button = draw({ busy: true });

  expect(button.querySelector('.row-action-spinner')).not.toBeNull();
  expect(button.querySelector('.row-action-thumb')).toBeNull();
  expect(button.getAttribute('aria-busy')).toBe('true');
});

test('passes its own attributes to the button', () => {
  const button = draw({
    class: 'mine',
    'aria-describedby': 'why',
    'data-focus-slot': 'x',
    title: 'tip',
  });

  expect(button.classList.contains('mine')).toBe(true);
  expect(button.getAttribute('aria-describedby')).toBe('why');
  expect(button.dataset.focusSlot).toBe('x');
  expect(button.title).toBe('tip');
});
