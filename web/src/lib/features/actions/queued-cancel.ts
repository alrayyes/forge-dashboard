import { deleteQueuedAction } from './requests.js';

// What a Cancel on a queued action has done so far (#6432). "requesting"
// is the DELETE in flight; "cancelled" is the server's yes, kept until a
// snapshot no longer lists the action so the row doesn't draw it back.
export type QueuedCancelPhase = 'requesting' | 'cancelled';

export interface QueuedCancels {
  // False when this id is already being cancelled or is cancelled: send nothing.
  begin(id: string): boolean;
  accepted(id: string): void;
  // The server refused: the chip and button come back.
  failed(id: string): void;
  phase(id: string): QueuedCancelPhase | undefined;
  // Send the cancel once. Redraws before and after, resolves false when one
  // is already on its way, rejects (after redrawing) when the server refuses.
  run(id: string): Promise<boolean>;
  // The queued action as a row should draw it: none once its cancel was
  // accepted, even while the snapshot in hand still lists it.
  live<Q extends { id: string }>(queued: Q | null | undefined): Q | null;
  // Forget the cancels a snapshot has caught up with.
  settle(listedIds: Iterable<string | undefined>): void;
}

export function queuedCancels(
  redraw: () => void,
  request: (id: string) => Promise<void> = deleteQueuedAction,
): QueuedCancels {
  const phases = new Map<string, QueuedCancelPhase>();

  return {
    begin(id) {
      if (phases.has(id)) return false;
      phases.set(id, 'requesting');
      return true;
    },
    accepted(id) {
      phases.set(id, 'cancelled');
    },
    failed(id) {
      phases.delete(id);
    },
    phase: (id) => phases.get(id),
    async run(id) {
      if (!this.begin(id)) return false;
      redraw();
      try {
        await request(id);
        this.accepted(id);
        return true;
      } catch (err) {
        this.failed(id);
        throw err;
      } finally {
        redraw();
      }
    },
    live: (queued) =>
      queued && phases.get(queued.id) !== 'cancelled' ? queued : null,
    settle(listedIds) {
      const listed = new Set(listedIds);
      for (const [id, phase] of phases)
        if (phase === 'cancelled' && !listed.has(id)) phases.delete(id);
    },
  };
}
