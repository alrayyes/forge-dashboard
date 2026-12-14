import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import './../../.storybook/app-styles.ts';
import { AXE_TAGS } from './dialog-axe';
import InstallHelp from './InstallHelp.svelte';
import { installPrompt } from './install-prompt.svelte.js';

// Settings says how to install the app, which differs by browser (#6846).

const root = document.createElement('div');
let shown: ReturnType<typeof mount> | undefined;

function show(props: { ios?: boolean; installed?: boolean } = {}) {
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

test('offers an Install button once the browser does, and uses it once', () => {
  show({ ios: false, installed: false });
  expect(button()).toBeUndefined();

  const { event, prompt } = offerInstall();
  expect(event.defaultPrevented).toBe(true);
  button()?.click();
  flushSync();

  expect(prompt).toHaveBeenCalledOnce();
  expect(button()).toBeUndefined();
  // The button held focus and is gone, so the card's heading takes it.
  expect(document.activeElement).toBe(root.querySelector('h2'));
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

test('says so when the app is already installed', () => {
  show({ ios: true, installed: true });

  expect(root.textContent).toContain('You are using the installed app');
  expect(root.textContent).not.toContain('Add to Home Screen');
});
