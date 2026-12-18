import { afterAll, expect, test } from 'bun:test';
import { loadTimezone, setTimezoneSetting, timezone } from './time.svelte';

const realFetch = globalThis.fetch;

afterAll(() => {
  globalThis.fetch = realFetch;
  setTimezoneSetting('');
});

// loadTimezone reads once per module, so this file has one test of it.
test('a late read does not overwrite a zone picked since it started', async () => {
  let answer: (res: Response) => void = () => {};
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => {
      answer = resolve;
    })) as unknown as typeof fetch;
  const read = loadTimezone();
  // Picked and put back: the zone ends where it began, and is still a choice.
  setTimezoneSetting('UTC');
  setTimezoneSetting('');
  answer(Response.json({ timezone: 'Europe/Amsterdam' }));
  await read;
  expect(timezone.setting).toBe('');
});
