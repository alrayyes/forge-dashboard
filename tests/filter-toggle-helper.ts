import { expect, type Locator } from '@playwright/test';

// An on/off filter is a toggle button, so its state is aria-pressed and
// Playwright's check() and toBeChecked() don't apply (#8334).
export const isOn = async (toggle: Locator) =>
  (await toggle.getAttribute('aria-pressed')) === 'true';

export const turnOn = async (toggle: Locator) => {
  if (!(await isOn(toggle))) await toggle.click();
};

export const turnOff = async (toggle: Locator) => {
  if (await isOn(toggle)) await toggle.click();
};

export const expectOn = (toggle: Locator) =>
  expect(toggle).toHaveAttribute('aria-pressed', 'true');

export const expectOff = (toggle: Locator) =>
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
