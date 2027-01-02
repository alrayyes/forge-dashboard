import { expect, test as vtest } from 'vitest';
import { detailsPrefetcher, PREFETCH_DWELL_MS } from '../data/details-cache';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import { page, test } from './pipeline-run-output-harness';

test.describe('tap', () => {
  test.use({ hasTouch: true, isMobile: true });

  // A touch lands where it's aimed, so aiming at a control that is still moving
  // taps the place it has left. Playwright waits it out, and so must this.
  vtest('waits for a control that is still moving', async () => {
    const button = document.createElement('button');
    button.id = 'moving';
    button.style.cssText =
      'position:fixed;left:0;top:0;width:60px;height:60px;z-index:1000';
    let taps = 0;
    button.addEventListener('click', () => taps++);
    document.body.append(button);
    let left = 8;
    const move = () => {
      button.style.top = `${left * 60}px`;
      if (left-- > 0) requestAnimationFrame(move);
    };
    move();
    try {
      await page.locator('#moving').tap();
      await expect.poll(() => taps).toBe(1);
    } finally {
      button.remove();
    }
  });
});

// The answers a page gets for what a test doesn't route have to fit
// api/openapi.yaml: a save is stored with 204, and only the read has a body.
vtest('answers an unrouted filter save as the API does', async () => {
  const path = '/api/v1/settings/filter-state';
  const saved = await fetch(path, { method: 'PUT', body: '{"rev":1}' });
  expect(saved.status).toBe(204);
  const read = await fetch(path);
  expect(await read.json()).toEqual({});
});

// The page's prefetcher is one for the module, so a dwell it is counting down
// outlives the page it started on unless the harness drops it.
const ref = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  subject: 'pull-request',
  number: 1,
} as const;
const afterTheDwell = () =>
  new Promise((done) => setTimeout(done, PREFETCH_DWELL_MS * 2));
const detailsReads: string[] = [];
const watchDetailsReads = () => {
  detailsReads.length = 0;
  page.on('request', (r) => {
    if (r.url().includes('/details')) detailsReads.push(r.url());
  });
};

test.describe('a row dwell left running', () => {
  test.beforeEach(async () => {
    watchDetailsReads();
    await afterTheDwell();
  });

  vtest('starts as a test ends', async () => {
    detailsPrefetcher.enter(ref);
  });

  vtest('reads nothing in the next test', async () => {
    expect(detailsReads).toEqual([]);
  });
});

vtest('a page load drops a row dwell, as a reload does', async () => {
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({ json: fullDashboard([]) }),
  );
  watchDetailsReads();
  detailsPrefetcher.enter(ref);
  await page.goto('/pull-requests.html');
  await afterTheDwell();
  expect(detailsReads).toEqual([]);
});

vtest('answers unrouted pull request details as the API does', async () => {
  const read = await fetch('/api/v1/pull-requests/details');
  expect(await read.json()).toHaveProperty('commentCount', 0);
});
