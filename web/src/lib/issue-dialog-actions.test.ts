import { afterEach, describe, expect, test } from 'bun:test';
import type { IssueActionsHost, StateItem } from './issue-dialog-actions';

const { createIssueActions } = await import('./issue-dialog-actions');

// The controller builds plain DOM nodes. This stand-in keeps just what it
// touches, so the state machine can be driven without a browser.
class FakeNode {
  children: FakeNode[] = [];
  listeners: Record<string, Array<() => void>> = {};
  attrs: Record<string, string> = {};
  className = '';
  textContent = '';
  id = '';
  type = '';
  value = '';
  rows = 0;
  htmlFor = '';
  readOnly = false;
  constructor(public tag: string) {}
  addEventListener(name: string, fn: () => void) {
    this.listeners[name] = [...(this.listeners[name] ?? []), fn];
  }
  setAttribute(name: string, value: string) {
    this.attrs[name] = value;
  }
  append(...nodes: FakeNode[]) {
    this.children.push(...nodes);
  }
  appendChild(node: FakeNode) {
    this.children.push(node);
  }
  focus() {}
  fire(name: string) {
    for (const fn of this.listeners[name] ?? []) fn();
  }
}

type Chrome = {
  stateMenu?: { label: string; items: StateItem[] } | null;
  actions: FakeNode[];
  option: FakeNode | null;
  feedback: FakeNode | null;
};

function walk(node: FakeNode, out: FakeNode[] = []): FakeNode[] {
  out.push(node);
  for (const child of node.children) walk(child, out);
  return out;
}

const original = {
  document: globalThis.document,
  fetch: globalThis.fetch,
};

let chrome: Chrome;
let posts: Array<{ path: string; body: Record<string, unknown> }>;
let answers: Record<string, number[]>;
let codes: Record<string, string>;
let said: string[];

function setup(over: Partial<IssueActionsHost> = {}) {
  chrome = { actions: [], option: null, feedback: null };
  posts = [];
  answers = {};
  codes = {};
  said = [];
  (globalThis as { document: unknown }).document = {
    createElement: (tag: string) => new FakeNode(tag),
    getElementById: () => null,
  };
  globalThis.fetch = ((path: string, init: { body: string }) => {
    const kind = path.split('/').pop() ?? '';
    posts.push({ path: kind, body: JSON.parse(init.body) });
    const status = answers[kind]?.shift() ?? 204;
    return Promise.resolve(
      new Response(
        status === 204
          ? null
          : JSON.stringify({
              code: codes[kind] ?? 'forge_error',
              message: 'Bad gateway.',
            }),
        { status },
      ),
    );
  }) as unknown as typeof fetch;
  const host: IssueActionsHost = {
    render: (c) => {
      chrome = c as unknown as Chrome;
    },
    showClosed: () => {},
    refresh: () => {},
    announce: (line) => said.push(line),
    forgeLock: () => null,
    rateLimitReason: () => 'limited',
    forgeLabel: (f) => f,
    ...over,
  };
  return createIssueActions(host);
}

const target = { forge: 'github', repo: 'a/b', number: 7 };

// A button of the footer, or an item of the state pill's menu as one.
function button(name: string): FakeNode {
  const item = chrome.stateMenu?.items.find((i) => i.label === name);
  if (item) {
    const made = new FakeNode('button');
    made.addEventListener('click', item.run);
    return made;
  }
  const nodes = chrome.actions.flatMap((n) => walk(n));
  const found = nodes.find((n) => n.tag === 'button' && n.textContent === name);
  if (!found) throw new Error(`no button "${name}"`);
  return found;
}

function field(): FakeNode {
  const found = walk(chrome.option as FakeNode).find(
    (n) => n.tag === 'textarea',
  );
  if (!found) throw new Error('no comment field');
  return found;
}

const menu = () => chrome.stateMenu?.items.map((i) => i.label) ?? null;

const settle = () => new Promise((r) => setTimeout(r, 0));

async function typeAndSend(text: string) {
  button('Close with a comment').fire('click');
  const f = field();
  f.value = text;
  f.fire('input');
  button('Comment and close').fire('click');
  await settle();
}

afterEach(() => {
  (globalThis as { document: unknown }).document = original.document;
  globalThis.fetch = original.fetch;
});

describe('Close with a comment', () => {
  test('posts the comment, then closes', async () => {
    const actions = setup();
    actions.open(target);
    await typeAndSend('Done.');

    expect(posts.map((p) => p.path)).toEqual(['comment', 'close']);
  });

  test('after a posted comment and a failed close, Escape and a new comment posts the new one', async () => {
    const actions = setup();
    answers.close = [502];
    actions.open(target);
    await typeAndSend('First.');
    expect(posts.map((p) => p.path)).toEqual(['comment', 'close']);

    expect(actions.escape()).toBe(true);
    await typeAndSend('Second.');

    expect(posts.map((p) => p.path)).toEqual([
      'comment',
      'close',
      'comment',
      'close',
    ]);
    expect(posts[2].body.body).toBe('Second.');
  });

  test('a read saying the issue is closed also forgets a comment that was posted', async () => {
    const actions = setup();
    answers.close = [502];
    actions.open(target);
    await typeAndSend('First.');

    actions.forgeState(true);
    const real = Date.now;
    Date.now = () => real() + 60_000;
    try {
      actions.forgeState(false);
    } finally {
      Date.now = real;
    }
    await typeAndSend('Second.');

    expect(posts.at(-2)?.path).toBe('comment');
    expect(posts.at(-2)?.body.body).toBe('Second.');
  });
});

describe('an issue of a repository the board does not track', () => {
  const stranger = { ...target, readOnly: true };

  test('open shows no actions, no field and no status', () => {
    const actions = setup();
    actions.open(stranger);

    expect(chrome.actions).toEqual([]);
    expect(chrome.option).toBeNull();
  });

  test('a read saying it is closed adds no Reopen button', () => {
    const actions = setup();
    actions.open(stranger);
    actions.forgeState(true);

    expect(chrome.actions).toEqual([]);
  });

  test('a read saying it is open adds no Close button', () => {
    const actions = setup();
    actions.open(stranger);
    actions.forgeState(true);
    actions.forgeState(false);

    expect(chrome.actions).toEqual([]);
    expect(menu()).toBeNull();
  });
});

describe('an issue the board does not list', () => {
  // A mention or a #N reference: it may be a closed issue or a pull request,
  // so nothing that writes is offered until a read says what it is (#5089).
  const unread = { ...target, unread: true };
  const names = () =>
    chrome.actions
      .flatMap((n) => walk(n))
      .filter((n) => n.tag === 'button')
      .map((n) => n.textContent);

  test('open offers no actions', () => {
    const actions = setup();
    actions.open(unread);

    expect(names()).toEqual([]);
  });

  test('a read saying it is open adds the close items', () => {
    const actions = setup();
    actions.open(unread);

    expect(actions.forgeState(false)).toBe(true);
    expect(menu()).toEqual(['Close issue', 'Close with a comment']);
  });

  test('each close item carries its icon, and Reopen the open circle', () => {
    const actions = setup();
    actions.open(unread);
    actions.forgeState(false);
    const icons = () =>
      Object.fromEntries(
        chrome.stateMenu?.items.map((i) => [i.label, i.icon]) ?? [],
      );

    expect(icons()).toEqual({
      'Close issue': 'check-circle',
      'Close with a comment': 'comment',
    });

    actions.closeReasons(true);
    expect(icons()).toEqual({
      'Close as completed': 'check-circle',
      'Close as not planned': 'not-planned',
      'Close with a comment': 'comment',
    });

    actions.forgeState(true);
    expect(icons()).toEqual({ 'Reopen issue': 'reopen' });
  });

  test('a read saying it is closed adds Reopen', () => {
    const actions = setup();
    actions.open(unread);
    actions.forgeState(true);

    expect(menu()).toEqual(['Reopen issue']);
  });

  test('of an untracked repository, a read adds nothing', () => {
    const actions = setup();
    actions.open({ ...unread, readOnly: true });
    actions.forgeState(false);

    expect(chrome.actions).toEqual([]);
  });
});

const buttons = () =>
  chrome.actions.flatMap((n) => walk(n)).filter((n) => n.tag === 'button');
const labels = () => buttons().map((n) => n.textContent);
const line = () => chrome.feedback?.textContent;

async function confirmClose() {
  button('Close issue').fire('click');
  await settle();
}

describe('the comment field', () => {
  test('a blank comment posts nothing and says so', async () => {
    const actions = setup();
    actions.open(target);
    await typeAndSend('   ');

    expect(posts).toEqual([]);
    expect(line()).toStartWith('Write a comment first');
    expect(labels()).toEqual(['Comment and close', 'Cancel']);
  });

  test('while sending, the field is read-only and only the disabled send stays', () => {
    const actions = setup();
    actions.open(target);
    button('Close with a comment').fire('click');
    field().value = 'Hi';
    field().fire('input');
    button('Comment and close').fire('click');

    expect(labels()).toEqual(['Closing…']);
    expect(buttons()[0].attrs['aria-disabled']).toBe('true');
    expect(field().readOnly).toBe(true);
  });

  test('a close without a comment in flight offers nothing', () => {
    const actions = setup();
    actions.open(target);
    button('Close issue').fire('click');

    expect(menu()).toBeNull();
    expect(labels()).toEqual([]);
  });
});

describe('a refused half', () => {
  test('a refused comment offers Retry comment with the field kept', async () => {
    const actions = setup();
    answers.comment = [502];
    actions.open(target);
    await typeAndSend('Hi');

    expect(line()).toBe(
      'Your comment was not posted. The issue is still open. Bad gateway.',
    );
    expect(labels()).toEqual(['Retry comment']);
    expect(field().value).toBe('Hi');

    button('Retry comment').fire('click');
    await settle();
    expect(posts.map((p) => p.path)).toEqual(['comment', 'comment', 'close']);
  });

  test('a refused close after a comment offers Retry close and no field', async () => {
    const actions = setup();
    answers.close = [502];
    actions.open(target);
    await typeAndSend('Hi');

    expect(line()).toBe(
      'Your comment was posted. The issue is still open. Bad gateway.',
    );
    expect(labels()).toEqual(['Retry close']);
    expect(chrome.option).toBeNull();

    button('Retry close').fire('click');
    await settle();
    expect(posts.map((p) => p.path)).toEqual(['comment', 'close', 'close']);
  });

  test('a refused close without a comment says it could not close', async () => {
    const actions = setup();
    answers.close = [502];
    actions.open(target);
    await confirmClose();

    expect(line()).toBe("Couldn't close the issue. Bad gateway.");
    expect(said.at(-1)).toBe(line() as string);
  });

  test('a refused reopen keeps the pill Closed and says why', async () => {
    const actions = setup();
    answers.reopen = [502];
    actions.open(target);
    await confirmClose();
    button('Reopen issue').fire('click');
    await settle();

    expect(labels()).toEqual(['×']);
    expect(said.at(-1)).toBe("Couldn't reopen #7: Bad gateway.");
    expect(menu()).toEqual(['Reopen issue']);
  });

  test('a settled answer gives its own sentence', async () => {
    const actions = setup();
    answers.close = [409];
    codes.close = 'already_closed';
    actions.open(target);
    await confirmClose();

    expect(line()).toBe("Couldn't close the issue. Already closed.");
  });
});

describe('a locked forge', () => {
  const note = () =>
    chrome.actions.find((n) => n.className === 'row-action-note')?.textContent;

  test('a permission refusal takes the menu away and says why', async () => {
    const actions = setup();
    answers.close = [403];
    codes.close = 'permission';
    actions.open(target);
    await confirmClose();

    expect(menu()).toBeNull();
    expect(note()).toBe('Bad gateway.');
    expect(chrome.feedback).toBeNull();
    expect(said.at(-1)).toBe("Couldn't change the issue: Bad gateway.");
  });

  test('a lock after a posted comment still says it was posted', async () => {
    const actions = setup();
    answers.close = [403];
    codes.close = 'permission';
    actions.open(target);
    await typeAndSend('Hi');

    expect(line()).toBe('Your comment was posted. The issue is still open.');
    expect(chrome.option).toBeNull();
    expect(menu()).toBeNull();
  });

  test('a rate limit uses the host sentence', async () => {
    const actions = setup();
    answers.close = [429];
    codes.close = 'rate_limited';
    actions.open(target);
    await confirmClose();

    expect(note()).toBe('limited');
  });

  test('a permission lock from the snapshot leaves no menu from the start', () => {
    const actions = setup({
      forgeLock: () => ({ code: 'permission', reason: 'No scope.' }),
    });
    actions.open(target);

    expect(menu()).toBeNull();
    expect(note()).toBe('No scope.');
  });

  test('a snapshot lock leaves Reopen of a closed issue open', () => {
    const actions = setup({
      forgeLock: () => ({ code: 'permission', reason: 'No scope.' }),
    });
    actions.open(target);
    actions.forgeState(true);

    expect(menu()).toEqual(['Reopen issue']);
  });

  test('a refused reopen for permission takes Reopen away', async () => {
    const actions = setup();
    answers.reopen = [403];
    codes.reopen = 'permission';
    actions.open(target);
    await confirmClose();
    button('Reopen issue').fire('click');
    await settle();

    expect(menu()).toBeNull();
    expect(note()).toBe('Bad gateway.');
  });
});

describe('what a read says after our own close', () => {
  test('an open answer right after is not believed, a later one is', async () => {
    const actions = setup();
    actions.open(target);
    await confirmClose();

    expect(actions.forgeState(false)).toBe(false);
    expect(menu()).toEqual(['Reopen issue']);

    const real = Date.now;
    Date.now = () => real() + 60_000;
    try {
      expect(actions.forgeState(false)).toBe(true);
    } finally {
      Date.now = real;
    }
    expect(menu()).toEqual(['Close issue', 'Close with a comment']);
    expect(labels()).toEqual([]);
  });

  test('a reopen goes back to the close items', async () => {
    const actions = setup();
    actions.open(target);
    await confirmClose();
    button('Reopen issue').fire('click');
    expect(menu()).toBeNull();
    await settle();

    expect(menu()).toEqual(['Close issue', 'Close with a comment']);
    expect(said.at(-1)).toBe('a/b#7: Reopened.');
  });

  test('an answer after the dialog closed changes nothing', async () => {
    const actions = setup();
    actions.open(target);
    button('Close issue').fire('click');
    actions.dispose();
    await settle();

    expect(said).toHaveLength(0);
  });
});

describe('the state pill menu', () => {
  test('an open issue offers Close and Close with a comment, and no footer buttons', () => {
    const actions = setup();
    actions.open(target);

    expect(chrome.stateMenu?.label).toBe('Open');
    expect(menu()).toEqual(['Close issue', 'Close with a comment']);
    expect(chrome.actions).toEqual([]);
  });

  test('Close closes at once', async () => {
    const actions = setup();
    actions.open(target);
    button('Close issue').fire('click');
    await settle();

    expect(posts).toEqual([
      { path: 'close', body: { forge: 'github', fullName: 'a/b', number: 7 } },
    ]);
  });

  test('where a reason can be recorded, both are offered and sent', async () => {
    const actions = setup();
    actions.open(target);
    actions.closeReasons(true);
    expect(menu()).toEqual([
      'Close as completed',
      'Close as not planned',
      'Close with a comment',
    ]);

    button('Close as not planned').fire('click');
    await settle();

    expect(posts[0].body.reason).toBe('not_planned');
  });

  test('a closed issue offers Reopen, and the snackbar Undo reopens it', async () => {
    const actions = setup();
    actions.open(target);
    button('Close issue').fire('click');
    await settle();
    expect(chrome.stateMenu?.label).toBe('Closed');
    expect(menu()).toEqual(['Reopen issue']);

    button('Undo').fire('click');
    await settle();

    expect(posts.map((p) => p.path)).toEqual(['close', 'reopen']);
  });

  test('the snackbar stays until its × is pressed', async () => {
    const actions = setup();
    actions.open(target);
    button('Close issue').fire('click');
    await settle();
    actions.forgeState(true);
    expect(labels()).toContain('Undo');

    button('×').fire('click');

    expect(labels()).toEqual([]);
  });

  test('a refused reopen says which issue and why', async () => {
    const actions = setup();
    answers.reopen = [502];
    actions.open(target);
    button('Close issue').fire('click');
    await settle();
    button('Reopen issue').fire('click');
    await settle();

    expect(said.at(-1)).toBe("Couldn't reopen #7: Bad gateway.");
  });

  test('a lock leaves the pill without a menu', () => {
    const actions = setup({
      forgeLock: () => ({ code: 'permission', reason: 'No scope.' }),
    });
    actions.open(target);

    expect(chrome.stateMenu).toBeNull();
  });
});
