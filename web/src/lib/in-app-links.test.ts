import { describe, expect, test } from 'bun:test';
import { followInApp, forgeItemAt, onPlainClick } from './in-app-links.js';

const repos = [
  { forge: 'github', fullName: 'o/api', url: 'https://github.example/o/api' },
  { forge: 'forgejo', fullName: 'o/api', url: 'https://git.example/o/api/' },
];

const click = (
  href: string,
  over: { optOut?: boolean; download?: boolean } & Partial<MouseEvent> = {},
) => {
  const { optOut, download, ...event } = over;
  const state = { prevented: false };
  const anchor = {
    href,
    hasAttribute: (name: string) =>
      (name === 'data-forge-link' && !!optOut) ||
      (name === 'download' && !!download),
  };
  return {
    state,
    event: {
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      target: { closest: () => anchor },
      preventDefault: () => {
        state.prevented = true;
      },
      ...event,
    },
  };
};

describe('forgeItemAt', () => {
  test.each([
    ['https://github.example/o/api/pull/30', 'github', 30, true],
    ['https://github.example/O/API/issues/4', 'github', 4, false],
    ['https://git.example/o/api/pulls/7', 'forgejo', 7, true],
  ])('reads %s', (href, forge, number, pull) => {
    expect(forgeItemAt(href, repos)).toEqual({
      forge,
      repo: 'o/api',
      number,
      url: href,
      pull,
    });
  });

  test.each([
    'https://github.example/o/api',
    'https://github.example/o/api/pull/30/files',
    'https://github.example/o/api/pull/30/checks',
    'https://github.example/o/api/issues/4#issuecomment-1',
    'https://github.example/o/web/pull/30',
    'https://other.example/o/api/pull/30',
  ])('leaves %s alone', (href) => {
    expect(forgeItemAt(href, repos)).toBeNull();
  });
});

describe('followInApp', () => {
  const href = 'https://github.example/o/api/pull/30';
  const run = (c: ReturnType<typeof click>, handled = true) => {
    const opened: number[] = [];
    followInApp(c.event as never, repos, (item) => {
      opened.push(item.number);
      return handled;
    });
    return { opened, prevented: c.state.prevented };
  };

  test('opens a plain click here', () => {
    expect(run(click(href))).toEqual({ opened: [30], prevented: true });
  });

  test.each([
    ['a middle click', { button: 1 }],
    ['a Ctrl click', { ctrlKey: true }],
    ['a click already handled', { defaultPrevented: true }],
    ['a button that says it goes to the forge', { optOut: true }],
    ['a download', { download: true }],
  ])('leaves %s to the browser', (_, over) => {
    expect(run(click(href, over))).toEqual({ opened: [], prevented: false });
  });

  test('leaves the link when the page cannot open it', () => {
    expect(run(click(href), false).prevented).toBe(false);
  });
});

// A link of the dashboard's own, whose address is a page here: a plain click
// is caught once, anything else is left to the browser (#7205).
describe('onPlainClick', () => {
  const wired = () => {
    const caught: unknown[] = [];
    let fire: (event: unknown) => void = () => {};
    onPlainClick(
      {
        addEventListener: (_name: string, fn: (event: unknown) => void) => {
          fire = fn;
        },
      } as unknown as HTMLAnchorElement,
      () => caught.push(1),
    );
    const click = (over: Partial<MouseEvent> = {}) => {
      const state = { prevented: 0 };
      fire({
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault: () => state.prevented++,
        ...over,
      });
      return state;
    };
    return { caught, click };
  };

  test('catches a plain click once and stops the browser following it', () => {
    const { caught, click } = wired();
    expect(click().prevented).toBe(1);
    expect(caught).toHaveLength(1);
  });

  test.each([
    { button: 1 },
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
  ])('leaves %o to the browser', (over) => {
    const { caught, click } = wired();
    expect(click(over).prevented).toBe(0);
    expect(caught).toHaveLength(0);
  });
});
