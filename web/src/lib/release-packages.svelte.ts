// The package versions webhooks reported, for the Releases page's rows (#8182).
// The page reads them once per snapshot; each row keeps those of its version.

import {
  createPackages,
  type PublishedPackage,
} from './main-branch-packages.js';

class ReleasePackages {
  list = $state.raw<PublishedPackage[]>([]);
  read = createPackages((list) => (this.list = list));
}

export const releasePackages = new ReleasePackages();
