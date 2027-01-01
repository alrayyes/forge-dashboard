import { expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { checkFeed } from '../check-feed';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';

// A dialog that opens on a pull request the page isn't watching reads the kept
// copy first. If the dialog is torn down meanwhile (a route change, a story
// ending), the answer that comes after must not watch the row or draw into the
// gone element.

test('a kept read that lands after the dialog is gone watches and draws nothing', async () => {
  let answer: (response: Response) => void = () => {};
  // Only the read of the checks is held; the list of workflows is answered.
  const checks = vi.fn(
    () => new Promise<Response>((resolve) => (answer = resolve)),
  );
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    String(input).includes('/api/v1/workflows')
      ? Promise.resolve(Response.json({ workflows: [], canRun: false }))
      : checks(),
  );
  const watch = vi.spyOn(checkFeed, 'watch');
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => errors.push(event.error);
  window.addEventListener('error', onError);

  const screen = await render(PipelineDialog);
  const target: PipelineTarget = {
    subtitle: 'o/r#9',
    subject: {
      kind: 'pull_request',
      forge: 'alpha',
      fullName: 'o/r',
      number: 9,
    },
    repo: { forge: 'alpha', fullName: 'o/r' },
    emptyText: 'none',
    errorText: 'failed',
  };
  screen.component.open(target);
  await expect.poll(() => checks.mock.calls.length).toBe(1);

  cleanup();
  answer(
    new Response(
      JSON.stringify({
        checks: [
          { name: 'lint', status: 'completed', conclusion: 'success', url: '' },
        ],
        readAt: new Date().toISOString(),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(watch).not.toHaveBeenCalled();
  expect(errors).toEqual([]);

  window.removeEventListener('error', onError);
  watch.mockRestore();
  vi.unstubAllGlobals();
});
