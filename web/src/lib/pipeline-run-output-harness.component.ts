import { expect, test as vtest } from 'vitest';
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
