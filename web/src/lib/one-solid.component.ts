import { afterEach, expect, test } from 'vitest';

// One solid accent control per row or toolbar (#6851), outside the row bar the
// end-to-end spec counts: the details dialog's footer and the armed row's bot
// rebase. A browser test is the lowest layer that can see it, since the fill
// and the edge come from the cascade and the theme.
// https://primer.style/product/components/button/guidelines
// https://www.w3.org/TR/WCAG22/#non-text-contrast

const SCHEMES = ['light', 'dark'] as const;

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

function html(markup: string): HTMLElement {
  const el = document.body.appendChild(document.createElement('div'));
  el.innerHTML = markup;
  return el;
}

// Any CSS colour as sRGB bytes, color-mix() included.
function rgb(css: string): number[] {
  const ctx = document.createElement('canvas').getContext('2d', {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}

function token(name: string): number[] {
  const probe = html('<span></span>').firstElementChild as HTMLElement;
  probe.style.color = `var(${name})`;
  const value = rgb(getComputedStyle(probe).color);
  probe.parentElement?.remove();
  return value;
}

function ratio(a: number[], b: number[]): number {
  const lum = (c: number[]) => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

const fill = (el: Element) => rgb(getComputedStyle(el).backgroundColor);

for (const scheme of SCHEMES) {
  test(`a locked Retry that is outlined stays outlined in the dialog footer, ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const el = html(
      '<div class="details-actions">' +
        '<button type="button" class="row-action details-action-primary">Merge</button>' +
        '<span class="row-action-locked"><button type="button" class="row-action row-action-update row-action-outlined">Retry</button></span>' +
        '</div>',
    );
    const [merge, retry] = el.querySelectorAll('button');
    expect(fill(merge)).toEqual(token('--accent'));
    expect(fill(retry)).not.toEqual(token('--accent'));
  });

  test(`the armed row's bot rebase has an edge at 3:1, ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const button = html(
      '<div class="row"><button type="button" class="row-action row-action-secondary row-action-bot">Renovate: Rebase</button></div>',
    ).querySelector('button') as HTMLElement;
    const edge = rgb(getComputedStyle(button).borderTopColor);
    expect(ratio(edge, token('--surface'))).toBeGreaterThanOrEqual(3);
  });
}
