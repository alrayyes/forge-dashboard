/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { fastest } from './cpu-time';
import { renderMarkdown } from './markdown';
import { repoUrlOf } from './repo-url';

// A wall-clock budget fails on a loaded machine, so the CPU time of an input
// that opens comments and never closes them is compared with that of the same
// input with each comment closed. A faster or slower machine moves both alike;
// a render that goes quadratic on the unclosed ones does not.
const MAX_SLOWDOWN = 20;

function openerInputs(n: number) {
  const pair = (open: string, close: string) => ({
    hostile: open.repeat(n),
    baseline: close.repeat(n),
  });
  return [
    pair(`<!-- ${'x'.repeat(100)}\n\n`, `<!-- ${'x'.repeat(100)} -->\n\n`),
    pair('<!-- x\n', '<!-- x -->\n'),
    pair('a <!-- b ', 'a <!-- b --> '),
  ];
}

async function slowdown(
  render: (src: string) => Promise<string>,
  hostile: string,
  baseline: string,
) {
  return (
    (await fastest(() => render(hostile), 3)) /
    Math.max(await fastest(() => render(baseline), 3), 1)
  );
}

// https://github.com/alrayyes/forge-dashboard/issues/1655
// GFM task list items: https://github.github.com/gfm/#task-list-items-extension-
describe('task list items', () => {
  test('render as read-only checkboxes named by their text', async () => {
    const html = await renderMarkdown('- [x] done\n- [ ] open\n');
    expect(html).toContain(
      '<li class="task-list-item"><label class="task"><input type="checkbox" disabled checked> done</label></li>',
    );
    expect(html).toContain(
      '<li class="task-list-item"><label class="task"><input type="checkbox" disabled> open</label></li>',
    );
    expect(html).not.toContain('[x]');
    expect(html).not.toContain('[ ]');
  });

  test('also work in a loose list and accept an uppercase X', async () => {
    const html = await renderMarkdown('- [X] one\n\n- [ ] two\n');
    expect(html.match(/<input /g)).toHaveLength(2);
    expect(html).toContain('checked');
  });

  test('keep the item text escaped and links intact', async () => {
    const html = await renderMarkdown(
      '- [x] <b>bold</b> see [docs](https://example.org/d)\n',
    );
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
    expect(html).toContain('href="https://example.org/d"');
  });

  test('leave [x] in code, link labels and mid-sentence untouched', async () => {
    for (const src of [
      '- `[x]` code\n',
      '- [[x]](https://example.org) label\n',
      '- tick [x] here\n',
      'plain [x] paragraph\n',
      '[x] not a list\n',
      '- [x]no space\n',
      '- [x]\n',
    ]) {
      const html = await renderMarkdown(src);
      expect(html).not.toContain('<input');
      expect(html).toContain('[x]');
    }
  });
});

// https://github.com/alrayyes/forge-dashboard/issues/1995
// GitHub turns :name: into an emoji:
// https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#using-emojis
describe('emoji shortcodes', () => {
  test('render as Unicode characters', async () => {
    const html = await renderMarkdown(
      ':robot: :tada: :bug: :warning: :white_check_mark:',
    );
    expect(html).toContain('🤖');
    expect(html).toContain('🎉');
    expect(html).toContain('🐛');
    expect(html).toContain('⚠');
    expect(html).toContain('✅');
    expect(html).not.toContain(':robot:');
  });

  test('draw the release pull request opening line', async () => {
    const html = await renderMarkdown(
      ':robot: I have created a release *beep* *boop*',
    );
    expect(html).toContain('🤖 I have created a release');
    expect(html).toContain('<em>beep</em>');
  });

  test('leave unknown codes and clock times as written', async () => {
    for (const src of [':not_an_emoji:', 'at 10:30:45 today', 'a:zzzz:c']) {
      const html = await renderMarkdown(src);
      expect(html).toContain(src);
    }
  });

  test('leave codes in code spans and code blocks alone', async () => {
    const span = await renderMarkdown('use `:robot:` here');
    expect(span).toContain('<code>:robot:</code>');
    const block = await renderMarkdown('```\n:robot:\n```');
    expect(block).toContain(':robot:');
    expect(block).not.toContain('🤖');
  });

  test('output Unicode only, never an image', async () => {
    const html = await renderMarkdown(':robot: :tada:');
    expect(html).not.toContain('<img');
  });

  test('leave emoticons as typed', async () => {
    for (const src of [':) hello', 'ok :-( maybe', 'what :P ever']) {
      const html = await renderMarkdown(src);
      expect(html).toContain(src.split(' ')[0]);
      expect(html).not.toMatch(/😃|😊|😞|😛|🙂|😦/u);
    }
  });
});

// Ticket and pull request references in running text become links to the
// item on the same forge, the way GitHub autolinks them:
// https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/autolinked-references-and-urls
describe('ticket references', () => {
  const repoUrl = 'https://github.com/alrayyes/forge-dashboard';

  test('link #N to the item in the same repository', async () => {
    const html = await renderMarkdown('Closes #1859 today', { repoUrl });
    expect(html).toContain(
      'Closes <a href="https://github.com/alrayyes/forge-dashboard/issues/1859" target="_blank" rel="noopener noreferrer">#1859<span class="sr-only"> (opens on the forge in a new tab)</span></a> today',
    );
  });

  test('link owner/repo#N against the same forge host', async () => {
    const html = await renderMarkdown('See other/repo#12.', { repoUrl });
    expect(html).toContain(
      '<a href="https://github.com/other/repo/issues/12" target="_blank" rel="noopener noreferrer">other/repo#12<span class="sr-only"> (opens on the forge in a new tab)</span></a>.',
    );
  });

  test('build Forgejo links from the Forgejo host', async () => {
    const html = await renderMarkdown('Fixes #7', {
      repoUrl: 'https://git.example.org/me/app',
    });
    expect(html).toContain('href="https://git.example.org/me/app/issues/7"');
  });

  test('leave references as text without a repository address', async () => {
    const html = await renderMarkdown('Closes #1859');
    expect(html).toBe('<p>Closes #1859</p>\n');
  });

  test('leave code, words, fragments and existing links alone', async () => {
    for (const src of [
      'use `#123` here',
      '```\n#123\n```',
      'abc#12 and abc/def/ghi#12',
      'a [fragment](#12) and https://example.org/page#12',
      '[Closes #12](https://example.org/x)',
      '&#123;',
    ]) {
      const html = await renderMarkdown(src, { repoUrl });
      expect(html).not.toContain(`${repoUrl}/issues/`);
      expect(html).not.toContain('/issues/12"');
    }
  });

  test('read owner/repo#N as a repository, but not a fraction or a mention', async () => {
    const link = await renderMarkdown('see and/or#3', { repoUrl });
    expect(link).toContain('href="https://github.com/and/or/issues/3"');
    for (const src of ['1/2#3', '@user/team#5']) {
      const html = await renderMarkdown(src, { repoUrl });
      expect(html).not.toContain('<a ');
    }
  });

  test('link a Forgejo owner with an underscore or a dot', async () => {
    for (const [src, owner] of [
      ['see my_org/repo#3', 'my_org/repo'],
      ['see a.b/repo#3', 'a.b/repo'],
    ]) {
      const html = await renderMarkdown(src, { repoUrl });
      expect(html).toContain(`href="https://github.com/${owner}/issues/3"`);
    }
  });

  test('leave a reference that continues into a word as text', async () => {
    const html = await renderMarkdown('#12abc', { repoUrl });
    expect(html).not.toContain('<a ');
  });
});

// There is no item 0 on either forge. The text `#0` is the same address as
// `/issues/0`, which stays a forge link, so it is not a reference: it reads as
// plain text, with or without the dashboard.
describe('item 0 in text', () => {
  const repoUrl = 'https://github.com/alrayyes/forge-dashboard';
  const references = { forge: 'github', tracked: () => true };

  test.each(['#0', '#00', 'owner/repo#0', 'owner/repo#00'])(
    'leave %s as plain text',
    async (ref) => {
      for (const opts of [{ repoUrl }, { repoUrl, references }]) {
        const html = await renderMarkdown(`See ${ref} here`, opts);
        expect(html, ref).toContain(`See ${ref} here`);
        expect(html, ref).not.toContain('<a ');
        expect(html, ref).not.toContain('data-ref-');
      }
    },
  );

  // Text and link forms of one address behave one way: a leading zero is read
  // as the number it names (`#05` is item 5, like `/issues/05`).
  test('read a number that only starts with zero as the item it names', async () => {
    const html = await renderMarkdown('See #05', { repoUrl, references });
    expect(html).toContain('data-ref-number="5"');
    expect(html).toContain('/forge-dashboard/5"');
    expect(html).toContain(
      'data-ref-url="https://github.com/alrayyes/forge-dashboard/issues/5"',
    );
    expect(html).toContain('>#05</a>');
  });

  test('link item 1, the lowest item', async () => {
    const html = await renderMarkdown('See #1', { repoUrl, references });
    expect(html).toContain('data-ref-number="1"');
    expect(html).toContain('>#1</a>');
  });

  // Same 1 to 9 digit cap as the link form (ITEM_ADDRESS).
  test.each(['#123456789', 'stranger/elsewhere#123456789'])(
    'link %s, nine digits',
    async (ref) => {
      const html = await renderMarkdown(`See ${ref} here`, {
        repoUrl,
        references,
      });
      expect(html).toContain('data-ref-number="123456789"');
      expect(html).toContain(`>${ref}</a>`);
    },
  );

  test.each([
    '#1234567890',
    '#12345678901234567890',
    'stranger/elsewhere#1234567890',
    'alrayyes/forge-dashboard#12345678901234567890',
  ])('leave %s, ten or more digits, as plain text', async (ref) => {
    for (const opts of [{ repoUrl }, { repoUrl, references }]) {
      const html = await renderMarkdown(`See ${ref} here`, opts);
      expect(html, ref).toContain(`See ${ref} here`);
      expect(html, ref).not.toContain('<a ');
      expect(html, ref).not.toContain('data-ref-');
    }
  });
});

// https://github.com/alrayyes/forge-dashboard/issues/3744
// A reference to a repository the dashboard tracks opens that item's dialog
// in place: it keeps a real link (the dashboard's own address, so a middle
// click and copy-link work) and carries the repository and number for the
// dialog host. One it does not track is a forge link, marked as external.
describe('ticket references the dashboard tracks', () => {
  const repoUrl = 'https://github.com/alrayyes/forge-dashboard';
  const references = {
    forge: 'github',
    tracked: (repo: string) => repo !== 'stranger/elsewhere',
  };

  test('point #N at the dashboard, not the forge', async () => {
    const html = await renderMarkdown('Closes #12', { repoUrl, references });
    expect(html).toContain(
      '<a href="/issues.html?issue=github/alrayyes/forge-dashboard/12" data-ref-repo="alrayyes/forge-dashboard" data-ref-number="12" data-ref-url="https://github.com/alrayyes/forge-dashboard/issues/12">#12</a>',
    );
    expect(html).not.toContain('target=');
  });

  test('point owner/repo#N at the dashboard for a tracked repository', async () => {
    const html = await renderMarkdown('See other/repo#3.', {
      repoUrl,
      references,
    });
    expect(html).toContain('href="/issues.html?issue=github/other/repo/3"');
    expect(html).toContain('data-ref-repo="other/repo"');
    expect(html).not.toContain('target=');
  });

  test('read a leading zero on an untracked repository as the item it names', async () => {
    const html = await renderMarkdown('See stranger/elsewhere#05', {
      repoUrl,
      references,
    });
    expect(html).toContain('data-ref-number="5"');
    expect(html).toContain(
      'data-ref-url="https://github.com/stranger/elsewhere/issues/5"',
    );
    expect(html).toContain(
      'href="https://github.com/stranger/elsewhere/issues/5"',
    );
    expect(html).toContain('>stranger/elsewhere#05<');
  });
  test('link an untracked repository to the forge, named as external', async () => {
    const html = await renderMarkdown('See stranger/elsewhere#9', {
      repoUrl,
      references,
    });
    expect(html).toContain(
      '<a href="https://github.com/stranger/elsewhere/issues/9" data-ref-repo="stranger/elsewhere" data-ref-number="9" data-ref-url="https://github.com/stranger/elsewhere/issues/9" data-ref-untracked="" target="_blank" rel="noopener noreferrer">stranger/elsewhere#9<span class="sr-only"> (opens on the forge in a new tab)</span></a>',
    );
  });

  test('read a Forgejo repository from the item address', async () => {
    const html = await renderMarkdown('Fixes #7', {
      repoUrl: 'https://git.example.org/me/app',
      references: { forge: 'forgejo', tracked: () => true },
    });
    expect(html).toContain('href="/issues.html?issue=forgejo/me/app/7"');
    expect(html).toContain(
      'data-ref-url="https://git.example.org/me/app/issues/7"',
    );
  });
});

// https://github.com/alrayyes/forge-dashboard/issues/4230
// A full item address in a body, bare or as a Markdown link target, is the
// same reference as `#N`: it opens the dialog when the repository is tracked.
describe('item addresses in a body the dashboard tracks', () => {
  const repoUrl = 'https://github.com/alrayyes/forge-dashboard';
  const references = {
    forge: 'github',
    tracked: (repo: string) => repo !== 'stranger/elsewhere',
  };
  const opts = { repoUrl, references };

  test('open a bare issue address of another tracked repository in place', async () => {
    const url =
      'https://github.com/alrayyes/forge-dashboard-sdk-php/issues/529';
    const html = await renderMarkdown(`Fixed in ${url}\n`, opts);
    expect(html).toContain(
      `<a href="/issues.html?issue=github/alrayyes/forge-dashboard-sdk-php/529" data-ref-repo="alrayyes/forge-dashboard-sdk-php" data-ref-number="529" data-ref-url="${url}">${url}</a>`,
    );
    expect(html).not.toContain('target=');
  });

  test('open a Markdown link to a pull request in place, keeping its text', async () => {
    const html = await renderMarkdown(
      '[the fix](https://github.com/o/r/pull/12)',
      opts,
    );
    expect(html).toContain('href="/issues.html?issue=github/o/r/12"');
    expect(html).toContain('data-ref-number="12"');
    expect(html).toContain('>the fix</a>');
    expect(html).not.toContain('target=');
  });

  test('leave a number too long to be an item as a forge link', async () => {
    const html = await renderMarkdown(
      '[t](https://github.com/o/r/issues/1234567890)',
      opts,
    );
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain('data-ref-');
  });

  test('read a Forgejo /pulls/N address', async () => {
    const html = await renderMarkdown(
      '[x](https://git.example.org/me/app/pulls/3)',
      {
        repoUrl: 'https://git.example.org/me/app',
        references: { forge: 'forgejo', tracked: () => true },
      },
    );
    expect(html).toContain('href="/issues.html?issue=forgejo/me/app/3"');
    expect(html).not.toContain('target=');
  });

  test('works for a third forge id', async () => {
    const html = await renderMarkdown(
      '[x](https://code.example.net/me/app/issues/4)',
      {
        repoUrl: 'https://code.example.net/me/app',
        references: { forge: 'gitea', tracked: () => true },
      },
    );
    expect(html).toContain('href="/issues.html?issue=gitea/me/app/4"');
  });

  // https://github.com/alrayyes/forge-dashboard/issues/4250
  test('say an untracked repository item address opens on the forge, bare or linked', async () => {
    const note =
      '<span class="sr-only"> (opens on the forge in a new tab)</span>';
    const url = 'https://github.com/stranger/elsewhere/pull/9';
    const bare = await renderMarkdown(`See ${url}\n`, opts);
    expect(bare).toContain(`>${url}${note}</a>`);
    const linked = await renderMarkdown(`[the fix](${url})`, opts);
    expect(linked).toContain(`>the fix${note}</a>`);
    expect(linked.match(/opens on the forge/g)).toHaveLength(1);
  });

  // https://github.com/alrayyes/forge-dashboard/issues/4269
  test('mark an untracked repository item address so a click can try the dialog first', async () => {
    const url = 'https://github.com/stranger/elsewhere/pull/9';
    const linked = await renderMarkdown(`[the fix](${url})`, opts);
    expect(linked).toContain('data-ref-repo="stranger/elsewhere"');
    expect(linked).toContain('data-ref-number="9"');
    expect(linked).toContain(`data-ref-url="${url}"`);
    expect(linked).toContain('data-ref-untracked=""');
    expect(linked).toContain('target="_blank"');
    const bare = await renderMarkdown(`See ${url}\n`, opts);
    expect(bare).toContain('data-ref-untracked=""');
  });

  test('do not add the note to a link that is not an item of this forge', async () => {
    for (const url of [
      'https://github.com/o/r/issues/1#issuecomment-5',
      'https://github.com/o/r/commit/abc1234',
      'https://example.org/stranger/elsewhere/pull/1',
    ]) {
      const html = await renderMarkdown(`[t](${url})`, opts);
      expect(html, url).not.toContain('opens on the forge');
    }
  });

  // Both forges resolve /issues/05 to item 5 (GitHub redirects, Forgejo
  // serves it), so it is the same reference as /issues/5.
  test('read a leading-zero item number as the item it names', async () => {
    const html = await renderMarkdown(
      '[t](https://github.com/o/r/issues/05)',
      opts,
    );
    expect(html).toContain('href="/issues.html?issue=github/o/r/5"');
    expect(html).toContain('data-ref-number="5"');
    expect(html).toContain('data-ref-url="https://github.com/o/r/issues/5"');
    expect(html).not.toContain('target=');
  });

  test('read a leading-zero pull request number as the item it names', async () => {
    const html = await renderMarkdown(
      '[t](https://github.com/o/r/pull/05)',
      opts,
    );
    expect(html).toContain('href="/issues.html?issue=github/o/r/5"');
    expect(html).toContain('data-ref-number="5"');
    expect(html).toContain('data-ref-url="https://github.com/o/r/issues/5"');
    expect(html).not.toContain('target=');
  });

  test('send a leading-zero number on an untracked repository to the forge, saying so', async () => {
    const url = 'https://github.com/stranger/elsewhere/issues/05';
    const html = await renderMarkdown(`[t](${url})`, opts);
    expect(html).toContain(`href="${url}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('opens on the forge');
    expect(html).toContain('data-ref-number="5"');
    expect(html).toContain('data-ref-untracked=""');
  });

  // There is no item 0 on either forge, so a zero number is not a reference:
  // the link stays a plain forge link instead of opening an empty dialog.
  test.each(['0', '00'])('leave item number %s as a forge link', async (n) => {
    for (const kind of ['issues', 'pull']) {
      const url = `https://github.com/o/r/${kind}/${n}`;
      const html = await renderMarkdown(`[t](${url})`, opts);
      expect(html, url).toContain(`href="${url}"`);
      expect(html, url).toContain('target="_blank"');
      expect(html, url).not.toContain('data-ref-');
      expect(html, url).not.toContain('opens on the forge');
    }
  });

  // The pattern reads 1 to 9 digits: a number that long still fits a safe
  // integer, and a longer one is no item either forge could hold.
  test.each(['1234', '123456', '123456789'])(
    'open item number %s in place',
    async (n) => {
      for (const kind of ['issues', 'pull']) {
        const html = await renderMarkdown(
          `[t](https://github.com/o/r/${kind}/${n})`,
          opts,
        );
        expect(html, kind).toContain(
          `href="/issues.html?issue=github/o/r/${n}"`,
        );
        expect(html, kind).toContain(`data-ref-number="${n}"`);
        expect(html, kind).not.toContain('target=');
      }
    },
  );

  test('leave a 10-digit item number as a forge link', async () => {
    for (const kind of ['issues', 'pull']) {
      const url = `https://github.com/o/r/${kind}/1234567890`;
      const html = await renderMarkdown(`[t](${url})`, opts);
      expect(html, url).toContain(`href="${url}"`);
      expect(html, url).toContain('target="_blank"');
      expect(html, url).not.toContain('data-ref-');
    }
  });

  test('leave a fragment, a non-item page and another host external', async () => {
    for (const url of [
      'https://github.com/o/r/issues/1#issuecomment-5',
      'https://github.com/o/r/pull/1/files',
      'https://github.com/o/r/commit/abc1234',
      'https://example.org/o/r/pull/1',
    ]) {
      const html = await renderMarkdown(`[t](${url})`, opts);
      expect(html, url).toContain(`href="${url}"`);
      expect(html, url).toContain('target="_blank"');
      expect(html, url).not.toContain('data-ref-');
    }
  });
});

// The release dialog renders notes with repoUrl = repoUrlOf(release address),
// so the address of a release must name its repository too (#4230).
describe('release notes open items in the dashboard', () => {
  const references = { forge: 'github', tracked: () => true };
  const releases = [
    'https://github.com/alrayyes/forge-dashboard/releases/tag/v16.0.45',
    'https://git.example.org/alrayyes/forge-dashboard/releases/tag/v16.0.45',
  ];

  test.each(releases)('read the repository from %s', async (release) => {
    const base = release.split('/releases')[0];
    expect(repoUrlOf(release)).toBe(base);
    expect(repoUrlOf(`${base}/releases`)).toBe(base);
    const url = `${base}/issues/529`;
    const html = await renderMarkdown(`Fixes ${url} and #3`, {
      repoUrl: repoUrlOf(release),
      references: {
        ...references,
        forge: release.includes('github') ? 'github' : 'forgejo',
      },
    });
    expect(html).toContain('data-ref-number="529"');
    expect(html).toContain('data-ref-number="3"');
    expect(html).not.toContain('target=');
  });
});

describe('repoUrlOf', () => {
  test('strips the item part of a GitHub or Forgejo address', () => {
    expect(repoUrlOf('https://github.com/o/r/pull/12')).toBe(
      'https://github.com/o/r',
    );
    expect(repoUrlOf('https://github.com/o/r/issues/12')).toBe(
      'https://github.com/o/r',
    );
    expect(repoUrlOf('https://git.example.org/o/r/pulls/3')).toBe(
      'https://git.example.org/o/r',
    );
  });

  test('refuses anything that is not an http(s) item address', () => {
    for (const bad of ['', 'javascript:alert(1)', 'https://x.org/o/r', 'x']) {
      expect(repoUrlOf(bad)).toBeNull();
    }
  });
});

// The changelog page marks a link whose label is a pull request number or a
// commit hash, so digits line up and a hash reads as one.
describe('reference links', () => {
  test('get the mono class only when asked, and only by their label', async () => {
    const src =
      '* **web:** fix ([#12](https://example.org/12)) ([6bf88c3](https://example.org/c)) see [docs](https://example.org/d)\n';
    const plain = await renderMarkdown(src);
    expect(plain).not.toContain('class="mono"');

    const html = await renderMarkdown(src, { monoReferences: true });
    expect(html).toContain('<strong>web:</strong>');
    expect(html).toContain('<a href="https://example.org/12" class="mono"');
    expect(html).toContain('<a href="https://example.org/c" class="mono"');
    expect(html).not.toContain('<a href="https://example.org/d" class="mono"');
  });
});

// https://github.com/alrayyes/forge-dashboard/issues/3764
// The changelog has no dialog host, so a pull request or issue number there is
// a forge link that says it opens on the forge in a new tab.
describe('changelog reference links say they open on the forge', () => {
  const note =
    '<span class="sr-only"> (opens on the forge in a new tab)</span>';

  test('a link labelled #N gets the note when asked', async () => {
    const html = await renderMarkdown('([#12](https://example.org/12))\n', {
      monoReferences: true,
    });
    expect(html).toContain(`#12${note}</a>`);
  });

  test('a commit hash, prose link, or an unasked render does not', async () => {
    const src =
      '[6bf88c3](https://example.org/c) [docs](https://example.org/d) [#12](https://example.org/12)\n';
    const html = await renderMarkdown(src, { monoReferences: true });
    expect(html.match(/opens on the forge/g)).toHaveLength(1);
    expect(await renderMarkdown(src)).not.toContain('opens on the forge');
  });
});

// https://github.com/alrayyes/forge-dashboard/issues/3668
// An HTML comment is the author's bookkeeping, not text: the forges hide it.
describe('HTML comments', () => {
  test('a comment before text is hidden and the text stays', async () => {
    const html = await renderMarkdown(
      '<!-- rebase-check -->If you want to rebase/retry this PR, check this box\n',
    );
    expect(html).toContain(
      'If you want to rebase/retry this PR, check this box',
    );
    expect(html).not.toContain('rebase-check');
    expect(html).not.toContain('&lt;!--');
  });

  test('a long trailing comment leaves nothing behind', async () => {
    const debug = `<!--renovate-debug:${'eyJjcmVhdGVkSW5WZXIiOiIxIn0='.repeat(8)}-->`;
    const html = await renderMarkdown(`Body text.\n\n${debug}\n`);
    expect(html).toBe('<p>Body text.</p>\n');
  });

  test('a multi-line comment is hidden, inline or as its own block', async () => {
    const inline = await renderMarkdown('before <!-- one\ntwo --> after\n');
    expect(inline).toContain('before');
    expect(inline).toContain('after');
    expect(inline).not.toContain('one');
    expect(inline).not.toContain('two');
    const block = await renderMarkdown(
      'first\n\n<!--\nhidden\n\nstill hidden\n-->\n\nlast\n',
    );
    expect(block).toBe('<p>first</p>\n<p>last</p>\n');
  });

  test('a comment alone on a line draws no empty paragraph', async () => {
    expect(await renderMarkdown('<!-- note -->\n')).toBe('');
  });

  test('comment-looking text in a code span or fenced block stays', async () => {
    const span = await renderMarkdown('use `<!-- keep -->` to hide\n');
    expect(span).toContain('<code>&lt;!-- keep --&gt;</code>');
    const fence = await renderMarkdown('```html\n<!-- keep -->\n```\n');
    expect(fence).toContain('&lt;!-- keep --&gt;');
    const indented = await renderMarkdown('    <!-- keep -->\n');
    expect(indented).toContain('&lt;!-- keep --&gt;');
  });

  test('a comment between list items leaves both items', async () => {
    const html = await renderMarkdown('- one\n<!-- gap -->\n- two\n');
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).not.toContain('gap');
    const loose = await renderMarkdown('- one\n\n<!-- gap -->\n\n- two\n');
    expect(loose).toContain('one');
    expect(loose).toContain('two');
    expect(loose).not.toContain('gap');
  });

  test('a comment next to a task checkbox keeps the checkbox and its text', async () => {
    const html = await renderMarkdown(
      '- [ ] <!-- rebase-check -->If you want to rebase, check this box\n',
    );
    expect(html).toContain(
      '<label class="task"><input type="checkbox" disabled> If you want to rebase, check this box</label>',
    );
    expect(html).not.toContain('rebase-check');
  });

  test('comments on consecutive lines draw no empty paragraph', async () => {
    expect(await renderMarkdown('<!-- a -->\n<!-- b -->\n')).toBe('');
    expect(await renderMarkdown('<!-- a -->  \n<!-- b -->\n')).toBe('');
  });

  test('a heading that held only a comment is dropped, other headings stay', async () => {
    expect(await renderMarkdown('# <!-- x -->\n')).toBe('');
    expect(await renderMarkdown('# Title <!-- x -->\n')).toContain('Title');
  });

  test('<!--> and <!---> are empty comments, and what follows is text', async () => {
    const html = await renderMarkdown('<!-->\nfoo\n-->x\n');
    expect(html).toContain('foo');
    expect(html).not.toContain('&lt;!--');
    const dash = await renderMarkdown('a <!---> b\n');
    expect(dash).toBe('<p>a  b</p>\n');
  });

  test('text after --> on the closing line of a multi-line comment stays', async () => {
    const html = await renderMarkdown('<!--\nhidden\n-->tail\n');
    expect(html).toContain('tail');
    expect(html).not.toContain('hidden');
  });

  test('a block comment never swallows the lines of the next list item', async () => {
    const html = await renderMarkdown('- <!--\n  x\n- y\n-->\n');
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).toContain('y');
  });

  test('a multi-line comment inside a list item or a blockquote is hidden', async () => {
    const item = await renderMarkdown(
      '- one\n\n  <!--\n  hidden\n  -->\n\n  two\n',
    );
    expect(item).toContain('one');
    expect(item).toContain('two');
    expect(item).not.toContain('hidden');
    const quote = await renderMarkdown('> <!--\n> hidden\n> -->\n\nafter\n');
    expect(quote).not.toContain('hidden');
    expect(quote).toContain('after');
    const open = await renderMarkdown('> <!--\n> a\n\nafter -->\n');
    expect(open).toContain('after');
  });

  test('many comment openers that never close stay fast', async () => {
    for (const { hostile, baseline } of openerInputs(20_000)) {
      expect(await slowdown(renderMarkdown, hostile, baseline)).toBeLessThan(
        MAX_SLOWDOWN,
      );
      expect(await renderMarkdown(hostile)).toContain('&lt;!--');
    }
  }, 30_000);

  // This pins the helper, not the renderer: a stub that goes quadratic must
  // push the ratio past the limit, so the check above can fail on a slow render.
  test('the slowdown check itself fails for a render that goes quadratic', async () => {
    const quadratic = async (src: string) => {
      if (src.includes('-->')) return '';
      const n = src.split('<!--').length;
      let sink = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) sink += j & 1;
      return String(sink);
    };
    const [{ hostile, baseline }] = openerInputs(20_000);
    expect(await slowdown(quadratic, hostile, baseline)).toBeGreaterThan(
      MAX_SLOWDOWN,
    );
  }, 30_000);

  test('an unclosed comment and raw HTML stay escaped text', async () => {
    const open = await renderMarkdown('a <!-- never closed\n');
    expect(open).toContain('&lt;!-- never closed');
    const tag = await renderMarkdown('<b>x</b> <!-- c -->\n');
    expect(tag).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(tag).not.toContain('<b>');
  });
});

describe('code blocks', () => {
  test('take keyboard focus, so a block that scrolls sideways can be read', async () => {
    for (const src of ['```\ncode\n```\n', '    indented\n']) {
      const html = await renderMarkdown(src);
      expect(html).toContain('<pre tabindex="0">');
    }
  });
});

// https://github.com/alrayyes/forge-dashboard/issues/3405
// An image loads only through the caller's imageSource, which says where from
// (the server's proxy) or refuses. Otherwise it shows as a link or as text.
describe('images', () => {
  const imageSource = (src: string) =>
    src.startsWith('https://git.example/')
      ? `/api/v1/images?forge=forgejo&url=${encodeURIComponent(src)}`
      : null;
  const render = (text: string) => renderMarkdown(text, { imageSource });

  test('an allowed image is drawn from the proxy with its alt text', async () => {
    const html = await render('![a mockup](https://git.example/attachments/1)');
    expect(html).toContain(
      '<img src="/api/v1/images?forge=forgejo&amp;url=https%3A%2F%2Fgit.example%2Fattachments%2F1" alt="a mockup"',
    );
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).not.toContain('src="https://git.example');
  });

  test('a blank alt is decorative', async () => {
    expect(await render('![](https://git.example/a.png)')).toContain('alt=""');
  });

  test('an image opens full size in a new tab, unless it is already in a link', async () => {
    const plain = await render('![shot](https://git.example/a.png)');
    expect(plain).toContain('target="_blank" rel="noopener noreferrer"');
    const linked = await render(
      '[![shot](https://git.example/a.png)](https://example.org/x)',
    );
    expect(linked.match(/<a /g)?.length).toBe(1);
    expect(linked).toContain('<img');
  });

  test('a refused host is never loaded and shows as a link', async () => {
    const html = await render('![chart](https://example.org/tracker.png)');
    expect(html).not.toContain('<img');
    expect(html).toContain('href="https://example.org/tracker.png"');
    expect(html).toContain('>chart</a>');
  });

  test('a drawn image keeps its own address, for a link if the proxy refuses it', async () => {
    const html = await render('![chart](https://git.example/a.png)');
    expect(html).toContain('data-original="https://git.example/a.png"');
  });

  test('an image already inside a link keeps no address of its own', async () => {
    const html = await render(
      '[![shot](https://git.example/a.png)](https://example.org/x)',
    );
    expect(html).not.toContain('data-original');
  });

  test('without an imageSource no image is drawn', async () => {
    const html = await renderMarkdown('![x](https://git.example/a.png)');
    expect(html).not.toContain('<img');
    expect(html).toContain('x');
  });

  test('alt text is escaped', async () => {
    const html = await render('![a "quote" <b>](https://git.example/a.png)');
    expect(html).not.toContain('<b>');
    expect(html).toContain('alt="a &quot;quote&quot; &lt;b&gt;"');
  });

  test('a javascript: or data: image is text, not an image', async () => {
    for (const src of [
      '![x](javascript:alert(1))',
      '![x](data:image/png;base64,AAAA)',
    ]) {
      const html = await render(src);
      expect(html).not.toContain('<img');
      expect(html).not.toContain('href="javascript');
      expect(html).not.toContain('href="data');
    }
  });

  test('the title attribute is not carried over', async () => {
    const html = await render('![x](https://git.example/a.png "hover")');
    expect(html).not.toContain('title=');
  });
});

// A raw `<img>` in a comment (#7080), as GitHub's own bots write them, goes
// the same way as a Markdown image.
describe('raw img tags', () => {
  const imageSource = (src: string) =>
    src.startsWith('https://git.example/')
      ? `/api/v1/images?forge=forgejo&url=${encodeURIComponent(src)}`
      : null;
  const render = (text: string) => renderMarkdown(text, { imageSource });

  test('an accepted address is drawn from the proxy, not the original', async () => {
    for (const src of [
      '<img src="https://git.example/a.png" alt="shot">',
      "<img alt='shot' src='https://git.example/a.png' />",
      '<p align="center"><img src="https://git.example/a.png" alt="shot"></p>',
    ]) {
      const html = await render(src);
      expect(html).toContain('<img src="/api/v1/images?');
      expect(html).toContain('alt="shot"');
      expect(html).not.toContain('src="https://git.example');
    }
  });

  test('a refused address shows the alt text as a link', async () => {
    const html = await render(
      '<img src="https://example.org/t.gif" alt="chart">',
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('&lt;img');
    expect(html).toContain('href="https://example.org/t.gif"');
    expect(html).toContain('>chart</a>');
  });

  test('a refused image in a link is its alt text, with one link', async () => {
    const html = await render(
      'By <a href="https://workers.dev"><img alt="Cloudflare Workers" src="https://workers.cloudflare.com/logo.svg" width="16"></a>',
    );
    expect(html.match(/<a /g)?.length).toBe(1);
    expect(html).toContain('href="https://workers.dev"');
    expect(html).toContain('>Cloudflare Workers');
    expect(html).not.toContain('img');
  });

  test('an accepted image in a link gets no link of its own', async () => {
    const html = await render(
      '<a href="https://workers.dev"><img alt="logo" src="https://git.example/a.png"></a>',
    );
    expect(html.match(/<a /g)?.length).toBe(1);
    expect(html).toContain('<img');
    expect(html).not.toContain('data-original');
  });

  test('handlers, styles and unsafe sources never reach the output', async () => {
    for (const src of [
      '<img src="https://git.example/a.png" onerror="alert(1)" style="x:y" onload=alert(2)>',
      '<img src="javascript:alert(1)">',
      '<img src="data:image/png;base64,AAAA">',
      '<img src="&#106;avascript:alert(1)">',
      '<details>\n<img src=x onerror=alert(1)>\n</details>',
    ]) {
      const html = await render(src);
      expect(html).not.toMatch(
        /onerror|onload|style=|javascript:|data:image|alert/,
      );
    }
  });

  test('a tag in the alt text of a Markdown image draws the outer image', async () => {
    const html = await render(
      '![a <img src="x" alt="small"> logo](https://git.example/a.png)',
    );
    expect(html).toContain('alt="a small logo"');
    expect(await render('![<img>](https://git.example/a.png)')).toContain(
      '<img',
    );
  });

  test('a lone surrogate in the address does not fail the render', async () => {
    const html = await render('<img src="https://git.example/\ud800" alt="x">');
    expect(html).toContain('<img src="/api/v1/images?');
  });

  test('a tag in code is shown as typed', async () => {
    for (const src of [
      '`<img src="https://git.example/a.png">`',
      '```\n<img src="https://git.example/a.png">\n```',
    ]) {
      const html = await render(src);
      expect(html).toContain('&lt;img src=');
      expect(html).not.toContain('<img');
    }
  });
});

// #6149: where a plain click always opens the dialog, the link's name says
// nothing about the forge.
describe('references that open a dialog', () => {
  test('keep the forge address and add no forge note', async () => {
    const repo = 'https://github.com/o/r';
    const html = await renderMarkdown(
      `([#12](${repo}/issues/12)) and #14 and other/repo#9`,
      {
        repoUrl: repo,
        monoReferences: true,
        references: {
          forge: 'github',
          tracked: () => false,
          opensDialog: true,
        },
      },
    );

    expect(html).not.toContain('opens on the forge');
    expect(html.match(/data-ref-number/g)).toHaveLength(3);
    expect(html).toContain(`href="${repo}/issues/14"`);
  });
});

// The dialogs put forge text under their own h3, so its headings move down (#6184).
test('underHeading moves headings below h3 and keeps their size class', async () => {
  const html = await renderMarkdown('# A\n\n## B\n\n<h3>C</h3>', {
    underHeading: true,
  });
  expect(html).toContain('<h4 class="md-h1">A</h4>');
  expect(html).toContain('<h5 class="md-h2">B</h5>');
  expect(html).toContain('<h6 class="md-h3">C</h6>');
});

// Release notes open at "##" with no "#" above them: a heading takes the next
// level under its parent, so none is skipped (#8065).
test('underHeading skips no level', async () => {
  const html = await renderMarkdown('## 1.2.0\n\n### Features\n\n## 1.1.0', {
    underHeading: true,
  });
  expect(html).toContain('<h4 class="md-h2">1.2.0</h4>');
  expect(html).toContain('<h5 class="md-h3">Features</h5>');
  expect(html).toContain('<h4 class="md-h2">1.1.0</h4>');
});

describe('@mentions', () => {
  const repoUrl = 'https://git.example.org/me/app';
  const render = (text: string) =>
    renderMarkdown(text, { repoUrl, mentions: true });
  const linked = (login: string) => `href="https://git.example.org/${login}"`;

  test('keep the path prefix of a forge served under one', async () => {
    const html = await renderMarkdown('@demo-a', {
      repoUrl: 'https://example.org/git/acme/widgets',
      mentions: true,
    });
    expect(html).toContain('href="https://example.org/git/demo-a"');
  });

  test('link to the profile on the forge the text came from', async () => {
    const html = await render('* Fix it by @demo-a in #4');
    expect(html).toContain(linked('demo-a'));
    expect(html).toContain('(opens on the forge in a new tab)');
  });

  test('stop before the punctuation that follows the name', async () => {
    const html = await render('Thanks @demo-a, @demo_b.c. (@demo-d)');
    for (const login of ['demo-a', 'demo_b.c', 'demo-d'])
      expect(html).toContain(linked(login));
  });

  test.each([
    ['inline code', 'run `@demo-a` now'],
    ['a code block', '```\n@demo-a\n```'],
    ['raw code', 'run <code>@demo-a</code> now'],
    ['a raw pre block', '<pre>\n@demo-a\n</pre>'],
    ['an email address', 'mail demo@example.org'],
    ['a link', '[@demo-a](https://example.org/x)'],
    ['a linked address', 'https://example.org/@demo-a'],
    ['a package name', 'bump @types/node to 2'],
    ['a version pin', 'use actions/checkout@v4'],
    ['a team', 'ping @my-org/reviewers'],
    ['an escaped at sign', 'not \\@demo-a'],
  ])('leave %s alone', async (_, text) => {
    const html = await render(text);
    expect(html).not.toContain('href="https://git.example.org/');
  });

  test('are linked only where asked for', async () => {
    const html = await renderMarkdown('by @demo-a', { repoUrl });
    expect(html).not.toContain('<a ');
  });

  test('need a repository address', async () => {
    const html = await renderMarkdown('by @demo-a', { mentions: true });
    expect(html).not.toContain('<a ');
  });
});
