import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { dialogAxe } from './dialog-axe';

// The shared axe helper for dialog component tests (#6795). axe reports
// colour contrast inside an open modal <dialog> as inapplicable, so a faint
// label passes a plain live run. These tests pin the helper that closes that
// blind spot. The dialog tests shrink the page (`min-height: 0`), and the app's
// scroll lock (`html:has(dialog:modal) { overflow: hidden }`) then clips the
// fixed dialog out of the page's box, which is what makes axe skip its text.

const modal = (html: string) => {
  document.body.style.minHeight = '0';
  const el = document.createElement('dialog');
  el.innerHTML = html;
  document.body.appendChild(el);
  el.showModal();
  return el;
};

const checker = (el: HTMLDialogElement) => dialogAxe(() => el);

afterEach(() => {
  document.body.style.minHeight = '';
  for (const d of document.querySelectorAll('dialog')) {
    d.remove();
  }
});

const FAINT =
  '<p style="background:#fff;color:#ddd">Close</p><button>Done</button>';
const READABLE =
  '<p style="background:#fff;color:#222">Close</p><button>Done</button>';

test('axe alone cannot see a faint label inside an open modal dialog', async () => {
  const el = modal(FAINT);
  const result = await axe.run(document.body, {
    runOnly: { type: 'rule', values: ['color-contrast'] },
  });
  expect(result.violations).toEqual([]);
});

test('a #ddd label on white fails color-contrast', async () => {
  const el = modal(FAINT);
  const axeFor = checker(el);
  expect(await axeFor.clean(), 'live run').toEqual([]);
  const found = await axeFor.contrastClean();
  expect(found).toHaveLength(1);
  expect(found[0]).toContain('color-contrast');
});

test('readable text passes', async () => {
  const el = modal(READABLE);
  const axeFor = checker(el);
  await axeFor.clean();
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('a dialog with no text to check fails instead of passing', async () => {
  const el = modal('<div></div>');
  const axeFor = checker(el);
  await axeFor.clean();
  await expect(axeFor.contrastClean()).rejects.toThrow(/no text/);
});

test('a run that took no snapshot fails instead of passing', async () => {
  const el = modal(READABLE);
  await expect(checker(el).contrastClean()).rejects.toThrow(/snapshot/);
});

test('the live run still reports the other rules', async () => {
  const el = modal('<p>Hello</p><button></button>');
  const found = await checker(el).clean();
  expect(found.join('\n')).toContain('button-name');
});

test('a null tag list runs every default rule, best practices included', async () => {
  const el = modal('<p>Hello</p><button tabindex="3">Go</button>');
  const axeFor = checker(el);
  expect(await axeFor.clean(el)).toEqual([]);
  expect((await axeFor.clean(el, null)).join('\n')).toContain('tabindex');
});

test('every snapshot is checked, and none is left in the page', async () => {
  const el = modal(READABLE);
  const axeFor = checker(el);
  await axeFor.clean();
  el.querySelector('p')?.setAttribute('style', 'background:#fff;color:#ddd');
  await axeFor.clean();
  expect(await axeFor.contrastClean()).toHaveLength(1);
  expect(document.querySelectorAll('dialog')).toHaveLength(1);
});

test('reset forgets earlier snapshots', async () => {
  const el = modal(FAINT);
  const axeFor = checker(el);
  await axeFor.clean();
  axeFor.reset();
  await expect(axeFor.contrastClean()).rejects.toThrow(/snapshot/);
});
