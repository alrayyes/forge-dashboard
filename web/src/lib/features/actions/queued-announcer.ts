// The one polite toast for each queued-action outcome that arrives while the
// page is open (#5182). What was already final when the page loaded is not
// announced.
import type { QueuedActionItem } from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';

export function createQueuedAnnouncer(page: {
  feedback: Pick<FeedbackStore, 'notify'>;
  text: (queued: QueuedActionItem) => string;
}) {
  const announced = new Set<string>();
  let seen = false;

  return (items: QueuedActionItem[]) => {
    for (const q of items) {
      if (q.status === 'queued' || announced.has(q.id)) continue;
      announced.add(q.id);
      if (!seen) continue;
      const text = `${page.text(q)}.`;
      page.feedback.notify({
        title: `${q.fullName}#${q.number}`,
        message: text,
        announce: `${q.fullName}#${q.number}: ${text}`,
      });
    }
    seen = true;
  };
}
