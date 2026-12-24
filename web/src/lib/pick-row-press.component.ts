import { afterEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import {
  AUTHOR_CONFIG,
  mountLabelFilter,
  mountPickFilter,
  type PickChoice,
  REPO_CONFIG,
} from './label-filter.js';

// The owner's report on #4093 after #4095: pressing a pick row's name, picture
// or the empty space beside it must tick it, in every pick filter (repo,
// author, label). These press at coordinates, as a hand does: a mouse click on
// a desktop, a touch tap on a phone. The tap is the case #4095 missed: a touch
// moves focus after pointerup, so a pointer-held flag was already clear when
// the sheet took focus and the panel closed under the finger. The pages only
// mount these controls (pick-filters.test.ts), so the press is proved here.

const sizes = [
  { name: 'desktop', width: 1280, height: 800, touch: false },
  { name: 'phone 390', width: 390, height: 844, touch: true },
  { name: 'phone 360', width: 360, height: 740, touch: true },
] as const;

type Kind = 'repo' | 'author' | 'label';
const kinds: { which: Kind; first: string }[] = [
  { which: 'repo', first: 'alrayyes/app' },
  { which: 'author', first: 'alice' },
  { which: 'label', first: 'bug' },
];

const hosts: { host: HTMLElement; destroy: () => void }[] = [];

function draw(which: Kind, phone: boolean) {
  // On a phone the panel sits in the Filters sheet, a modal dialog; on a
  // desktop it hangs from the filter bar.
  const sheet = document.body.appendChild(
    document.createElement(phone ? 'dialog' : 'div'),
  );
  if (phone) {
    sheet.className = 'filter-sheet';
    const body = sheet.appendChild(document.createElement('div'));
    body.className = 'filter-sheet-body';
  }
  const host = (phone ? sheet.firstElementChild : sheet)?.appendChild(
    document.createElement('div'),
  ) as HTMLElement;
  host.id = `shared-${which}-filter`;
  let now: string[] = [];
  let render: (picked: string[]) => void = () => {};
  const onChange = (next: string[]) => {
    now = next;
    render(now);
  };
  if (which === 'label') {
    const control = mountLabelFilter(host, onChange);
    render = (picked) => control.render(['bug', 'docs'], picked);
    hosts.push({ host: sheet, destroy: () => control.destroy() });
  } else {
    const names =
      which === 'repo'
        ? ['alrayyes/app', 'alrayyes/lib', 'alrayyes/web']
        : ['alice', 'bob'];
    const choices: PickChoice[] = names.map((text) => ({
      value: text,
      text,
      forge: 'github',
      imageKind: which === 'repo' ? 'logo' : 'avatar',
    }));
    const control = mountPickFilter(
      host,
      which === 'repo' ? REPO_CONFIG : AUTHOR_CONFIG,
      onChange,
    );
    render = (picked) => control.render(choices, picked);
    hosts.push({ host: sheet, destroy: () => control.destroy() });
  }
  render([]);
  if (phone) (sheet as HTMLDialogElement).showModal();
  const button = host.querySelector<HTMLButtonElement>(
    '.label-filter-button',
  ) as HTMLButtonElement;
  button.click();
  return { host, button };
}

afterEach(() => {
  for (const { host, destroy } of hosts.splice(0)) {
    destroy();
    host.remove();
  }
});

function rect(el: Element) {
  const b = el.getBoundingClientRect();
  if (!b.width || !b.height) throw new Error('not laid out');
  return b;
}

// Resolves once the row has stopped moving: the panel opens with a short
// animation, and a resized window settles a frame or two later.
async function settled(el: Element) {
  let last = '';
  for (let i = 0; i < 100; i++) {
    const now = JSON.stringify(el.getBoundingClientRect());
    if (now === last) return;
    last = now;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error('the row never stopped moving');
}

// The test page sits in a scaled frame; Input events take top-level pixels.
function topLevel(x: number, y: number) {
  const frame = window.frameElement?.getBoundingClientRect();
  if (!frame) return { x, y };
  const scale = frame.width / window.innerWidth;
  return { x: frame.left + x * scale, y: frame.top + y * scale };
}

async function press(x: number, y: number, touch: boolean) {
  const at = topLevel(x, y);
  const client = cdp();
  if (touch) {
    const points = [{ x: at.x, y: at.y, id: 1 }];
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: points,
    });
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  } else {
    for (const type of ['mousePressed', 'mouseReleased'] as const)
      await client.send('Input.dispatchMouseEvent', {
        type,
        x: at.x,
        y: at.y,
        button: 'left',
        buttons: type === 'mousePressed' ? 1 : 0,
        clickCount: 1,
      });
  }
}

for (const size of sizes) {
  for (const kind of kinds) {
    // Label rows carry no picture, so there is no image to press.
    const spots = [
      'name',
      ...(kind.which === 'label' ? [] : ['image']),
      'space-right',
      'row-left-edge',
    ];
    for (const spot of spots) {
      test(`${kind.which} row, ${size.name}: a real ${size.touch ? 'tap' : 'click'} on the ${spot} ticks it`, async () => {
        await page.viewport(size.width, size.height);
        await cdp().send('Emulation.setTouchEmulationEnabled', {
          enabled: size.touch,
          maxTouchPoints: 5,
        });
        const { host, button } = draw(kind.which, size.touch);
        const row = [
          ...host.querySelectorAll<HTMLElement>('.label-filter-option'),
        ].find((r) => r.textContent?.includes(kind.first)) as HTMLElement;
        await settled(row);
        const r = rect(row);
        let x = r.x + 2;
        const y = r.y + r.height / 2;
        if (spot === 'name') {
          const n = rect(row.querySelector('.pick-name') as Element);
          x = n.x + n.width / 2;
        }
        if (spot === 'image') {
          const i = rect(row.querySelector('.pick-image') as Element);
          x = i.x + i.width / 2;
        }
        if (spot === 'space-right') x = r.x + r.width - 6;
        const input = row.querySelector('input') as HTMLInputElement;
        await press(x, y, size.touch);
        await expect.poll(() => input.checked, { timeout: 2000 }).toBe(true);
        // The panel stays open, and the pick is applied: the button no longer
        // reads "All ...".
        expect(button.getAttribute('aria-expanded')).toBe('true');
        expect(button.textContent).not.toMatch(/^All /);
      });
    }
  }
}

for (const kind of kinds) {
  test(`${kind.which} row: Space on the focused row ticks it`, async () => {
    await page.viewport(1280, 800);
    const { host } = draw(kind.which, false);
    const row = [
      ...host.querySelectorAll<HTMLElement>('.label-filter-option'),
    ].find((r) => r.textContent?.includes(kind.first)) as HTMLElement;
    const input = row.querySelector('input') as HTMLInputElement;
    input.focus();
    await userEvent.keyboard(' ');
    await expect.poll(() => input.checked, { timeout: 2000 }).toBe(true);
  });
}

// The tests above leave touch emulation on. The shared setup turns it off
// before each test, or a later file would lose (hover: hover) (#8413).
test('a test after a tap sees a pointer that can hover', () => {
  expect(matchMedia('(hover: hover)').matches).toBe(true);
});
