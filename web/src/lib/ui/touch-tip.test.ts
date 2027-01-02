/// <reference types="bun" />
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test';

// A tooltip opened by touch stays up after the finger lifts and closes by
// itself four seconds after the last touch, at once on an outside tap, a
// scroll or Escape (#8308). Mouse and keyboard are not this helper's business.
// `bun test` has no DOM, so hosts, the document and the clock are small fakes.
// The CSS and per-family wiring are checked in tests/touch-tips.spec.ts.

type Handler = (event: Record<string, unknown>) => void;

class FakeHost {
  listeners = new Map<string, Handler[]>();
  addEventListener(type: string, fn: Handler) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener(type: string, fn: Handler) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((f) => f !== fn),
    );
  }
  contains(node: unknown) {
    return node === this;
  }
  fire(type: string, pointerType = 'touch') {
    for (const fn of this.listeners.get(type) ?? []) fn({ pointerType });
  }
}

const docListeners = new Map<string, Handler[]>();
const g = globalThis as unknown as { document?: unknown };
const saved = g.document;
// A fresh fake document per test: the module binds to the document it finds, so
// no listener or open tip from another test (or another file's fake document,
// in a random order) is left for this one.
const installDocument = () => {
  docListeners.clear();
  g.document = {
    addEventListener: (type: string, fn: Handler) => {
      docListeners.set(type, [...(docListeners.get(type) ?? []), fn]);
    },
    removeEventListener: (type: string, fn: Handler) => {
      docListeners.set(
        type,
        (docListeners.get(type) ?? []).filter((f) => f !== fn),
      );
    },
  };
};
const {
  TOUCH_TIP_MS,
  cssTouchTip,
  keepTipThroughScroll,
  resetTouchTips,
  tipTimer,
  touchTip,
} = await import('./touch-tip');

class FakeClock {
  now = 0;
  next = 1;
  pending = new Map<number, { at: number; fn: () => void }>();
  set = (fn: () => void, ms: number) => {
    const id = this.next++;
    this.pending.set(id, { at: this.now + ms, fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  };
  clear = (id: unknown) => {
    this.pending.delete(id as number);
  };
  advance(ms: number) {
    this.now += ms;
    for (const [id, t] of [...this.pending]) {
      if (t.at <= this.now) {
        this.pending.delete(id);
        t.fn();
      }
    }
  }
}

let clock: FakeClock;
beforeEach(() => {
  clock = new FakeClock();
  resetTouchTips();
  installDocument();
});
afterEach(() => {
  resetTouchTips();
});
afterAll(() => {
  g.document = saved;
});

const docFire = (type: string, event: Record<string, unknown>) => {
  for (const fn of docListeners.get(type) ?? []) fn(event);
};

function mount() {
  const host = new FakeHost();
  const calls: string[] = [];
  const destroy = touchTip(
    host as unknown as HTMLElement,
    { show: () => calls.push('show'), hide: () => calls.push('hide') },
    clock,
  );
  return { host, calls, destroy };
}

describe('tipTimer', () => {
  test('hides after the delay, and arming again restarts it', () => {
    let hidden = 0;
    const t = tipTimer(() => hidden++, TOUCH_TIP_MS, clock);
    t.arm();
    clock.advance(3999);
    t.arm();
    clock.advance(3999);
    expect(hidden).toBe(0);
    clock.advance(1);
    expect(hidden).toBe(1);
  });

  test('cancel stops it', () => {
    let hidden = 0;
    const t = tipTimer(() => hidden++, TOUCH_TIP_MS, clock);
    t.arm();
    t.cancel();
    clock.advance(10_000);
    expect(hidden).toBe(0);
  });

  test('the delay is four seconds', () => {
    expect(TOUCH_TIP_MS).toBe(4000);
  });
});

describe('touchTip', () => {
  test('a touch shows the tip and four seconds later it hides', () => {
    const { host, calls } = mount();
    host.fire('pointerover');
    expect(calls).toEqual(['show']);
    clock.advance(3999);
    expect(calls).toEqual(['show']);
    clock.advance(1);
    expect(calls).toEqual(['show', 'hide']);
  });

  test('pen counts as touch, a mouse does not', () => {
    const pen = mount();
    pen.host.fire('pointerover', 'pen');
    expect(pen.calls).toEqual(['show']);
    const mouse = mount();
    mouse.host.fire('pointerover', 'mouse');
    mouse.host.fire('pointerdown', 'mouse');
    expect(mouse.calls).toEqual([]);
  });

  test('lifting the finger or leaving the host does not hide it', () => {
    const { host, calls } = mount();
    host.fire('pointerdown');
    host.fire('pointerup');
    host.fire('pointerleave');
    expect(calls).toEqual(['show', 'show']);
    clock.advance(3999);
    expect(calls).not.toContain('hide');
  });

  test('another touch restarts the four seconds', () => {
    const { host, calls } = mount();
    host.fire('pointerover');
    clock.advance(3000);
    host.fire('pointermove');
    clock.advance(3000);
    expect(calls).not.toContain('hide');
    clock.advance(1000);
    expect(calls.at(-1)).toBe('hide');
  });

  test('a finger held down keeps it up, and the count starts at lift', () => {
    const { host, calls } = mount();
    host.fire('pointerdown');
    clock.advance(10_000);
    expect(calls).not.toContain('hide');
    host.fire('pointerup');
    clock.advance(3999);
    expect(calls).not.toContain('hide');
    clock.advance(1);
    expect(calls.at(-1)).toBe('hide');
  });

  test('a tap outside hides it at once', () => {
    const { host, calls } = mount();
    host.fire('pointerover');
    docFire('pointerdown', { target: {}, pointerType: 'touch' });
    expect(calls).toEqual(['show', 'hide']);
    clock.advance(10_000);
    expect(calls).toEqual(['show', 'hide']);
  });

  test('a tap on the host itself is not outside', () => {
    const { host, calls } = mount();
    host.fire('pointerover');
    docFire('pointerdown', { target: host });
    expect(calls).toEqual(['show']);
  });

  test('scroll hides it at once', () => {
    const { host, calls } = mount();
    host.fire('pointerover');
    docFire('scroll', {});
    expect(calls).toEqual(['show', 'hide']);
  });

  // The page scrolls itself to keep a pressed control still (#8554). Nothing
  // moved under the finger, so the tip stays until the host does move.
  test('a scroll that held the host still does not hide it', () => {
    const { host, calls } = mount();
    let top = 100;
    Object.assign(host, {
      getBoundingClientRect: () => ({ top, left: 10 }),
    });
    host.fire('pointerup');
    keepTipThroughScroll();
    docFire('scroll', {});
    expect(calls).toEqual(['show']);
    top = 60;
    docFire('scroll', {});
    expect(calls).toEqual(['show', 'hide']);
  });

  test('the next tip closes on any scroll again', () => {
    const { host, calls } = mount();
    Object.assign(host, {
      getBoundingClientRect: () => ({ top: 100, left: 10 }),
    });
    host.fire('pointerup');
    keepTipThroughScroll();
    docFire('pointerdown', { target: {} });
    host.fire('pointerup');
    docFire('scroll', {});
    expect(calls).toEqual(['show', 'hide', 'show', 'hide']);
  });

  test('Escape hides it and is consumed, other keys are not', () => {
    const { host, calls } = mount();
    host.fire('pointerover');
    let stopped = 0;
    const ev = (key: string) => ({
      key,
      preventDefault: () => stopped++,
      stopPropagation: () => stopped++,
    });
    docFire('keydown', ev('Enter'));
    expect(calls).toEqual(['show']);
    expect(stopped).toBe(0);
    docFire('keydown', ev('Escape'));
    expect(calls).toEqual(['show', 'hide']);
    expect(stopped).toBe(2);
  });

  test('Escape with nothing open is left to the page', () => {
    mount();
    let stopped = 0;
    docFire('keydown', {
      key: 'Escape',
      preventDefault: () => stopped++,
      stopPropagation: () => stopped++,
    });
    expect(stopped).toBe(0);
  });

  test('only one tip is open: touching a second closes the first', () => {
    const a = mount();
    const b = mount();
    a.host.fire('pointerover');
    b.host.fire('pointerover');
    expect(a.calls).toEqual(['show', 'hide']);
    expect(b.calls).toEqual(['show']);
  });

  test('destroy closes an open tip and stops listening', () => {
    const { host, calls, destroy } = mount();
    host.fire('pointerover');
    destroy();
    expect(calls).toEqual(['show', 'hide']);
    host.fire('pointerover');
    expect(calls).toEqual(['show', 'hide']);
  });

  test('document listeners are unbound again by the reset', () => {
    mount();
    resetTouchTips();
    expect(docListeners.get('pointerdown')?.length).toBe(0);
    expect(docListeners.get('scroll')?.length).toBe(0);
    expect(docListeners.get('keydown')?.length).toBe(0);
  });

  test('the last tip taken down unbinds the document listeners', () => {
    const a = mount();
    const b = mount();
    a.destroy();
    expect(docListeners.get('pointerdown')?.length).toBe(1);
    b.destroy();
    b.destroy();
    expect(docListeners.get('pointerdown')?.length).toBe(0);
    expect(docListeners.get('scroll')?.length).toBe(0);
    expect(docListeners.get('keydown')?.length).toBe(0);
  });

  test('taking one tip down twice does not unbind for the others', () => {
    const a = mount();
    const b = mount();
    a.destroy();
    a.destroy();
    for (const type of ['pointerdown', 'scroll', 'keydown']) {
      expect(docListeners.get(type)?.length).toBe(1);
    }
    b.destroy();
    for (const type of ['pointerdown', 'scroll', 'keydown']) {
      expect(docListeners.get(type)?.length).toBe(0);
    }
  });

  test('a tip from before the reset does not release a newer one', () => {
    const old = mount();
    resetTouchTips();
    mount();
    old.destroy();
    expect(docListeners.get('pointerdown')?.length).toBe(1);
  });

  test('a tip made after the last one went binds again', () => {
    mount().destroy();
    mount();
    expect(docListeners.get('pointerdown')?.length).toBe(1);
  });

  test('a new document gets its own listeners', () => {
    mount();
    installDocument();
    mount();
    expect(docListeners.get('pointerdown')?.length).toBe(1);
  });

  test('document listeners are bound once however many hosts mount', () => {
    mount();
    mount();
    expect(docListeners.get('pointerdown')?.length).toBe(1);
    expect(docListeners.get('scroll')?.length).toBe(1);
    expect(docListeners.get('keydown')?.length).toBe(1);
  });
});

// The CSS families: data-tip-touch shows the tip, and a tip the timer closes
// under a stuck :hover stays hidden only until the pointer and focus leave.
class CssHost extends FakeHost {
  attrs = new Set<string>();
  hovered = false;
  focused = false;
  isConnected = true;
  setAttribute(name: string) {
    this.attrs.add(name);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  matches() {
    return this.hovered || this.focused;
  }
}

describe('cssTouchTip', () => {
  const mountCss = () => {
    const host = new CssHost();
    const stop = cssTouchTip(host as unknown as HTMLElement, clock);
    return { host, stop };
  };

  test('a touch sets data-tip-touch and the timer removes it', () => {
    const { host } = mountCss();
    host.fire('pointerover');
    expect(host.hasAttribute('data-tip-touch')).toBe(true);
    clock.advance(TOUCH_TIP_MS);
    expect(host.hasAttribute('data-tip-touch')).toBe(false);
    expect(host.hasAttribute('data-tip-dismissed')).toBe(false);
  });

  test('a stuck :hover is dismissed, then freed once the pointer leaves', () => {
    const { host } = mountCss();
    host.fire('pointerover');
    host.hovered = true;
    clock.advance(TOUCH_TIP_MS);
    expect(host.hasAttribute('data-tip-dismissed')).toBe(true);
    host.hovered = false;
    host.fire('pointerleave', 'mouse');
    expect(host.hasAttribute('data-tip-dismissed')).toBe(false);
  });

  test('it stays dismissed while focus remains, and frees on focusout', async () => {
    const { host } = mountCss();
    host.fire('pointerover');
    host.hovered = true;
    host.focused = true;
    clock.advance(TOUCH_TIP_MS);
    host.hovered = false;
    host.fire('pointerleave', 'mouse');
    expect(host.hasAttribute('data-tip-dismissed')).toBe(true);
    host.focused = false;
    host.fire('focusout');
    await Promise.resolve();
    expect(host.hasAttribute('data-tip-dismissed')).toBe(false);
  });

  test('destroy removes every listener', () => {
    const { host, stop } = mountCss();
    stop();
    host.fire('pointerover');
    expect(host.hasAttribute('data-tip-touch')).toBe(false);
    for (const type of ['pointerleave', 'focusout']) {
      expect(host.listeners.get(type)).toEqual([]);
    }
  });

  test('a host removed from the page while open is forgotten', () => {
    const gone = mountCss();
    gone.host.fire('pointerover');
    gone.host.isConnected = false;
    const next = mountCss();
    next.host.fire('pointerover');
    expect(gone.host.hasAttribute('data-tip-touch')).toBe(false);
    expect(next.host.hasAttribute('data-tip-touch')).toBe(true);
  });
});
