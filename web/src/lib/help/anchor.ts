// GitHub's anchor rule, on a heading's words once the markup is gone. Kept
// apart from docs.ts so a row can build a link without loading the renderer.
export const anchor = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '')
    .replace(/ /g, '-');
