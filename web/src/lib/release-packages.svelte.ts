// The package versions webhooks reported, for the Releases page's rows (#8182).
// The page reads them when it opens and when the dashboard stream says so
// (#8051); each row keeps those of its version.

import {
  createPackages,
  type PublishedPackage,
} from './main-branch-packages.js';

class ReleasePackages {
  list = $state.raw<PublishedPackage[]>([]);
  read = createPackages((list) => (this.list = list));
  #watched = false;
  #changed = new Set<() => void>();

  // Calls back on the same two stream events until the returned stop is
  // called: the published list reads its page again on them (#8065).
  changed(again: () => void) {
    this.#changed.add(again);
    return () => {
      this.#changed.delete(again);
    };
  }

  // Reads now and follows the stream until the returned stop is called.
  watch() {
    this.#watched = true;
    void this.read();
    return () => {
      this.#watched = false;
    };
  }

  // A published package changes no row, so the server sends `needsYou`. One
  // sent while the stream was away is lost, so an opened stream reads too.
  follow(source: Pick<EventSource, 'addEventListener'>) {
    const again = () => {
      for (const told of this.#changed) told();
      if (this.#watched) void this.read();
    };
    source.addEventListener('needsYou', again);
    source.addEventListener('open', again);
  }
}

export const releasePackages = new ReleasePackages();
