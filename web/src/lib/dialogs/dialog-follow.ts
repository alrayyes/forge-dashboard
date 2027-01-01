// Keeps an open pull request dialog in step with the newest snapshot, held or
// not: its details are read again when the pull request was updated (#1525),
// and its header is drawn again when anything in it changed (#6435).

type Followed = { updatedAt: string };

// `updatedAt` alone changes nothing the header shows.
const shownIn = (item: Followed) => JSON.stringify({ ...item, updatedAt: '' });

export function createDialogFollow<T extends Followed>(dialog: {
  reload: () => Promise<boolean> | undefined;
  redraw: (item: T) => void;
}) {
  let updatedAt = '';
  let shown = '';
  return {
    opened(item: T) {
      updatedAt = item.updatedAt;
      shown = shownIn(item);
    },
    follow(fresh: T) {
      if (shownIn(fresh) !== shown) {
        shown = shownIn(fresh);
        dialog.redraw(fresh);
      }
      if (fresh.updatedAt <= updatedAt) return;
      const seen = fresh.updatedAt;
      updatedAt = seen;
      // A refresh that failed is tried again on the next snapshot.
      void dialog.reload()?.then((ok) => {
        if (!ok && updatedAt === seen) updatedAt = '';
      });
    },
  };
}
