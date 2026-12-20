import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';

// The mouse belongs to the browser page, so it stays put between tests and
// between files. An element drawn under it gets `pointerenter`, and a row then
// prefetches what no test stubbed (#8081). The shared setup moves it away.
// The two tests run in order: the first leaves the pointer for the second.

function box(): HTMLElement {
  document.body.replaceChildren();
  const el = document.body.appendChild(document.createElement('div'));
  el.style.cssText =
    'position:fixed;left:150px;top:300px;width:40px;height:40px';
  return el;
}

const painted = () =>
  new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );

test('the pointer can be left over a point', async () => {
  const el = box();
  await userEvent.hover(el);
  expect(el.matches(':hover')).toBe(true);
});

test('the next test starts with the pointer off the page', async () => {
  let entered = false;
  const el = box();
  el.addEventListener('pointerenter', () => {
    entered = true;
  });
  await painted();
  await painted();
  expect(el.matches(':hover')).toBe(false);
  expect(entered).toBe(false);
});
