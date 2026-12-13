import { afterEach, expect, test } from 'vitest';
import { createBoardReads } from './board-reads.js';

// How the board gets its snapshots and the drafts choice (#6990), against a
// real document. What the feed does with the network is in its own tests.

type Data = { generatedAt: string };

function board(over: { hidden?: number } = {}) {
  document.body.innerHTML = `
    <button id="force-refresh-button"></button>
    <button id="show-drafts-toggle"></button>
    <span id="drafts-hidden-count" hidden></span>`;
  const state = { drafts: false };
  const applied: Data[] = [];
  const fresh: Data[] = [];
  const errors: string[] = [];
  const reads = createBoardReads<Data>({
    drafts: {
      chosen: () => state.drafts,
      choose: (on) => (state.drafts = on),
    },
    hiddenDrafts: () => over.hidden ?? 0,
    apply: (data) => applied.push(data) > 0,
    fresh: (data) => fresh.push(data),
    keepFocus: (draw) => draw(),
    showError: (message) => errors.push(message),
    feed: {
      hasForges: () => false,
      readFailed: () => {},
      sessionExpired: () => {},
      streamUrl: (url) => url,
      attachStream: () => {},
    },
  });
  return { reads, state, applied, fresh, errors };
}

const button = (id: string) => document.getElementById(id) as HTMLButtonElement;

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = '';
});

test('the toggle says what is chosen and how many drafts are hidden', () => {
  const { reads, state } = board({ hidden: 2 });
  stop = () => reads.stop();
  reads.syncDraftsToggle();
  const count = document.getElementById('drafts-hidden-count');
  expect(count?.textContent).toBe('2 hidden');
  expect(reads.withDrafts('/a?b=1')).toBe('/a?b=1');
  state.drafts = true;
  reads.syncDraftsToggle();
  expect(count?.hidden).toBe(true);
  expect(button('show-drafts-toggle').getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(reads.withDrafts('/a?b=1')).toBe('/a?b=1&includeDrafts=true');
});

test('pressing the toggle flips the choice', () => {
  const { reads, state } = board();
  stop = () => reads.stop();
  button('show-drafts-toggle').click();
  expect(state.drafts).toBe(true);
});

test('a late drafts choice redraws the toggle only once reading has started', () => {
  const real = window.fetch;
  const asked: string[] = [];
  window.fetch = ((url: string) => {
    asked.push(url);
    return Promise.resolve(new Response('{}', { status: 500 }));
  }) as unknown as typeof fetch;
  const { reads, state } = board();
  stop = () => {
    window.fetch = real;
    reads.stop();
  };
  const toggle = button('show-drafts-toggle');
  state.drafts = true;
  reads.draftsPreferenceArrived();
  expect(toggle.getAttribute('aria-pressed')).toBeNull();
  reads.start();
  reads.draftsPreferenceArrived();
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(asked.at(-1)).toContain('includeDrafts=true');
});

test('a snapshot is applied and kept, until the page is left', () => {
  const { reads, applied, fresh } = board();
  reads.apply({ generatedAt: 'one' });
  reads.stop();
  reads.apply({ generatedAt: 'two' });
  expect(applied).toEqual([{ generatedAt: 'one' }]);
  expect(fresh).toEqual([{ generatedAt: 'one' }]);
});

test('a forced refresh that fails says so', async () => {
  const real = window.fetch;
  window.fetch = (() =>
    Promise.resolve(
      new Response('', { status: 500 }),
    )) as unknown as typeof fetch;
  const { reads, errors } = board();
  stop = () => {
    window.fetch = real;
    reads.stop();
  };
  button('force-refresh-button').click();
  await expect.poll(() => errors.length).toBe(1);
  expect(errors[0]).toMatch(/^Could not refresh: /);
});
