/// <reference types="bun" />
import { expect, test } from 'bun:test';

// The last-resort page names its way home as ErrorPage does (#6176).
test('error.html says the home link goes to Main branches', async () => {
  const html = await Bun.file(new URL('./error.html', import.meta.url)).text();
  expect(html).toContain('<a href="/">Back to Main branches</a>');
});
