import { flushSync, mount } from 'svelte';
import type PullRequestDetailsDialog from './PullRequestDetailsDialog.svelte';

// Opens a release's dialog from anywhere, a "Shipped in" pill included (#8426).
// The rows that draw the pill have no parent to hold a dialog, so the first
// call mounts one on the page and every later call opens that one. Imported
// when first needed: the dialog draws the pill too, and a static import would
// make the two import each other.

let dialog: Promise<PullRequestDetailsDialog> | undefined;

export type ReleaseTarget = {
  forge: string;
  repo: string;
  tag: string;
  /** The release on the forge, which the dialog's own button opens. */
  url: string;
  /** The element focus returns to when the dialog closes. */
  openerId: string;
};

export async function openRelease(release: ReleaseTarget) {
  dialog ??= import('./PullRequestDetailsDialog.svelte')
    .then(({ default: Dialog }) => {
      // mount() leaves its effects pending, and the dialog element is bound in one.
      const mounted = mount(Dialog, { target: document.body });
      flushSync();
      return mounted as unknown as PullRequestDetailsDialog;
    })
    .catch((error: unknown) => {
      // The next open tries again. Rethrown for the chunk-reload guard.
      dialog = undefined;
      throw error;
    });
  const shown = await dialog;
  // A release has no status, feedback or actions of a row's own.
  shown.setChrome({ status: null, feedback: null, option: null, actions: [] });
  shown.open(
    {
      subject: 'release',
      forge: release.forge,
      repo: release.repo,
      tag: release.tag,
      title: release.tag,
      url: release.url,
    },
    release.openerId,
  );
}
