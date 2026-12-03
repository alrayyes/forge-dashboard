import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import EarlierDataNotice from './EarlierDataNotice.svelte';
import type { NoticeForge } from './notice-forges.js';

// The notice above the list for a forge no banner covers, as the page redraws
// it: it hands over a new list every second. The states a reader sees are
// stories.

const mounted: ReturnType<typeof mount>[] = [];

const github: NoticeForge = {
  label: 'GitHub',
  staleSince: '2026-01-01T06:28:00Z',
};

const alone =
  "GitHub isn't answering yet, so rows marked Earlier data may be an earlier answer from 10m ago, and no action can run on them until it does.";

function draw(first: NoticeForge[]) {
  const held = new SvelteMap<string, unknown>([
    ['forges', first],
    ['besideBanner', false],
  ]);
  let age = '10m ago';
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(EarlierDataNotice, {
      target: el,
      props: {
        get forges() {
          return held.get('forges') as NoticeForge[];
        },
        get besideBanner() {
          return held.get('besideBanner') as boolean;
        },
        ago: () => age,
      },
    }),
  );
  flushSync();
  const notice = () => el.querySelector<HTMLElement>('#earlier-data-notice');
  return {
    el,
    notice,
    show(forges: NoticeForge[], at = age) {
      age = at;
      held.set('forges', forges);
      flushSync();
    },
    besideBanner(on: boolean) {
      held.set('besideBanner', on);
      flushSync();
    },
  };
}

function watch(node: Node) {
  const observer = new MutationObserver(() => {});
  observer.observe(node, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
  });
  return () => observer.takeRecords();
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('draws nothing while there is no forge to name', () => {
  const { el } = draw([]);

  expect(el.childElementCount).toBe(0);
});

test('arrives as a status with the whole sentence, and leaves', () => {
  const { show, notice } = draw([]);

  show([github]);
  expect(notice()?.getAttribute('role')).toBe('status');
  expect(notice()?.textContent).toBe(alone);

  show([]);
  expect(notice()).toBeNull();
});

// So that a screen reader hears it once.
test('writes nothing when a new list says the same', () => {
  const { el, show, notice } = draw([github]);
  const first = notice();
  const written = watch(el);

  show([{ ...github }]);

  expect(written()).toEqual([]);
  expect(notice()).toBe(first);
});

// The age counts (#3745). It is in a live=off span, so counting is not read out.
test('counting the age writes inside its own span only', () => {
  const { el, show, notice } = draw([github]);
  const first = notice();
  const age = first?.querySelector('[aria-live="off"]') as HTMLElement;
  const written = watch(el);

  show([{ ...github }], '11m ago');

  expect(notice()).toBe(first);
  expect(age.textContent).toBe('11m ago');
  const records = written();
  expect(records.length).toBeGreaterThan(0);
  for (const record of records) expect(age.contains(record.target)).toBe(true);
});

// News arrives as a new element holding all of it, not as edits inside the old
// status.
test('is drawn anew when it has something else to say', () => {
  const { el, show, notice } = draw([github]);
  const first = notice();

  show([github, { label: 'Forgejo' }]);

  expect(notice()).not.toBe(first);
  expect(el.childElementCount).toBe(1);
  expect(notice()?.textContent).toMatch(/^GitHub and Forgejo aren't answering/);
});

test('only names the other forge beside a banner that carries the sentence', () => {
  const { besideBanner, notice } = draw([github]);
  const first = notice();

  besideBanner(true);

  expect(notice()?.textContent).toBe(
    "GitHub isn't answering yet either, and its rows are from 10m ago.",
  );
  expect(notice()).not.toBe(first);
});

test('leaves the focus where it is when it goes', () => {
  const { show } = draw([github]);
  const button = document.body.appendChild(document.createElement('button'));
  button.focus();

  show([]);

  expect(document.activeElement).toBe(button);
});

// The notice's styles moved with it.
test('is drawn as a bordered box above what follows', () => {
  const { notice } = draw([github]);
  const style = getComputedStyle(notice() as HTMLElement);

  expect(style.borderTopStyle).toBe('solid');
  expect(style.paddingTop).toBe('12px');
  expect(style.paddingLeft).toBe('16px');
  expect(style.marginBottom).toBe('16px');
  expect(style.overflowWrap).toBe('anywhere');
});
