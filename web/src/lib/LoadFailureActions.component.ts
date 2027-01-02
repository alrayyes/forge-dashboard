import { createRawSnippet } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { setAppVersion } from './data/app-version';
import LoadFailureActions from './LoadFailureActions.svelte';

afterEach(() => {
  setAppVersion(undefined);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const FAILURE = {
  error: "Couldn't load the pipeline jobs for o/r: forge: GET /x: Not Found",
  forge: 'Example Forge',
  repository: 'o/r',
  branch: 'main',
};

let retried = 0;
const retry = createRawSnippet(() => ({
  render: () => '<button type="button">Retry</button>',
  setup: (node) => {
    node.addEventListener('click', () => retried++);
  },
}));

function clipboard(writeText: (text: string) => Promise<void>) {
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
}

// Retry, where there is one, is the action that finishes the job; Copy never is
// (#6851). The default look is the row button's, so it must be the outlined one.
test.each(['light', 'dark'])(
  'Copy is not a solid accent button, %s',
  async (scheme) => {
    document.documentElement.setAttribute('data-theme', scheme);
    try {
      const screen = await render(LoadFailureActions, {
        retry,
        failure: FAILURE,
      });
      const copy = screen
        .getByRole('button', { name: 'Copy error details' })
        .element();
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.backgroundColor = 'var(--accent)';
      const accent = getComputedStyle(probe).backgroundColor;
      probe.remove();
      expect(getComputedStyle(copy).backgroundColor).not.toBe(accent);
    } finally {
      document.documentElement.removeAttribute('data-theme');
    }
  },
);

test('a new failure on the same panel gets its own time', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T10:00:00.000Z'));
  const written: string[] = [];
  clipboard(async (text) => {
    written.push(text);
  });
  const screen = await render(LoadFailureActions, {
    retry,
    failure: FAILURE,
  });

  vi.setSystemTime(new Date('2026-12-15T10:20:00.000Z'));
  await screen.rerender({ failure: { ...FAILURE, error: 'Another failure' } });
  vi.setSystemTime(new Date('2026-12-15T10:25:00.000Z'));
  await screen.getByRole('button', { name: 'Copy error details' }).click();

  expect(written[0].split('\n').at(-1)).toBe('Time: 2026-12-15T10:20:00.000Z');
});

test('Copy puts the exact text on the clipboard and says so', async () => {
  setAppVersion('16.17.0');
  // Only the clock is faked, so the time is the moment the failure was shown
  // and not the later moment Copy is pressed (#7470).
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T10:00:00.000Z'));
  const written: string[] = [];
  clipboard(async (text) => {
    written.push(text);
  });
  const screen = await render(LoadFailureActions, {
    retry,
    failure: FAILURE,
  });

  vi.setSystemTime(new Date('2026-12-15T10:05:00.000Z'));
  await screen.getByRole('button', { name: 'Copy error details' }).click();

  expect(written).toEqual([
    [
      FAILURE.error,
      'Forge: Example Forge',
      'Repository: o/r',
      'Branch: main',
      'App version: 16.17.0',
      'Time: 2026-12-15T10:00:00.000Z',
    ].join('\n'),
  ]);
  await expect
    .element(screen.getByRole('button', { name: 'Copied error details' }))
    .toHaveTextContent('Copied');
  await expect
    .element(screen.getByRole('status'))
    .toHaveTextContent('Copied the error details to the clipboard.');
});

test('a refused clipboard shows the text, selected', async () => {
  clipboard(async () => {
    throw new Error('denied');
  });
  const screen = await render(LoadFailureActions, {
    retry,
    failure: FAILURE,
  });

  await screen.getByRole('button', { name: 'Copy error details' }).click();

  const box = screen.getByRole('textbox', { name: 'Error details' });
  await expect
    .element(box)
    .toHaveValue(expect.stringContaining('Forge: Example Forge'));
  const el = box.element() as HTMLTextAreaElement;
  expect(document.activeElement).toBe(el);
  expect(el.selectionEnd - el.selectionStart).toBe(el.value.length);
});

test('Retry still calls its handler', async () => {
  retried = 0;
  const screen = await render(LoadFailureActions, {
    retry,
    failure: FAILURE,
  });
  await screen.getByRole('button', { name: 'Retry' }).click();
  expect(retried).toBe(1);
});

test('a Retry that unmounts the panel gets focus back when it returns', async () => {
  const first = await render(LoadFailureActions, { retry, failure: FAILURE });
  await first.getByRole('button', { name: 'Retry' }).click();
  first.unmount();

  const second = await render(LoadFailureActions, { retry, failure: FAILURE });

  await expect
    .element(second.getByRole('button', { name: 'Retry' }))
    .toHaveFocus();
});

test('a panel shown without a Retry press does not take focus', async () => {
  const screen = await render(LoadFailureActions, { retry, failure: FAILURE });
  await expect
    .element(screen.getByRole('button', { name: 'Retry' }))
    .not.toHaveFocus();
});
