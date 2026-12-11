/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  createNoteRenderer,
  createPlainNotes,
  demoteHeadings,
  limitEntries,
  moreEntriesLabel,
  pickRendered,
} from './changelog-notes';

const release = (version: string) => ({
  version,
  notes: `* note ${version}`,
});
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('createPlainNotes', () => {
  test('shows the notes as they are, a first-line "## " included', () => {
    const plain = createPlainNotes();
    expect(plain({ version: '1.0.0', notes: '## Upgrading\n* a' })).toBe(
      '## Upgrading\n* a',
    );
  });

  test('strips the heading once per release however often it is asked', () => {
    const calls: string[] = [];
    const plain = createPlainNotes((body) => {
      calls.push(body);
      return body.toUpperCase();
    });
    const a = { version: '1.0.0', notes: 'a' };
    const b = { version: '0.9.0', notes: 'b' };
    expect([plain(a), plain(b), plain(a), plain(b)]).toEqual([
      'A',
      'B',
      'A',
      'B',
    ]);
    expect(calls).toEqual(['a', 'b']);
  });
});

describe('createNoteRenderer', () => {
  test('renders the notes as they are, a first-line "## " included', async () => {
    const seen: string[] = [];
    const request = createNoteRenderer(
      async (text) => {
        seen.push(text);
        return text;
      },
      () => {},
    );
    await request([{ version: '1.0.0', notes: '## Upgrading\n* a' }]);
    request.stop();
    expect(seen).toEqual(['## Upgrading\n* a']);
  });

  test('the promise it returns says whether every asked release rendered', async () => {
    const request = createNoteRenderer(
      async (text) => {
        if (text.includes('bad')) throw new Error('no chunk');
        return text;
      },
      () => {},
      60_000,
    );
    expect(await request([release('1.0.0')])).toBe(true);
    expect(
      await request([release('1.0.1'), { version: '1.0.2', notes: 'bad' }]),
    ).toBe(false);
    request.stop();
  });

  test('asking again for a release still rendering waits for that render', async () => {
    let finish: (html: string) => void = () => {};
    const request = createNoteRenderer(
      () => new Promise<string>((r) => (finish = r)),
      () => {},
    );
    let settled = false;
    request([release('1.0.0')]);
    const second = request([release('1.0.0')]).then((ok) => {
      settled = true;
      return ok;
    });
    await flush();
    expect(settled).toBe(false);
    finish('<p>x</p>');
    expect(await second).toBe(true);
  });

  test('renders nothing once stopped', async () => {
    const calls: string[] = [];
    const request = createNoteRenderer(
      async (text) => {
        calls.push(text);
        return text;
      },
      () => {},
    );
    request.stop();
    expect(await request([release('1.0.0')])).toBe(false);
    expect(calls).toEqual([]);
  });

  test('renders each of 20 releases exactly once, however often it is asked', async () => {
    const calls: string[] = [];
    const results: Record<string, string | null> = {};
    const request = createNoteRenderer(
      async (text) => {
        calls.push(text);
        return `<p>${text}</p>`;
      },
      (version, html) => {
        results[version] = html;
      },
    );
    const releases = Array.from({ length: 20 }, (_, i) => release(`1.0.${i}`));
    request(releases);
    // Each release that resolves makes the page ask again.
    for (let i = 0; i < 20; i++) {
      await flush();
      request(releases);
    }
    await flush();
    expect(calls).toHaveLength(20);
    expect(Object.keys(results)).toHaveLength(20);
  });

  test('only renders releases it has not seen when more are revealed', async () => {
    const calls: string[] = [];
    const request = createNoteRenderer(
      async (text) => {
        calls.push(text);
        return text;
      },
      () => {},
    );
    request([release('1.0.0')]);
    await flush();
    request([release('1.0.0'), release('0.9.0')]);
    await flush();
    expect(calls).toEqual(['* note 1.0.0', '* note 0.9.0']);
  });

  test('reports a failed render and tries it again on the next ask', async () => {
    const got: (string | null)[] = [];
    let fail = true as boolean;
    const request = createNoteRenderer(
      async () => {
        if (fail) throw new Error('chunk failed');
        return '<p>ok</p>';
      },
      (_version, html) => {
        got.push(html);
      },
    );
    request([release('1.0.0')]);
    await flush();
    expect(got).toEqual([null]);
    fail = false;
    request([release('1.0.0')]);
    await flush();
    expect(got).toEqual([null, '<p>ok</p>']);
  });

  test('a failed render is asked again after the retry delay, without a new ask', async () => {
    const got: (string | null)[] = [];
    let attempts = 0;
    const request = createNoteRenderer(
      async () => {
        attempts++;
        if (attempts === 1) throw new Error('chunk failed');
        return '<p>ok</p>';
      },
      (_version, html) => {
        got.push(html);
      },
      5,
    );
    request([release('1.0.0')]);
    await flush();
    expect(got).toEqual([null]);
    await new Promise((r) => setTimeout(r, 30));
    expect(got).toEqual([null, '<p>ok</p>']);
    expect(attempts).toBe(2);
    request.stop();
  });

  test('stop() cancels a pending retry', async () => {
    let attempts = 0;
    const request = createNoteRenderer(
      async () => {
        attempts++;
        throw new Error('chunk failed');
      },
      () => {},
      5,
    );
    request([release('1.0.0')]);
    await flush();
    request.stop();
    await new Promise((r) => setTimeout(r, 30));
    expect(attempts).toBe(1);
  });
});

describe('demoteHeadings', () => {
  test('turns h1 and h2 in the notes into h3, keeping their content', () => {
    expect(
      demoteHeadings('<h2>Upgrading</h2><ul><li><h1 id="x">Big</h1></li></ul>'),
    ).toBe('<h3>Upgrading</h3><ul><li><h3 id="x">Big</h3></li></ul>');
  });

  test('leaves h3 to h6, h20 and escaped text alone', () => {
    const html = '<h3>a</h3><h6>b</h6><h20>c</h20><p>&lt;h2&gt;</p>';
    expect(demoteHeadings(html)).toBe(html);
  });
});

describe('limitEntries', () => {
  const list = (n: number) =>
    Array.from({ length: n }, (_, i) => `* entry ${i}`).join('\n');

  test('returns notes with no more entries than the cap unchanged', () => {
    expect(limitEntries(list(3), 3)).toEqual({ text: list(3), hidden: 0 });
  });

  test('cuts at the entry after the cap and counts what is left out', () => {
    expect(limitEntries(list(5), 2)).toEqual({ text: list(2), hidden: 3 });
  });

  test('keeps a heading before the cut and ignores bullets in fences', () => {
    const notes = '### Features\n* a\n```\n* not an entry\n```\n* b\n* c';
    expect(limitEntries(notes, 2)).toEqual({
      text: '### Features\n* a\n```\n* not an entry\n```\n* b',
      hidden: 1,
    });
  });

  test('counts indented and numbered entries', () => {
    expect(limitEntries('* a\n  * b\n1. c', 2)).toEqual({
      text: '* a\n  * b',
      hidden: 1,
    });
  });
});

describe('limitEntries, edge cases', () => {
  test('a horizontal rule is not an entry', () => {
    const notes = '* a\n* * *\n- - -\n***\n* b';
    expect(limitEntries(notes, 2)).toEqual({ text: notes, hidden: 0 });
  });

  test('a fence closes only on one as long as the opener, with nothing after', () => {
    const notes = '````\n```\n* in\n``` not a close\n* in\n````\n* a\n* b';
    expect(limitEntries(notes, 1)).toEqual({
      text: '````\n```\n* in\n``` not a close\n* in\n````\n* a',
      hidden: 1,
    });
  });
});

describe('limitEntries, fence kinds', () => {
  test('a tilde fence hides its bullets and a backtick one does not close it', () => {
    const notes = '~~~\n* in\n```\n* in\n~~~\n* a\n* b';
    expect(limitEntries(notes, 1)).toEqual({
      text: '~~~\n* in\n```\n* in\n~~~\n* a',
      hidden: 1,
    });
  });

  test('a backtick line with a backtick in its info string opens no fence', () => {
    const notes = '``` a`b\n* a\n* b';
    expect(limitEntries(notes, 1)).toEqual({
      text: '``` a`b\n* a',
      hidden: 1,
    });
  });

  test('a tilde line with a backtick in its info string still opens a fence', () => {
    const notes = '~~~ a`b\n* in\n~~~\n* a\n* b';
    expect(limitEntries(notes, 1)).toEqual({
      text: '~~~ a`b\n* in\n~~~\n* a',
      hidden: 1,
    });
  });

  test('a fence line with text after it does not close the fence', () => {
    const notes = '```\n* in\n``` x\n* in\n```\n* a\n* b';
    expect(limitEntries(notes, 1)).toEqual({
      text: '```\n* in\n``` x\n* in\n```\n* a',
      hidden: 1,
    });
  });

  test('a closing fence may be longer than the opener', () => {
    const notes = '```\n* in\n`````\n* a\n* b';
    expect(limitEntries(notes, 1)).toEqual({
      text: '```\n* in\n`````\n* a',
      hidden: 1,
    });
  });
});

describe('pickRendered', () => {
  test('uses the notes for the key, else the ones already shown for the release', () => {
    expect(pickRendered({ '1.0.0': 'short' }, '1.0.0:all', '1.0.0')).toBe(
      'short',
    );
    expect(
      pickRendered(
        { '1.0.0': 'short', '1.0.0:all': 'full' },
        '1.0.0:all',
        '1.0.0',
      ),
    ).toBe('full');
    expect(pickRendered({}, '1.0.0', '1.0.0')).toBeUndefined();
  });
});

describe('moreEntriesLabel', () => {
  test('says entry for one and entries for more', () => {
    expect(moreEntriesLabel(1)).toBe('Show 1 more entry');
    expect(moreEntriesLabel(300)).toBe('Show 300 more entries');
  });
});
