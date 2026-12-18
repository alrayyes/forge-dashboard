/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import {
  browserZone,
  effectiveZone,
  formatTime,
  setTimezoneSetting,
  zoneNames,
} from './time.svelte';

// Times show in one zone, with its name, everywhere (#996). The zone is the
// saved setting when there is one, otherwise the browser's own. Moved from
// tests/timezone.spec.ts (#5931). Intl names a zone by the viewer's locale
// (en-GB "CEST", en-US "GMT+2") and the hour by its cycle (14:00, 02:00 PM),
// so both are matched in either form.

const NOW = Date.parse('2026-10-05T10:00:00Z');
const TODAY_RESET = '2026-10-05T12:00:00Z';
const TOMORROW_RESET = '2026-10-06T12:00:00Z';
const AMSTERDAM_TWO_PM = '(?:14:00|02:00 PM) (?:CEST|GMT\\+2)';
const UTC_NOON = /^(?:12:00|12:00 PM) UTC$/;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  setTimezoneSetting('');
});

describe('which zone is used', () => {
  test('with no saved zone, the browser zone is used', () => {
    expect(effectiveZone()).toBe(browserZone());
  });

  test('a saved zone wins over the browser zone, even one that reports UTC', () => {
    setTimezoneSetting('Europe/Amsterdam');
    expect(effectiveZone()).toBe('Europe/Amsterdam');
    // The time the header draws is the saved zone's, whatever the browser says.
    expect(formatTime(TODAY_RESET, undefined, NOW)).toMatch(
      new RegExp(`^${AMSTERDAM_TWO_PM}$`),
    );
  });

  test('a saved name the engine cannot format falls back to the browser zone', () => {
    setTimezoneSetting('Not/AZone');
    expect(effectiveZone()).toBe(browserZone());
  });

  test('the zone list offers UTC and a saved name the engine lacks', () => {
    expect(zoneNames()).toContain('UTC');
    expect(zoneNames('Not/AZone')).toContain('Not/AZone');
  });
});

describe('a time carries its zone name', () => {
  test('a reset today shows the clock and the zone name', () => {
    expect(formatTime(TODAY_RESET, 'Europe/Amsterdam', NOW)).toMatch(
      new RegExp('^' + AMSTERDAM_TWO_PM + '$'),
    );
  });

  test('a saved zone shows its own time and name', () => {
    expect(formatTime(TODAY_RESET, 'UTC', NOW)).toMatch(UTC_NOON);
  });

  test('a time on another day carries its date', () => {
    expect(formatTime(TOMORROW_RESET, 'Europe/Amsterdam', NOW)).toMatch(
      new RegExp('^(?:6 Oct|Oct 6).*' + AMSTERDAM_TWO_PM + '$'),
    );
  });

  test('the zone in effect is the default the formatter uses', () => {
    setTimezoneSetting('UTC');
    expect(formatTime(TODAY_RESET, undefined, NOW)).toMatch(UTC_NOON);
  });
});

// loadTimezone reads once per module, so each read gets a fresh copy of it.
describe('reading the saved zone', () => {
  const fresh = (tag: string) => import('./time.svelte?' + tag);

  test('an answer that arrives after the first draw sets the zone and tells listeners', async () => {
    const t = await fresh('late');
    let answer: (res: Response) => void = () => {};
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      })) as unknown as typeof fetch;
    const read = t.loadTimezone();
    expect(t.timezone.setting).toBe('');
    const seen: string[] = [];
    t.onTimezoneChange(() => seen.push(t.timezone.setting));
    answer(Response.json({ timezone: 'UTC' }));
    await read;
    expect(t.timezone.setting).toBe('UTC');
    expect(seen).toEqual(['UTC']);
  });

  test('an answer that fails leaves the browser zone in charge', async () => {
    const t = await fresh('failed');
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response('nope', { status: 500 }),
      )) as unknown as typeof fetch;
    await t.loadTimezone();
    expect(t.timezone.setting).toBe('');
  });

  test('a read that cannot reach the server leaves the browser zone in charge', async () => {
    const t = await fresh('offline');
    globalThis.fetch = (() =>
      Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    await t.loadTimezone();
    expect(t.timezone.setting).toBe('');
  });

  test('an empty saved zone stays the browser default', async () => {
    const t = await fresh('empty');
    globalThis.fetch = (() =>
      Promise.resolve(
        Response.json({ timezone: '' }),
      )) as unknown as typeof fetch;
    await t.loadTimezone();
    expect(t.timezone.setting).toBe('');
  });
});
