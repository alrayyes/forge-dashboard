import { afterEach, expect, test, vi } from 'vitest';
import { branchSubject, createBranchRerun } from './branch-rerun';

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
    'The rerun is queued. This list reads the new attempt shortly and follows it.',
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

test('an accepted rerun reads the branch checks at 4 s and again at 15 s, no more', async () => {
  vi.useFakeTimers();
  try {
    stubFetch();
    const reread = vi.fn();
    const rerun = createBranchRerun({ onQueued: reread });
    const control = document.body.appendChild(rerun.control(TARGET, () => 'a'));

    parts(control).button.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(reread).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5000);
    expect(reread).toHaveBeenCalledTimes(1);
    expect(reread).toHaveBeenCalledWith(TARGET);

    await vi.advanceTimersByTimeAsync(9000);
    expect(reread).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(reread).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(reread).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

test('a refused rerun reads nothing again', async () => {
  vi.useFakeTimers();
  try {
    vi.spyOn(window, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: 'no' }), { status: 409 }),
    );
    const reread = vi.fn();
    const rerun = createBranchRerun({ onQueued: reread });
    const control = document.body.appendChild(rerun.control(TARGET, () => 'a'));

    parts(control).button.click();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(reread).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// A branch row says a rerun is queued (#8423), as a pull request row does: the
// same hold, read for the row, so it needs no open dialog.
test('a queued rerun is held for the row until the row changes', async () => {
  stubFetch();
  let row = 'failed|1';
  const changed = vi.fn();
  const rerun = createBranchRerun({
    rowSignature: () => row,
    onChange: changed,
  });
  const control = document.body.appendChild(rerun.control(TARGET, () => 'a'));
  expect(rerun.queued(TARGET)).toBe(false);

  parts(control).button.click();
  await expect.poll(() => rerun.queued(TARGET)).toBe(true);
  expect(changed).toHaveBeenCalled();

  // The dialog closing does not end it.
  control.remove();
  expect(rerun.queued(TARGET)).toBe(true);
  expect(rerun.queued({ forge: 'github', fullName: 'acme/other' })).toBe(false);

  row = 'running|1';
  expect(rerun.queued(TARGET)).toBe(false);
});

test('the row hold ends after ten minutes and tells the page', async () => {
  vi.useFakeTimers();
  try {
    stubFetch();
    const changed = vi.fn();
    const rerun = createBranchRerun({
      rowSignature: () => 'failed|1',
      onChange: changed,
    });
    const control = document.body.appendChild(rerun.control(TARGET, () => 'a'));
    parts(control).button.click();
    await vi.advanceTimersByTimeAsync(0);
    control.remove();
    expect(rerun.queued(TARGET)).toBe(true);
    changed.mockClear();

    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 2);

    expect(rerun.queued(TARGET)).toBe(false);
    expect(changed).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test('the branch subject names the branch and its repository', () => {
  expect(branchSubject(TARGET)).toEqual({
    kind: 'main_branch',
    forge: 'github',
    fullName: 'acme/app',
  });
});

// One solid accent control per surface (#6851): Rerun failed is the dialog's
// action, so the Copy error beside its failure line is outlined, not filled.
test('the Copy error button beside a failed rerun is outlined, not solid', async () => {
  vi.spyOn(window, 'fetch').mockImplementation(
    async () => new Response('nope', { status: 500 }),
  );
  const rerun = createBranchRerun();
  const control = document.body.appendChild(rerun.control(TARGET, () => 'a'));

  parts(control).button.click();

  const copy = await vi.waitFor(() => {
    const found = control.querySelector<HTMLElement>('.pipeline-rerun-copy');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
  expect(copy.classList.contains('row-action-outlined')).toBe(true);
  const probe = document.body.appendChild(document.createElement('span'));
  probe.style.color = 'var(--accent)';
  expect(getComputedStyle(copy).backgroundColor).not.toBe(
    getComputedStyle(probe).color,
  );
});
