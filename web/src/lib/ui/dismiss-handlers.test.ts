/// <reference types="bun" />
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { dismissArmedConfirm, dismissBotMenu } from './dismiss-handlers';

// What closes a menu or an armed step when the person does something else:
// a click away, or Escape. Bun has no DOM, so Element is a stand-in here.
class FakeElement {
  constructor(private readonly inSplit = false) {}
  closest(selector: string) {
    return selector === '.split-button' && this.inSplit ? this : null;
  }
}
let savedElement: unknown;
beforeAll(() => {
  savedElement = (globalThis as Record<string, unknown>).Element;
  (globalThis as Record<string, unknown>).Element = FakeElement;
});
afterAll(() => {
  (globalThis as Record<string, unknown>).Element = savedElement;
});

type Listener = (e: never) => void;
function fakeDoc() {
  const listeners: { type: string; capture: boolean; fn: Listener }[] = [];
  return {
    listeners,
    doc: {
      addEventListener: (type: string, fn: Listener, capture?: boolean) => {
        listeners.push({ type, capture: capture === true, fn });
      },
      removeEventListener: (type: string, fn: Listener, capture?: boolean) => {
        const i = listeners.findIndex(
          (l) =>
            l.type === type && l.fn === fn && l.capture === (capture === true),
        );
        if (i >= 0) listeners.splice(i, 1);
      },
    } as unknown as Document,
    fire(type: string, event: object) {
      for (const l of [...listeners]) if (l.type === type) l.fn(event as never);
    },
  };
}

function keyEvent(key: string) {
  const calls = { stopped: 0 };
  return {
    key,
    calls,
    stopImmediatePropagation: () => calls.stopped++,
  };
}

describe('dismissBotMenu', () => {
  function setup(open: boolean) {
    const d = fakeDoc();
    const closed: boolean[] = [];
    const stop = dismissBotMenu(d.doc, {
      isOpen: () => open,
      close: (focusToggle) => closed.push(focusToggle),
    });
    return { d, closed, stop };
  }

  test('a click outside the split button closes the menu, focus left alone', () => {
    const t = setup(true);
    t.d.fire('click', { target: new FakeElement(false) });
    expect(t.closed).toEqual([false]);
  });

  test('a click inside a split button leaves the menu open', () => {
    const t = setup(true);
    t.d.fire('click', { target: new FakeElement(true) });
    expect(t.closed).toEqual([]);
  });

  test('a click that is not on an element still closes it', () => {
    const t = setup(true);
    t.d.fire('click', { target: null });
    expect(t.closed).toEqual([false]);
  });

  test('a click with no menu open does nothing', () => {
    const t = setup(false);
    t.d.fire('click', { target: new FakeElement(false) });
    expect(t.closed).toEqual([]);
  });

  test('Escape closes it, returns focus to the toggle and stops other Escape handlers', () => {
    const t = setup(true);
    const e = keyEvent('Escape');
    t.d.fire('keydown', e);
    expect(t.closed).toEqual([true]);
    expect(e.calls.stopped).toBe(1);
  });

  test('another key does nothing', () => {
    const t = setup(true);
    const e = keyEvent('a');
    t.d.fire('keydown', e);
    expect(t.closed).toEqual([]);
    expect(e.calls.stopped).toBe(0);
  });

  test('Escape with no menu open is left to other handlers', () => {
    const t = setup(false);
    const e = keyEvent('Escape');
    t.d.fire('keydown', e);
    expect(t.closed).toEqual([]);
    expect(e.calls.stopped).toBe(0);
  });

  test('the returned function takes both listeners off', () => {
    const t = setup(true);
    expect(t.d.listeners).toHaveLength(2);
    t.stop();
    expect(t.d.listeners).toHaveLength(0);
  });
});

describe('dismissArmedConfirm', () => {
  function setup(opts: {
    armed?: string | null;
    inGroup?: boolean;
    guard?: boolean;
    modal?: boolean;
    escapeDisarms?: boolean;
  }) {
    const d = fakeDoc();
    const disarmed: [string, string | undefined][] = [];
    const timers: (() => void)[] = [];
    const stop = dismissArmedConfirm(d.doc, {
      armedKey: () => (opts.armed === undefined ? 'k' : opts.armed),
      guardActive: () => opts.guard === true,
      disarm: (reason, key) => {
        disarmed.push([reason, key]);
        return reason === 'escape' ? opts.escapeDisarms === true : true;
      },
      inArmedGroup: () => opts.inGroup === true,
      modalDialogOpen: () => opts.modal === true,
      defer: (fn) => timers.push(fn),
    });
    return { d, disarmed, timers, stop };
  }
  function click(detail = 1) {
    const c = { stopped: 0, prevented: 0 };
    return {
      target: {},
      detail,
      c,
      stopPropagation: () => c.stopped++,
      preventDefault: () => c.prevented++,
    };
  }

  test('watches clicks in the capture phase', () => {
    const t = setup({});
    expect(t.d.listeners.find((l) => l.type === 'click')?.capture).toBe(true);
  });

  test('a click outside the group disarms it after the click is dispatched', () => {
    const t = setup({});
    t.d.fire('click', click());
    expect(t.disarmed).toEqual([]);
    t.timers[0]();
    expect(t.disarmed).toEqual([['outside', 'k']]);
  });

  test('a click inside the group does nothing', () => {
    const t = setup({ inGroup: true });
    t.d.fire('click', click());
    expect(t.timers).toHaveLength(0);
  });

  test('a click with nothing armed does nothing', () => {
    const t = setup({ armed: null });
    t.d.fire('click', click());
    expect(t.timers).toHaveLength(0);
  });

  test('the second click of a double-click is swallowed, not a decision to leave (#1286)', () => {
    const t = setup({ guard: true });
    const e = click(2);
    t.d.fire('click', e);
    expect(e.c).toEqual({ stopped: 1, prevented: 1 });
    expect(t.timers).toHaveLength(0);
  });

  test('a first click inside the guard window still disarms', () => {
    const t = setup({ guard: true });
    const e = click(1);
    t.d.fire('click', e);
    expect(e.c).toEqual({ stopped: 0, prevented: 0 });
    expect(t.timers).toHaveLength(1);
  });

  test('a later click after the guard ended disarms', () => {
    const t = setup({ guard: false });
    t.d.fire('click', click(2));
    expect(t.timers).toHaveLength(1);
  });

  test('Escape ends the confirm and stops other Escape handlers', () => {
    const t = setup({ escapeDisarms: true });
    const e = keyEvent('Escape');
    t.d.fire('keydown', e);
    expect(t.disarmed).toEqual([['escape', undefined]]);
    expect(e.calls.stopped).toBe(1);
  });

  test('Escape that disarmed nothing is left to other handlers', () => {
    const t = setup({ escapeDisarms: false });
    const e = keyEvent('Escape');
    t.d.fire('keydown', e);
    expect(e.calls.stopped).toBe(0);
  });

  test('Escape in an open modal dialog is left to it', () => {
    const t = setup({ modal: true, escapeDisarms: true });
    t.d.fire('keydown', keyEvent('Escape'));
    expect(t.disarmed).toEqual([]);
  });

  test('another key does nothing', () => {
    const t = setup({ escapeDisarms: true });
    t.d.fire('keydown', keyEvent('a'));
    expect(t.disarmed).toEqual([]);
  });

  test('the returned function takes both listeners off', () => {
    const t = setup({});
    expect(t.d.listeners).toHaveLength(2);
    t.stop();
    expect(t.d.listeners).toHaveLength(0);
  });
});
