// What a page has heard from the server, for its live control (#6135). The
// hooks are the ones the feeds call.

import { FRESH, heard, streamDown, streamUp } from './freshness';
import { checkServiceStatus } from './service-status.svelte';

export function createConnection() {
  let freshness = $state.raw(FRESH);
  return {
    get freshness() {
      return freshness;
    },
    hooks: {
      heard(intervalSeconds?: number) {
        freshness = heard(freshness, Date.now(), intervalSeconds);
      },
      streamDown(down: boolean) {
        // A dropped stream may be a restart: ask what the service is doing.
        if (down) void checkServiceStatus();
        freshness = down
          ? streamDown(freshness, Date.now())
          : streamUp(freshness);
      },
    },
  };
}
