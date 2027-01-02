import { afterEach, expect, test, vi } from 'vitest';
import { highlightCode } from './highlight-dom';
import { renderMarkdown } from './markdown';

// Issue 6841. A fenced block is drawn plain at once and coloured in place once
// its grammar arrives, so no browser layout is needed to prove the text stays
// the author's and the box does not move.

let host: HTMLElement | undefined;
let action: { destroy(): void } | undefined;

afterEach(() => {
  action?.destroy();
  host?.remove();
});

async function mount(text: string): Promise<HTMLElement> {
  host = document.createElement('div');
  host.innerHTML = await renderMarkdown(text);
  document.body.append(host);
  action = highlightCode(host);
  return host;
}

// The grammar is a lazy chunk: on a loaded runner it has taken over two
// seconds, past waitFor's one-second default (#7213).
const coloured = (root: HTMLElement) =>
  vi.waitFor(
    () =>
      expect(
        root.querySelector('code[data-highlighted] [class^="tok-"]'),
      ).not.toBeNull(),
    { timeout: 10_000 },
  );

const SOURCE = 'package main\n\nfunc main() {\n\tfmt.Println("<b>&")\n}\n';

test('a known language gets coloured spans and the same text', async () => {
  const root = await mount('```go\n' + SOURCE + '```');
  await coloured(root);

  expect(root.querySelector('code')?.textContent).toBe(SOURCE);
  expect(root.querySelector('code b')).toBeNull();
});

test('the block keeps its size when the colour arrives', async () => {
  const root = await mount('```go\n' + SOURCE + '```');
  const pre = root.querySelector('pre') as HTMLElement;
  const before = pre.getBoundingClientRect();
  await coloured(root);
  const after = pre.getBoundingClientRect();

  expect(after.width).toBe(before.width);
  expect(after.height).toBe(before.height);
});

test('no language, or an unknown one, stays plain', async () => {
  const root = await mount('```\nplain\n```\n\n```nope\nx < y\n```');
  await new Promise((r) => setTimeout(r, 300));

  expect(root.querySelector('[class^="tok-"]')).toBeNull();
  expect(root.querySelector('[data-highlighted]')).toBeNull();
  expect(root.textContent).toContain('x < y');
});

test('a block added later is coloured too', async () => {
  const root = await mount('text');
  root.innerHTML = await renderMarkdown('```json\n{"a": 1}\n```');
  await coloured(root);

  expect(root.querySelector('code')?.textContent).toBe('{"a": 1}\n');
});

test('inline code is left alone', async () => {
  const root = await mount('use `go build` here');
  await new Promise((r) => setTimeout(r, 200));

  expect(root.querySelector('[data-highlighted]')).toBeNull();
});
