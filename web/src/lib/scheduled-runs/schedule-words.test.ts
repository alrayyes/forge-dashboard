import { describe, expect, test } from 'bun:test';
import { scheduleWords } from './schedule-words.js';

const words = (...lines: (string | [string, string?, string?])[]) =>
  scheduleWords(
    lines.map((l) => {
      const [cron, timezone, error] = typeof l === 'string' ? [l] : l;
      return { cron, timezone, error };
    }),
  );

describe('one cron line in words', () => {
  test.each([
    ['0 3 * * *', 'Every day at 03:00 UTC'],
    ['30 5 * * *', 'Every day at 05:30 UTC'],
    ['* * * * *', 'Every minute'],
    ['*/15 * * * *', 'Every 15 minutes'],
    ['0 * * * *', 'Every hour'],
    ['15 * * * *', 'Every hour at :15'],
    ['0 */6 * * *', 'Every 6 hours'],
    ['20 */2 * * *', 'Every 2 hours at :20'],
    ['0 6 * * 1', 'Every Monday at 06:00 UTC'],
    ['0 6 * * sun', 'Every Sunday at 06:00 UTC'],
    ['0 6 * * 7', 'Every Sunday at 06:00 UTC'],
    ['0 4 * * 1-5', 'Monday to Friday at 04:00 UTC'],
    ['0 4 * * MON-FRI', 'Monday to Friday at 04:00 UTC'],
    ['0 4 * * 1,4', 'Every Monday and Thursday at 04:00 UTC'],
    ['0 6 1 * *', 'On the 1st of the month at 06:00 UTC'],
    ['0 6 22 * *', 'On the 22nd of the month at 06:00 UTC'],
    ['0 6 13 * *', 'On the 13th of the month at 06:00 UTC'],
    ['0 6 1 11 *', 'On 1 November at 06:00 UTC'],
    ['@daily', 'Every day at 00:00 UTC'],
    ['@weekly', 'Every Sunday at 00:00 UTC'],
    ['@hourly', 'Every hour'],
  ])('%s', (cron, said) => {
    expect(words(cron)).toEqual({ text: said, raw: false });
  });

  test.each(['*/45 * * * *', '0 */5 * * *', '*/7 * * * *'])(
    'keeps %s as written, since its last gap is shorter than the rest',
    (cron) => {
      expect(words(cron)).toEqual({ text: `${cron} UTC`, raw: true });
    },
  );

  test('names the zone the line gives', () => {
    expect(words(['0 3 * * *', 'Europe/Amsterdam']).text).toBe(
      'Every day at 03:00 Europe/Amsterdam',
    );
    expect(words('CRON_TZ=Asia/Tokyo 0 3 * * *').text).toBe(
      'Every day at 03:00 Asia/Tokyo',
    );
  });

  test('keeps the line as written, with its zone, when it has no words', () => {
    expect(words(['0 3 1-7 * 1', 'Europe/Amsterdam'])).toEqual({
      text: '0 3 1-7 * 1 Europe/Amsterdam',
      raw: true,
    });
    expect(words('0 3,15 * * *')).toEqual({
      text: '0 3,15 * * * UTC',
      raw: true,
    });
    expect(words('0 3 * * 2-3,5').raw).toBe(true);
  });

  test('words a Forgejo interval, which has no next time', () => {
    const interval = 'this line runs on an interval';
    expect(words(['@every 1h', undefined, interval]).text).toBe('Every hour');
    expect(words(['@every 6h', undefined, interval]).text).toBe(
      'Every 6 hours',
    );
    expect(words(['@every 90m', undefined, interval]).text).toBe(
      'Every 90 minutes',
    );
  });
});

describe('several lines', () => {
  test('joins two', () => {
    expect(words('0 4 * * *', '0 12 * * 0').text).toBe(
      'Every day at 04:00 UTC and every Sunday at 12:00 UTC',
    );
  });

  test('counts more than two', () => {
    expect(words('0 1 * * *', '0 2 * * *', '0 3 * * *').text).toBe(
      '3 schedules',
    );
  });

  test('says a line that cannot be read', () => {
    expect(words(['61 * * * *', undefined, 'a field is out of range'])).toEqual(
      {
        text: 'Schedule can’t be read',
        raw: false,
      },
    );
  });
});
