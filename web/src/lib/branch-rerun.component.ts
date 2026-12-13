import { afterEach, expect, test, vi } from 'vitest';
import { createBranchRerun } from './branch-rerun';

// The rerun control's own bookkeeping: several controls for one repository, a
// control that left the page, and a lock no draw has seen yet. What it looks
// like inside the pipeline dialog is tests/branch-rerun-checks.spec.ts.

const TARGET = { forge: 'github', fullName: 'acme/app' };

function stubFetch() {
  return vi
    .spyOn(window, 'fetch')
    .mockImplementation(async () => new Response(null, { status: 204 }));
}

const parts = (control: HTMLElement) => ({
  button: control.querySelector('button') as HTMLButtonElement,
  status: control.querySelector('[role="status"]') as HTMLElement,
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

test('every control on screen for a repository shows the queued rerun', async () => {
  const fetched = stubFetch();
  const rerun = createBranchRerun();
  const first = document.body.appendChild(rerun.control(TARGET, () => 'a'));
  const second = document.body.appendChild(rerun.control(TARGET, () => 'a'));

  parts(first).button.click();

  await expect
    .poll(() => parts(second).button.textContent)
    .toBe('Rerun queued');
  expect(parts(second).status.textContent).toBe(
    'The new results show here after the next refresh.',
  );
  parts(second).button.click();
  expect(fetched).toHaveBeenCalledTimes(1);
});

test('a control that left the page is not drawn again', () => {
  const rerun = createBranchRerun();
  const signature = vi.fn(() => 'a');
  const gone = rerun.control(TARGET, signature);
  document.body.appendChild(gone);
  gone.remove();
  signature.mockClear();

  rerun.redraw(TARGET);

  expect(signature).not.toHaveBeenCalled();
});

test('a click after an unseen lock sends nothing and draws the lock', () => {
  const fetched = stubFetch();
  const rerun = createBranchRerun();
  let locked = false;
  const control = document.body.appendChild(
    rerun.control(
      TARGET,
      () => 'a',
      () =>
        locked ? { code: 'forge_unreachable', reason: 'Unreachable.' } : null,
    ),
  );
  const { button, status } = parts(control);
  locked = true;

  button.click();

  expect(fetched).not.toHaveBeenCalled();
  expect(button.isConnected).toBe(false);
  expect(status.textContent).toBe('Unreachable.');
});
