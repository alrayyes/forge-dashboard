/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  everySecond,
  redrawOnTimezoneChange,
  syncDraftsPreference,
} from './page-subscriptions';

// The two hooks the dashboard page wires once its feed runs: a saved drafts
// choice arriving late, and the time zone changing (#996).

describe('syncDraftsPreference', () => {
  test('moves the toggle first, then has the feed redo its data and stream', () => {
    const calls: string[] = [];
    const sync = syncDraftsPreference({
      syncToggle: () => calls.push('toggle'),
      draftsChanged: () => calls.push('feed'),
    });
    expect(calls).toEqual([]);
    sync();
    expect(calls).toEqual(['toggle', 'feed']);
  });
});

describe('redrawOnTimezoneChange', () => {
  function setup(generatedAt: string | null) {
    const calls: string[] = [];
    let fire = () => {};
    let stopped = 0;
    const stop = redrawOnTimezoneChange({
      subscribe: (listener) => {
        fire = listener;

        return () => {
          stopped++;
        };
      },
      generatedAt: () => generatedAt,
      renderBanner: () => calls.push('banner'),
      renderBoard: () => calls.push('board'),
    });

    return { calls, fire: () => fire(), stop, stopped: () => stopped };
  }

  test('redraws the banner, then the board', () => {
    const page = setup('2026-12-04T10:00:00Z');
    page.fire();
    expect(page.calls).toEqual(['banner', 'board']);
  });

  test('draws nothing before the first snapshot', () => {
    const page = setup('');
    page.fire();
    expect(page.calls).toEqual([]);
  });

  test('returns what ends the subscription', () => {
    const page = setup('x');
    expect(page.stopped()).toBe(0);
    page.stop();
    expect(page.stopped()).toBe(1);
  });
});

describe('everySecond', () => {
  test('runs every step on each tick, in order, until stopped', () => {
    const calls: string[] = [];
    let tick = () => {};
    let cleared = 0;
    const stop = everySecond(
      [() => calls.push('feedback'), () => calls.push('banner')],
      {
        repeat: (fn, ms) => {
          expect(ms).toBe(1000);
          tick = fn;

          return 7;
        },
        clear: (id) => {
          expect(id).toBe(7);
          cleared++;
        },
      },
    );
    expect(calls).toEqual([]);
    tick();
    tick();
    expect(calls).toEqual(['feedback', 'banner', 'feedback', 'banner']);
    expect(cleared).toBe(0);
    stop();
    expect(cleared).toBe(1);
  });
});
