/// <reference types="bun" />
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { dueChip } from './features/rows/index.js';
import {
  formatClock,
  formatDate,
  formatDateTime,
  formatTime,
  setTimezoneSetting,
} from './time.svelte';

// Building an Intl.DateTimeFormat costs far more than using one, and a list
// asks for several per row (#8704).

const NOW = Date.parse('2026-10-05T10:00:00Z');
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

// Everything a row or a dialog asks for, about rows spread over two years.
function draw(rows: number): void {
  for (let i = 0; i < rows; i++) {
    const iso = at(-i * 200);
    formatTime(iso, undefined, NOW);
    formatClock(iso);
    formatClock(iso, undefined, true);
    formatDate(iso);
    formatDateTime(iso);
    dueChip(iso.slice(0, 10), NOW);
  }
}

function built(run: () => void): number {
  const made = spyOn(Intl, 'DateTimeFormat');
  try {
    run();
    return made.mock.calls.length;
  } finally {
    made.mockRestore();
  }
}

afterEach(() => setTimezoneSetting(''));

describe('date formatters', () => {
  test.each(['', 'Asia/Kolkata', 'Not/AZone'])(
    'many rows build no more of them than a few do, saved zone "%s"',
    (zone) => {
      setTimezoneSetting(zone);
      draw(100);
      expect(built(() => draw(100))).toBeLessThanOrEqual(1);
    },
  );

  test('a time follows the saved zone when it changes', () => {
    const iso = '2026-10-05T12:00:00Z';
    setTimezoneSetting('Asia/Tokyo');
    expect(formatClock(iso)).toBe('21:00');
    setTimezoneSetting('America/Lima');
    expect(formatClock(iso)).toBe('07:00');
    setTimezoneSetting('Asia/Tokyo');
    expect(formatClock(iso)).toBe('21:00');
  });
});
