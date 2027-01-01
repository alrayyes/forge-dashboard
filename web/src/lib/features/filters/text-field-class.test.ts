import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The text fields of the filter areas all draw as .filter-field (#8332). The
// title search and the Target box are mounted in text-field.component.ts; the
// three below belong to pages a test can't mount, so this reads their markup.

const web = path.join(import.meta.dir, '../../../..');
const read = (file: string) => readFileSync(path.join(web, file), 'utf8');

const tag = (source: string, id: string) => {
  const at = source.indexOf(`id="${id}"`);
  const start = source.lastIndexOf('<input', at);
  return source.slice(start, source.indexOf('/>', at));
};

test('the Branches search is a filter field', () => {
  const page = read('src/routes/(app)/+page.svelte');
  expect(tag(page, 'mb-search')).toMatch(/class="[^"]*\bfilter-field\b/);
});

test('the Insights title box is a filter field', () => {
  const page = read('src/routes/(app)/insights/+page.svelte');
  expect(tag(page, 'insights-title-filter')).toMatch(
    /class="[^"]*\bfilter-field\b/,
  );
});

// The size, edge and hover come from the shared :where() and :is() filter
// rules (#8331), so a field that is missing from a list draws unstyled.
const listOf = (css: string, opener: string) => {
  const at = css.indexOf(opener);
  return css.slice(at, css.indexOf('{', css.indexOf(')', at)));
};

test('.filter-field is in the shared base and hover lists', () => {
  const css = read('src/style.css');
  expect(listOf(css, ':where(\n  .col-filter:not')).toContain('.filter-field');
  expect(listOf(css, ':is(\n  .col-filter:not')).toContain('.filter-field');
});

test('.filter-field keeps its phone text at 16px', () => {
  const css = read('src/style.css');
  const phone = css.slice(css.indexOf('Below 16px iOS Safari'));
  expect(phone.slice(0, phone.indexOf('}'))).toContain('.filter-field');
});

test('no page gives a filter field a size of its own', () => {
  const page = read('src/routes/(app)/+page.svelte');
  expect(page).not.toMatch(
    /\.mb-search\s*\{[^}]*(min-height|border-radius|font-size)/,
  );
});

test('the Target box draws no height, radius or font of its own', () => {
  const box = read('src/lib/features/audit-log/RepoCombobox.svelte');
  const input = box.slice(box.indexOf('  input {'), box.indexOf('  ul {'));
  expect(input).not.toMatch(/min-height|border-radius|font:|font-size/);
});
