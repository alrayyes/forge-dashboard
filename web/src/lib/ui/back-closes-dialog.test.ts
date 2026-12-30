import { describe, expect, test } from 'bun:test';
import { type ClosableDialog, createBackCloser } from './back-closes-dialog';

// Back and the history moves it needs, with no browser. `back()` only queues
// the move: a real popstate arrives later.
function setup() {
  const entries: unknown[] = [{ router: 1 }];
  const addresses: string[] = ['/list'];
  let at = 0;
  let queued = 0;
  const open: ClosableDialog[] = [];
  const history = {
    get state() {
      return entries[at];
    },
    pushState(state: unknown) {
      entries.splice(at + 1, Infinity, state);
      addresses.splice(at + 1, Infinity, addresses[at]);
      at += 1;
    },
    replaceState(state: unknown, _unused: string, url: string) {
      entries[at] = state;
      addresses[at] = url;
    },
    back() {
      queued += 1;
    },
  };
  const closer = createBackCloser(
    history,
    () => open,
    () => addresses[at],
  );
  const dialog = (name: string, refuses = false) => {
    const d = {
      name,
      requestClose() {
        if (!refuses) open.splice(open.indexOf(d), 1);
      },
    };
    return d;
  };
  return {
    closer,
    open,
    dialog,
    depth: () => at,
    address: () => addresses[at],
    // A filter picked inside a dialog rewrites the address it sits on.
    rewrite(url: string) {
      history.replaceState(history.state, '', url);
      closer.rewritten();
    },
    // A link to a part of the page, followed from inside a dialog.
    jump(url: string) {
      history.pushState(null);
      history.replaceState(null, '', url);
      closer.popped();
    },
    userForward() {
      at += 1;
      closer.popped();
    },
    state: () => history.state as Record<string, unknown>,
    show(d: ClosableDialog) {
      open.push(d);
      closer.sync();
    },
    shut(d: ClosableDialog) {
      open.splice(open.indexOf(d), 1);
      closer.sync();
    },
    userBack() {
      at -= 1;
      closer.popped();
    },
    // The browser answering the closer's own back().
    arrive() {
      while (queued > 0) {
        queued -= 1;
        at -= 1;
        closer.popped();
      }
    },
    // The router going to another page.
    navigate() {
      history.pushState({ router: 2 });
    },
  };
}

describe('back closes a dialog', () => {
  test('an open dialog gets one entry, keeping the router state', () => {
    const t = setup();
    t.show(t.dialog('a'));
    expect(t.depth()).toBe(1);
    expect(t.state().router).toBe(1);
  });

  test('Back closes the dialog', () => {
    const t = setup();
    t.show(t.dialog('a'));
    t.userBack();
    expect(t.open).toEqual([]);
    expect(t.depth()).toBe(0);
  });

  test('Back closes only the top dialog, and the next Back the one under', () => {
    const t = setup();
    const under = t.dialog('under');
    t.show(under);
    t.show(t.dialog('over'));
    t.userBack();
    expect(t.open).toEqual([under]);
    t.userBack();
    expect(t.open).toEqual([]);
    expect(t.depth()).toBe(0);
  });

  test('closing another way takes the entry back out', () => {
    const t = setup();
    const a = t.dialog('a');
    t.show(a);
    t.shut(a);
    t.arrive();
    expect(t.depth()).toBe(0);
  });

  test('an address rewritten in the dialog stays once it is closed', () => {
    const t = setup();
    const a = t.dialog('a');
    t.show(a);
    t.rewrite('/list?status=published');
    t.shut(a);
    t.arrive();
    expect(t.depth()).toBe(0);
    expect(t.address()).toBe('/list?status=published');
  });

  test('Back out of the dialog keeps the address rewritten in it', () => {
    const t = setup();
    t.show(t.dialog('a'));
    t.rewrite('/list?status=published');
    t.userBack();
    expect(t.open).toEqual([]);
    expect(t.depth()).toBe(0);
    expect(t.address()).toBe('/list?status=published');
  });

  test('a dialog that refuses to close keeps the rewritten address', () => {
    const t = setup();
    t.show(t.dialog('busy', true));
    t.rewrite('/list?status=published');
    t.userBack();
    expect(t.depth()).toBe(1);
    expect(t.address()).toBe('/list?status=published');
  });

  test('a move to another address is not written over', () => {
    const t = setup();
    t.show(t.dialog('a'));
    t.rewrite('/list?status=published');
    t.jump('/list#part');
    expect(t.address()).toBe('/list#part');
  });

  test('Forward onto the entry left behind keeps the newer address', () => {
    const t = setup();
    const a = t.dialog('a');
    t.show(a);
    t.shut(a);
    t.arrive();
    t.rewrite('/list?q=newer');
    t.userForward();
    t.arrive();
    expect(t.address()).toBe('/list?q=newer');
  });

  test('a dialog opened before the entry is gone still gets one', () => {
    const t = setup();
    const a = t.dialog('a');
    t.show(a);
    t.shut(a);
    t.show(t.dialog('b'));
    t.arrive();
    expect(t.depth()).toBe(1);
    expect(t.open).toHaveLength(1);
  });

  test('a dialog that refuses to close stays, and keeps its entry', () => {
    const t = setup();
    t.show(t.dialog('busy', true));
    t.userBack();
    expect(t.open).toHaveLength(1);
    expect(t.depth()).toBe(1);
  });

  test('after a navigation, Back skips the entry left behind', () => {
    const t = setup();
    const a = t.dialog('a');
    t.show(a);
    t.navigate();
    t.shut(a);
    t.userBack();
    t.arrive();
    expect(t.depth()).toBe(0);
  });
});
