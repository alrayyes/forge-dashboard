import { expect, type Locator, type Page } from '@playwright/test';

// Opens a pull request row's details dialog and returns it, the scope a spec
// searches for the row's actions in. The row's title button opens it (#1690);
// specs that once opened More actions use this instead (#943).
//
// The title button's name starts with "#<number> ", matched at the start so
// "#4 " never picks "#42 ". Pass the number to say which one when a row is
// not unique on its own.
export async function openActionsDialog(
  row: Locator,
  number?: number,
): Promise<Locator> {
  const page = row.page();
  const prefix = number === undefined ? '\\d+' : String(number);
  await row.getByRole('button', { name: new RegExp(`^#${prefix} `) }).click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

// The dialog's footer: the actions the row offers, primary first and Close
// last. Specs look for an action by role and name in here, never in the row.
export function actionsFooter(dialog: Locator): Locator {
  return dialog.locator('.details-footer');
}

// The dialog's auto-merge switch (#6183). It is the first row of the Automation
// card (#7281), not in the footer.
export function autoMergeSwitch(page: Page): Locator {
  return page
    .getByRole('dialog', { name: /^Pull request details/ })
    .getByRole('switch', { name: 'Auto-merge' });
}

// The failure lines the dialog shows at the top of its body (#7283).
export function actionsFeedback(dialog: Locator): Locator {
  return dialog.locator('.details-feedback');
}

// Closes the dialog from its header and waits for it to be gone, so the row
// behind it can be asserted on and clicked again. A dialog the action already
// closed (Hide, a pull request that left the board, a merge) is left alone. A
// merge can close it between the visibility check and the click (#1927), so the
// click ignores a button that vanished: a closed dialog is the goal either way.
export async function closeActionsDialog(dialog: Locator): Promise<void> {
  // The dialog can rebuild under the click (a held refresh, a refetch), which
  // drops that click, so ask again until it is gone.
  await expect(async () => {
    if (!(await dialog.isVisible())) return;
    await dialog
      .getByRole('button', { name: 'Close details' })
      .click({ force: true, timeout: 1_000 })
      .catch(() => {});
    await expect(dialog).toBeHidden({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

// Opens the row's dialog, runs `act` against its footer (the actions) and the
// dialog itself, and closes it again. For a spec that starts an action here
// and then asserts on the row behind, which a modal dialog covers while it is
// open.
export async function viaActionsDialog(
  row: Locator,
  act: (footer: Locator, dialog: Locator) => Promise<void>,
  number?: number,
): Promise<void> {
  const dialog = await openActionsDialog(row, number);
  await act(actionsFooter(dialog), dialog);
  await closeActionsDialog(dialog);
}

// The ⋯ menu beside the dialog's Close button (#7282): the bot rebase and
// Hide live in it, not in the footer.
export function moreActions(page: Page): Locator {
  return page
    .getByRole('dialog', { name: /^Pull request details/ })
    .getByRole('button', { name: 'More actions' });
}

// Opens the menu and presses the item.
export async function chooseFromMenu(page: Page, name: string) {
  await moreActions(page).click();
  await page.getByRole('menuitem', { name }).click();
}

// Opens the ⋯ menu if it is closed, so a run of checks can follow.
export async function openMoreActions(page: Page) {
  const button = moreActions(page);
  // No actions for it, no button: the checks that follow find nothing.
  if ((await button.count()) === 0) return;
  if ((await button.getAttribute('aria-expanded')) !== 'true')
    await button.click();
}

// A pull request's Close lives in the menu of the dialog's state pill, with no
// confirm step (#7278). Opens the menu and chooses it.
export async function closeFromPill(dialog: Locator): Promise<void> {
  await openPill(dialog);
  await dialog
    .getByRole('menuitem', { name: 'Close pull request', exact: true })
    .click();
}

// Presses the pill and waits for its menu to be open, so the next click is
// not lost to a menu still drawing.
async function openPill(dialog: Locator): Promise<void> {
  const pill = dialog.locator('#details-state-pill');
  await pill.click();
  await expect(pill).toHaveAttribute('aria-expanded', 'true');
}

// Opens the pill's menu and returns its Close item.
export async function closeMenuItem(dialog: Locator): Promise<Locator> {
  await openPill(dialog);
  return dialog.getByRole('menuitem', {
    name: 'Close pull request',
    exact: true,
  });
}

// The pill's menu, opened. A dialog whose Close is locked or gone has no menu,
// so the pill opens nothing.
export async function openStateMenu(dialog: Locator): Promise<Locator> {
  await dialog.locator('#details-state-pill').click();
  return dialog.getByRole('menu');
}
