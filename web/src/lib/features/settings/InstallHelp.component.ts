import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import '../../../../.storybook/app-styles.ts';
import { installPrompt } from '../../data/install-prompt.svelte.js';
import { AXE_TAGS } from '../../dialogs/dialog-axe';
import InstallHelp from './InstallHelp.svelte';

// Settings says how to install the app, which differs by browser, and says
// nothing where there's no way to help (#6846, #8500).

const root = document.createElement('div');
let shown: ReturnType<typeof mount> | undefined;

function show(
  props: {
    ios?: boolean;
    android?: boolean;
    installed?: boolean;
    ongone?: () => void;
  } = {},
) {
  document.body.appendChild(root);
  shown = mount(InstallHelp, { target: root, props });
  flushSync();
}

// What Chrome fires once it finds the page installable.
function offerInstall() {
  const prompt = vi.fn(async () => {});
  const event = Object.assign(
    new Event('beforeinstallprompt', { cancelable: true }),
    { prompt },
  );
  window.dispatchEvent(event);
  flushSync();

  return { event, prompt };
}

const button = () =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Install app',
  );

afterEach(async () => {
  if (shown) await unmount(shown);
  shown = undefined;
  root.remove();
  installPrompt.event = null;
});

const card = () => root.querySelector('#install-help');
const desktop = { ios: false, android: false, installed: false };

test('shows no card to a browser that offers nothing', () => {
  show(desktop);

  expect(card()).toBeNull();
});

test('offers an Install button once the browser does, and uses it once', () => {
  const ongone = vi.fn();
  show({ ...desktop, ongone });

  const { event, prompt } = offerInstall();
  expect(event.defaultPrevented).toBe(true);
  button()?.click();
  flushSync();

  expect(prompt).toHaveBeenCalledOnce();
  // The button held focus and the whole card is gone, so the page is told.
  expect(card()).toBeNull();
  expect(ongone).toHaveBeenCalledOnce();
});

test('tells Android with no offer to use the browser menu', async () => {
  show({ ios: false, android: true, installed: false });

  expect(root.textContent).toContain('Install app or Add to Home screen');
  expect(root.textContent).toContain('Add app to Home screen');
  expect(button()).toBeUndefined();
  const results = await axe.run(root, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(results.violations).toEqual([]);
});

test('keeps the Android card after the offer, and focuses its heading', () => {
  const ongone = vi.fn();
  show({ ios: false, android: true, installed: false, ongone });
  offerInstall();
  expect(root.textContent).not.toContain('menu');

  button()?.click();
  flushSync();

  expect(root.textContent).toContain('menu');
  expect(document.activeElement).toBe(root.querySelector('h2'));
  expect(ongone).not.toHaveBeenCalled();
});

test('tells an iPhone how, and that it signs in separately', async () => {
  show({ ios: true, installed: false });

  expect(root.textContent).toContain('choose Share, then Add to Home Screen');
  expect(root.textContent).toContain('signs in separately from Safari');
  const results = await axe.run(root, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(results.violations).toEqual([]);
});

test('shows no card inside the installed app', () => {
  show({ ios: true, android: true, installed: true });
  offerInstall();

  expect(card()).toBeNull();
});
