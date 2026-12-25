// The state of "Once, now" or "Keep updating" in a bulk action's confirm
// (#8611).
import type { KeepOffer } from './bulk-actions.js';

export function createKeepChoice() {
  let offer = $state.raw<KeepOffer>();
  let keeping = $state(false);
  let saving = $state(false);
  let failed = $state(false);
  // Bumped on each opening, so a slow answer can't write on the next one.
  let opening = 0;

  return {
    get offered() {
      return offer !== undefined;
    },
    get keeping() {
      return keeping;
    },
    get saving() {
      return saving;
    },
    get failed() {
      return failed;
    },
    // With nothing to do once, keeping is the only choice left.
    reset(next: KeepOffer | undefined, nothing: boolean) {
      opening++;
      offer = next;
      keeping = next !== undefined && nothing;
      saving = false;
      failed = false;
    },
    pick(keep: boolean) {
      keeping = keep;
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
