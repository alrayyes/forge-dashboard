// Renders each changelog release's notes once. The page asks again whenever its
// state changes, and a release already asked for, whether it is still rendering
// or done, is not rendered a second time. A render that fails is forgotten and
// asked for again on a timer (RETRY_MS), since nothing else re-asks while the
// list stays the same. stop() cancels the timer when the page goes away.

// The plain-text fallback for a card, built once per release instead of on
// every render of the page. The notes are shown as they are: the parser has
// already taken the release's own heading off, so a "## " first line is the
// notes' own.
export function createPlainNotes(
  strip: (body: string) => string = (body) => body,
): (release: { version: string; notes: string }) => string {
  const cache = new Map<string, string>();
  return (release) => {
    let text = cache.get(release.version);
    if (text === undefined) {
      text = strip(release.notes);
      cache.set(release.version, text);
    }
    return text;
  };
}

// A card's only h1 or h2 is its release title, so a heading in the notes drops
// to h3, whether Markdown or an allow-listed raw tag produced it.
export function demoteHeadings(html: string): string {
  return html.replace(/<(\/?)h[12](?=[\s>])/g, '<$1h3');
}

// The first `max` list entries of a release's notes, and how many were left
// out. One release can roll up hundreds of changes; the card shows a bounded
// part and offers the rest. Entries inside a code fence don't count.
export function limitEntries(
  notes: string,
  max: number,
): { text: string; hidden: number } {
  const lines = notes.split('\n');
  let fence: Fence | null = null;
  let seen = 0;
  let cut = -1;
  let total = 0;
  lines.forEach((line, i) => {
    const m = FENCE_LINE.exec(line);
    if (fence) {
      if (m && closesFence(m, fence)) fence = null;
      return;
    }
    if (m && opensFence(m)) {
      fence = { char: m[1][0], length: m[1].length };
      return;
    }
    if (!isEntryLine(line)) return;
    total++;
    if (++seen === max + 1) cut = i;
  });
  if (cut < 0) return { text: notes, hidden: 0 };
  return { text: lines.slice(0, cut).join('\n'), hidden: total - max };
}

type Fence = { char: string; length: number };

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

// A fence closes the way CommonMark says: on a fence of the same character,
// at least as long as the opener, with nothing after it.
function closesFence(m: RegExpExecArray, fence: Fence): boolean {
  return (
    m[1][0] === fence.char && m[1].length >= fence.length && m[2].trim() === ''
  );
}

// A backtick fence can't have a backtick in its info string.
function opensFence(m: RegExpExecArray): boolean {
  return !(m[1][0] === '`' && m[2].includes('`'));
}

function isEntryLine(line: string): boolean {
  if (!/^\s*(?:[*+-]|\d+[.)])\s/.test(line)) return false;
  // "* * *" and "- - -" are rules, not entries.
  return !/^\s*([*-])(?:\s*\1){2,}\s*$/.test(line);
}

// The rendered notes for a card's key. While the full notes of an expanded
// release are still rendering, the notes already shown stay, so the card
// doesn't fall back to plain text.
export function pickRendered(
  rendered: Record<string, string>,
  key: string,
  version: string,
): string | undefined {
  return rendered[key] ?? rendered[version];
}

export function moreEntriesLabel(hidden: number): string {
  return `Show ${hidden} more ${hidden === 1 ? 'entry' : 'entries'}`;
}

const RETRY_MS = 5000;

// `done` gets the HTML, or null when the render failed.
export function createNoteRenderer(
  render: (text: string) => Promise<string>,
  done: (version: string, html: string | null) => void,
  retryMs: number = RETRY_MS,
): ((releases: { version: string; notes: string }[]) => Promise<boolean>) & {
  stop: () => void;
} {
  const started = new Map<string, Promise<boolean>>();
  let latest: { version: string; notes: string }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  // Resolves once every release in this call has been rendered or has failed:
  // true if all of them rendered, false if any failed or the renderer was
  // stopped. A caller holding cards back can tell a render from a failure.
  const request = (releases: { version: string; notes: string }[]) => {
    latest = releases;
    if (stopped) return Promise.resolve(false);
    const pending: Promise<boolean>[] = [];
    for (const r of releases) {
      const existing = started.get(r.version);
      if (existing) {
        pending.push(existing);
        continue;
      }
      const job = render(r.notes).then(
        (html) => {
          done(r.version, html);
          return true;
        },
        () => {
          started.delete(r.version);
          done(r.version, null);
          if (stopped || timer !== undefined) return false;
          timer = setTimeout(() => {
            timer = undefined;
            void request(latest);
          }, retryMs);
          return false;
        },
      );
      started.set(r.version, job);
      pending.push(job);
    }
    return Promise.all(pending).then((all) => all.every(Boolean));
  };
  request.stop = () => {
    stopped = true;
    clearTimeout(timer);
    timer = undefined;
  };
  return request;
}
