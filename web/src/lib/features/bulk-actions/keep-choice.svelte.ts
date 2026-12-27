// The state of "Once, now" or "Keep updating" in a bulk action's confirm
// (#8611).
import type { KeepOffer } from './bulk-actions.js';

export function createKeepChoice() {
  let offer = $state.raw<KeepOffer>();
  // Undefined while neither is chosen: only the person chooses to keep (#8821).
  let choice = $state<boolean | undefined>(false);
  let saving = $state(false);
  let failed = $state(false);
  // Bumped on each opening, so a slow answer can't write on the next one.
  let opening = 0;

  return {
    get offered() {
      return offer !== undefined;
    },
    get choice() {
      return choice;
    },
    get keeping() {
      return choice === true;
    },
    get saving() {
      return saving;
    },
    get failed() {
      return failed;
    },
    // With nothing to do once, neither is chosen for them.
    reset(next: KeepOffer | undefined, nothing: boolean) {
      opening++;
      offer = next;
      choice = next !== undefined && nothing ? undefined : false;
      saving = false;
      failed = false;
    },
    pick(keep: boolean) {
      choice = keep;
      failed = false;
    },
    async save(close: () => void) {
      if (!offer || saving) return;
      const mine = opening;
      const current = offer;
      saving = true;
      failed = false;
      const ok = await current.save();
      if (mine !== opening) return;
      saving = false;
      if (!ok) {
        failed = true;
        return;
      }
      close();
      current.done();
    },
  };
}
