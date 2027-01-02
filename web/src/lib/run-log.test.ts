/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import {
  canCopyLog,
  checkControl,
  copyLineLabel,
  copyLineStatus,
  copyLog,
  copyPending,
  copyStatus,
  errorSummary,
  groupJsonBlocks,
  type LogResult,
  lineCopyText,
  loadRunLog,
  logAvailabilityOf,
  logSource,
  logToCopy,
  logUrl,
  notePlaces,
  outputToggleLabel,
  outputToggleName,
  parseLogLines,
  rovingLine,
} from './run-log';

afterEach(resetForgeCapabilities);

describe('logUrl', () => {
  test('takes the forge and repository from the repo', () => {
    expect(logUrl({ forge: 'github', fullName: 'a/b' }, 31)).toBe(
      '/api/v1/checks/log?forge=github&fullName=a%2Fb&jobId=31',
    );
  });

  test('names the attempt and finish time of a finished job, so the server may keep its log', () => {
    expect(
      logUrl({ forge: 'github', fullName: 'a/b' }, 31, {
        runAttempt: 2,
        completedAt: '2026-11-17T10:00:00Z',
      }),
    ).toBe(
      '/api/v1/checks/log?forge=github&fullName=a%2Fb&jobId=31&attempt=2&finishedAt=2026-11-17T10%3A00%3A00Z',
    );
  });

  test('sends the job attempt when the forge numbers jobs, over the run attempt', () => {
    expect(
      logUrl({ forge: 'forgejo', fullName: 'a/b' }, 31, {
        jobAttempt: 3,
        runAttempt: 1,
        completedAt: '2026-11-17T10:00:00Z',
      }),
    ).toBe(
      '/api/v1/checks/log?forge=forgejo&fullName=a%2Fb&jobId=31&attempt=3&finishedAt=2026-11-17T10%3A00%3A00Z',
    );
    expect(
      logUrl({ forge: 'forgejo', fullName: 'a/b' }, 31, {
        jobAttempt: 2,
        completedAt: '2026-11-17T10:00:00Z',
      }),
    ).toContain('&attempt=2&');
  });

  test('names nothing more for a job with no finish time, a running one', () => {
    expect(
      logUrl({ forge: 'github', fullName: 'a/b' }, 31, { runAttempt: 2 }),
    ).toBe('/api/v1/checks/log?forge=github&fullName=a%2Fb&jobId=31');
  });

  test('is null when no repository is named', () => {
    expect(logUrl(undefined, 7)).toBeNull();
    expect(logUrl({ forge: 'github', fullName: '' }, 7)).toBeNull();
  });
});

const respond = (status: number, body: unknown) =>
  (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;

// A clock and sleep that cost nothing, so a retry schedule runs in no time.
const instant = () => {
  let t = 0;

  return {
    now: () => t,
    random: () => 0,
    sleep: (ms: number) => {
      t += ms;

      return Promise.resolve();
    },
  };
};
const answers = (...codes: number[]) => {
  let n = 0;

  return (() => {
    const code = codes[Math.min(n++, codes.length - 1)] ?? 200;

    return Promise.resolve(
      code === 200
        ? new Response(JSON.stringify({ text: 'log', truncated: false }))
        : new Response('{}', { status: code }),
    );
  }) as unknown as typeof fetch;
};

describe('loadRunLog across a restart (#7471)', () => {
  test('retries a 503 quietly and returns the log that follows', async () => {
    let waited = 0;
    const got = await loadRunLog(
      '/x',
      'GitHub',
      answers(503, 503, 200),
      undefined,
      { env: instant(), onWaiting: () => waited++ },
    );

    expect(got).toEqual({ ok: true, text: 'log', truncated: false });
    expect(waited).toBe(2);
  });

  test('a 404 is not retried', async () => {
    let waited = 0;
    const got = await loadRunLog('/x', 'GitHub', answers(404, 200), undefined, {
      env: instant(),
      onWaiting: () => waited++,
    });

    expect(got.ok).toBe(false);
    expect(waited).toBe(0);
  });

  test('gives the usual error once the budget runs out', async () => {
    const got = await loadRunLog('/x', 'GitHub', answers(503), undefined, {
      env: instant(),
    });

    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.message).toContain('(503)');
  });

  test('stops retrying when told the panel moved on', async () => {
    let reads = 0;
    const counting = (() => {
      reads++;

      return Promise.resolve(new Response('{}', { status: 503 }));
    }) as unknown as typeof fetch;
    let stop = false;
    const got = await loadRunLog('/x', 'GitHub', counting, undefined, {
      env: instant(),
      onWaiting: () => {
        stop = true;
      },
      shouldStop: () => stop,
    });

    expect(reads).toBe(1);
    expect(got.ok).toBe(false);
  });
});

describe('loadRunLog', () => {
  test('puts no time limit on a read unless asked, so Show output waits as it did', async () => {
    let signal: AbortSignal | null | undefined = null;
    const capture = ((_url: string, init?: RequestInit) => {
      signal = init?.signal;

      return Promise.resolve(
        new Response(JSON.stringify({ text: 'x', truncated: false })),
      );
    }) as unknown as typeof fetch;

    await loadRunLog('/x', 'GitHub', capture);

    expect(signal).toBeUndefined();
  });

  test('gives up on a forge that never answers, so a copy cannot hang', async () => {
    let signal: AbortSignal | undefined;
    const stalled = ((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;

      return new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal?.reason));
      });
    }) as unknown as typeof fetch;

    const got = await loadRunLog(
      '/api/v1/checks/log?x',
      'Forgejo',
      stalled,
      20,
    );

    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.message).toContain('took too long');
  });

  test('gives up on a body that stops arriving', async () => {
    const stalledBody = ((_url: string, init?: RequestInit) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason),
            );
          }),
      } as unknown as Response)) as unknown as typeof fetch;

    const got = await loadRunLog(
      '/api/v1/checks/log?x',
      'Forgejo',
      stalledBody,
      20,
    );

    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.message).toContain('took too long');
  });

  test('returns the text and whether it was cut', async () => {
    const got = await loadRunLog(
      '/x',
      'GitHub',
      respond(200, { text: 'ok\n', truncated: true }),
    );
    expect(got).toEqual({ ok: true, text: 'ok\n', truncated: true });
  });

  test('says what a refusal means in plain words, naming the forge', async () => {
    const got = (await loadRunLog(
      '/x',
      'GitHub',
      respond(403, { error: 'raw 403 body' }),
    )) as Extract<LogResult, { ok: false }>;
    expect(got.ok).toBe(false);
    expect(got.message).toBe("The GitHub credential can't read this output.");
    expect(got.kind).toBe('forbidden');
    expect(got.message).not.toContain('raw 403 body');
  });

  test('a missing log says it may have expired', async () => {
    const got = (await loadRunLog(
      '/x',
      'Forgejo',
      respond(404, { error: 'x' }),
    )) as Extract<LogResult, { ok: false }>;
    expect(got.message).toBe(
      'Forgejo has no output for this check. It may have expired.',
    );
    expect(got.kind).toBe('missing');
  });

  test('a rate limit says to try again', async () => {
    const got = (await loadRunLog('/x', 'GitHub', respond(429, {}))) as Extract<
      LogResult,
      { ok: false }
    >;
    expect(got.message).toContain('try again');
    expect(got.kind).toBe('other');
  });

  test('another status and a bad body are not offered the job link', async () => {
    const other = (await loadRunLog(
      '/x',
      'GitHub',
      respond(500, {}),
    )) as Extract<LogResult, { ok: false }>;
    expect(other.message).toBe(
      "Couldn't load the output: GitHub didn't answer (500).",
    );
    expect(other.kind).toBe('other');
  });

  test('a network failure is a message, not a throw', async () => {
    const got = (await loadRunLog('/x', 'GitHub', (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch)) as Extract<LogResult, { ok: false }>;
    expect(got.ok).toBe(false);
    expect(got.message).toContain('offline');
    expect(got.kind).toBe('other');
  });

  test('a signed-out answer is reported so the caller can sign in', async () => {
    const got = await loadRunLog('/x', 'GitHub', respond(401, {}));
    expect(got).toEqual({
      ok: false,
      signedOut: true,
      kind: 'other',
      message: 'Your session ended. Sign in again.',
    });
  });
});

describe('notePlaces', () => {
  test('says how much was kept', () => {
    expect(notePlaces()).toBe('Showing the last 256 KB of this output.');
  });
});

describe('copyLog', () => {
  test('copied through the clipboard', async () => {
    const written: string[] = [];
    const got = await copyLog('text', {
      clipboard: { writeText: async (t: string) => void written.push(t) },
      select: () => false,
    });
    expect(got).toBe('copied');
    expect(written).toEqual(['text']);
  });

  test('falls back to the selection copy when the clipboard refuses', async () => {
    const got = await copyLog('text', {
      clipboard: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
      select: () => true,
    });
    expect(got).toBe('copied');
  });

  test('falls back when there is no async clipboard at all', async () => {
    const got = await copyLog('text', {
      clipboard: undefined,
      select: () => true,
    });
    expect(got).toBe('copied');
  });

  test('when nothing can copy, the text is left selected and the caller says so', async () => {
    const got = await copyLog('text', {
      clipboard: undefined,
      select: () => false,
    });
    expect(got).toBe('selected');
  });
});

const URL9 = '/api/v1/checks/log?forge=github&fullName=a%2Fb&jobId=9';

describe('logToCopy', () => {
  test('bounds the read, so a copy cannot wait for good', async () => {
    let signal: AbortSignal | null | undefined;
    const capture = ((_url: string, init?: RequestInit) => {
      signal = init?.signal;

      return Promise.resolve(
        new Response(JSON.stringify({ text: 'x', truncated: false })),
      );
    }) as unknown as typeof fetch;

    await logToCopy(URL9, 'tail', 'GitHub', capture);

    expect(signal).toBeInstanceOf(AbortSignal);
  });

  test('is the whole log when the endpoint answers', async () => {
    const got = await logToCopy(
      URL9,
      'tail',
      'GitHub',
      respond(200, { text: 'all\n', truncated: false }),
    );

    expect(got).toEqual({ text: 'all\n', kind: 'whole', why: '' });
  });

  test('says when the server cut the log', async () => {
    const got = await logToCopy(
      URL9,
      'tail',
      'GitHub',
      respond(200, { text: 'end\n', truncated: true }),
    );

    expect(got.kind).toBe('cut');
  });

  test('an empty answer falls back to the excerpt and says the job wrote nothing', async () => {
    const got = await logToCopy(
      URL9,
      'tail',
      'GitHub',
      respond(200, { text: '', truncated: false }),
    );

    expect(got).toEqual({
      text: 'tail',
      kind: 'excerpt',
      why: 'The job wrote no output.',
    });
  });

  test('gives its own reason when the url cannot be built', async () => {
    const got = await logToCopy(null, '', 'GitHub', fetch, 'No repo.');

    expect(got.why).toBe('No repo.');
  });

  test('is the excerpt, with the reason, when the log cannot be read', async () => {
    const got = await logToCopy(URL9, 'tail', 'GitHub', respond(403, {}));

    expect(got.text).toBe('tail');
    expect(got.kind).toBe('excerpt');
    expect(got.why).toBe("The GitHub credential can't read this output.");
  });

  test('asks for a new sign-in on a 401, with nothing to copy', async () => {
    const got = await logToCopy(URL9, 'tail', 'GitHub', respond(401, {}));

    expect(got.why).toBe('Your session ended. Sign in again.');
    expect(got.text).toBe('');
  });

  test('says there is no job when there is no log url', async () => {
    const got = await logToCopy(null, 'tail', 'GitHub');

    expect(got).toMatchObject({ text: 'tail', kind: 'excerpt' });
    expect(got.why).toContain('no job');
  });
});

describe('copyStatus', () => {
  const whole = { text: 'x', kind: 'whole', why: '' } as const;
  const excerpt = { text: 'x', kind: 'excerpt', why: 'Gone.' } as const;

  test('names the output when that is what was copied', () => {
    expect(copyStatus('selected', whole, 'GitHub', 'output')).toContain(
      'The output is selected below',
    );
    expect(
      copyStatus('copied', { ...whole, kind: 'cut' }, 'GitHub', 'output'),
    ).toContain('KB of the output,');
  });

  test('plain Copied only for a whole log that landed', () => {
    expect(copyStatus('copied', whole, 'GitHub')).toBe('Copied');
  });

  test('a cut log says so', () => {
    expect(copyStatus('copied', { ...whole, kind: 'cut' }, 'GitHub')).toContain(
      'last 256 KB',
    );
  });

  test('a cut log reads as a copy, not as a view', () => {
    const said = copyStatus('copied', { ...whole, kind: 'cut' }, 'GitHub');

    expect(said).toContain('Copied the last 256 KB');
    expect(said).not.toContain('Showing');
    expect(said).toBe(
      'Copied the last 256 KB of the log, which is all the dashboard keeps. Open the job on GitHub for the rest.',
    );
  });

  test('an excerpt says it is only the excerpt, and why', () => {
    expect(copyStatus('copied', excerpt, 'GitHub')).toBe(
      'Copied the excerpt only. Gone.',
    );
  });

  test('a copy with nothing to put on the clipboard says so, with the reason', () => {
    expect(
      copyStatus('nothing', { text: '', kind: 'excerpt', why: 'Gone.' }, 'X'),
    ).toBe('Nothing was copied. Gone.');
  });

  test('a selection fallback points at the field with the log, and names both shortcuts', () => {
    const said = copyStatus('selected', whole, 'GitHub');

    expect(said).toContain('The log is selected below');
    expect(said).toContain('Ctrl+C (Cmd+C on a Mac)');
  });

  test.each([whole, excerpt, { ...whole, kind: 'cut' as const }])(
    'a selection fallback with no keyboard names no shortcut ($kind)',
    (prepared) => {
      const said = copyStatus('selected', prepared, 'GitHub', 'log', false);

      expect(said).toContain('is selected below');
      expect(said).toContain('touch and hold it, then choose Copy');
      expect(said).not.toMatch(/Ctrl|Cmd/);
    },
  );

  test('a selection fallback with only the excerpt says so, and why', () => {
    expect(copyStatus('selected', excerpt, 'GitHub')).toContain(
      'The excerpt is selected below',
    );
    expect(copyStatus('selected', excerpt, 'GitHub')).toContain('Gone.');
  });
});

describe('copyStatus for a cut log copied by hand', () => {
  test('keeps the caveat that only the last part of the log is there', () => {
    const cut = { text: 'tail', kind: 'cut' as const, why: '' };
    const said = copyStatus('selected', cut, 'GitHub');

    expect(said).toContain('The log is selected below');
    expect(said).toContain('last 256 KB');
    expect(said).toContain(
      'It is the last 256 KB of the log, which is all the dashboard keeps. Open the job on GitHub for the rest.',
    );
  });
});

describe('logSource', () => {
  const checks = { forge: 'github', fullName: 'a/b' };

  test('gives the address of the job log', () => {
    expect(logSource(checks, 31).url).toBe(logUrl(checks, 31));
    expect(logSource(checks, 31).why).toBeUndefined();
  });

  test('a check with no job has no address and no reason of its own', () => {
    expect(logSource(checks, undefined)).toEqual({ url: null });
  });

  test('no repository says so', () => {
    const none = logSource(undefined, 31);

    expect(none.url).toBeNull();
    expect(none.why).toContain('which repository');
  });
});

describe('copyPending', () => {
  const ready = Promise.resolve({
    text: 'full',
    kind: 'whole' as const,
    why: '',
  });

  test('hands the clipboard the promise before the text is known', async () => {
    const written: unknown[] = [];
    const out = await copyPending(ready, {
      clipboard: {
        writeText: async () => {
          throw new Error('not used');
        },
        write: async (items) => {
          written.push(...items);
        },
      },
      makeItem: (text) => ({ text }),
      select: () => false,
    });

    expect(out.outcome).toBe('copied');
    expect(written).toHaveLength(1);
    expect(await (written[0] as { text: Promise<string> }).text).toBe('full');
  });

  test('copies the same text another way when the item write is refused', async () => {
    const wrote: string[] = [];
    const out = await copyPending(ready, {
      clipboard: {
        writeText: async (t) => {
          wrote.push(t);
        },
        write: async () => {
          throw new Error('refused');
        },
      },
      makeItem: (text) => ({ text }),
      select: () => false,
    });

    expect(wrote).toEqual(['full']);
    expect(out.outcome).toBe('copied');
  });

  test('never writes empty text to the clipboard', async () => {
    const wrote: string[] = [];
    const items: Promise<string>[] = [];
    const empty = Promise.resolve({
      text: '',
      kind: 'excerpt' as const,
      why: 'Gone.',
    });
    const out = await copyPending(empty, {
      clipboard: {
        writeText: async (t) => {
          wrote.push(t);
        },
        write: async (list) => {
          for (const item of list)
            items.push((item as { text: Promise<string> }).text);
          await Promise.all(items);
        },
      },
      makeItem: (text) => ({ text }),
      select: () => {
        throw new Error('not used');
      },
    });

    expect(out.outcome).toBe('nothing');
    expect(wrote).toEqual([]);
    await expect(items[0]).rejects.toThrow();
  });

  test('selects the text itself when no clipboard works', async () => {
    const selected: string[] = [];
    const out = await copyPending(ready, {
      select: (t) => {
        selected.push(t);
        return true;
      },
    });

    expect(selected).toEqual(['full']);
    expect(out.outcome).toBe('copied');
  });

  test('an empty answer with a clipboard item that throws leaves no unhandled rejection', async () => {
    const seen: unknown[] = [];
    const onUnhandled = (e: unknown) => seen.push(e);
    process.on('unhandledRejection', onUnhandled);
    const empty = Promise.resolve({
      text: '',
      kind: 'whole' as const,
      why: '',
    });

    const result = await copyPending(empty, {
      clipboard: {
        writeText: async () => {},
        write: async () => {},
      },
      makeItem: () => {
        throw new Error('no item');
      },
      select: () => false,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', onUnhandled);

    expect(result.outcome).toBe('nothing');
    expect(seen).toEqual([]);
  });
});

describe('canCopyLog', () => {
  const checks = { forge: 'github', fullName: 'a/b' };

  test('a failed job whose log the repository can name', () => {
    expect(
      canCopyLog(
        { status: 'completed', conclusion: 'failure', jobId: 5 },
        checks,
      ),
    ).toBe(true);
  });

  test('not a job when no repository is named', () => {
    expect(
      canCopyLog(
        { status: 'completed', conclusion: 'failure', jobId: 5 },
        undefined,
      ),
    ).toBe(false);
  });

  test('an excerpt is enough without a log address', () => {
    expect(
      canCopyLog(
        { status: 'completed', conclusion: 'timed_out', excerpt: 'boom' },
        undefined,
      ),
    ).toBe(true);
  });

  test('not a check that did not fail', () => {
    expect(
      canCopyLog(
        {
          status: 'completed',
          conclusion: 'cancelled',
          jobId: 5,
          excerpt: 'x',
        },
        checks,
      ),
    ).toBe(false);
    expect(
      canCopyLog({ status: 'completed', conclusion: 'failure' }, checks),
    ).toBe(false);
  });
});

describe('parseLogLines', () => {
  test('classifies plain, warning, error and step header lines', () => {
    const lines = parseLogLines(
      [
        '##[group]Run tests',
        'ok everything',
        '##[warning]slow test',
        '##[error]boom',
        'error: bad thing',
        'warning: careful',
        '--- Build',
        '+++ Test',
      ].join('\n'),
    );
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ['step', 'Run tests'],
      ['plain', 'ok everything'],
      ['warning', 'slow test'],
      ['error', 'boom'],
      ['error', 'error: bad thing'],
      ['warning', 'warning: careful'],
      ['step', 'Build'],
      ['step', 'Test'],
    ]);
  });

  test('splits an ISO timestamp prefix off the line', () => {
    const [line] = parseLogLines('2026-11-13T10:00:01.123Z hello');
    expect(line).toEqual({
      kind: 'plain',
      time: '10:00:01.123',
      text: 'hello',
    });
  });

  test('shows a stamp to the millisecond, however long its fraction is', () => {
    const [a, b] = parseLogLines(
      '2026-11-13T10:00:56.1234567Z long\n2026-11-13T10:00:57Z none',
    );
    expect(a.time).toBe('10:00:56.123');
    expect(a.text).toBe('long');
    expect(b.time).toBe('10:00:57');
  });

  test('strips ANSI codes and uses red and yellow as level hints', () => {
    const lines = parseLogLines(
      '\u001b[31mfailed\u001b[0m\n\u001b[33mhmm\u001b[0m\n\u001b[32mfine\u001b[0m',
    );
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ['error', 'failed'],
      ['warning', 'hmm'],
      ['plain', 'fine'],
    ]);
  });

  test('a yellow code after a red one does not lower an error to a warning', () => {
    const [line] = parseLogLines('\u001b[31mbad \u001b[33mworse\u001b[0m');
    expect(line.kind).toBe('error');
  });

  test('keeps blank lines and ignores a trailing newline', () => {
    expect(parseLogLines('a\n\nb\n').map((l) => l.text)).toEqual([
      'a',
      '',
      'b',
    ]);
  });
});

describe('checkControl on a running job', () => {
  const running = {
    status: 'in_progress',
    conclusion: '',
    jobId: 5,
    url: 'https://x/5',
  };
  const repo = { forge: 'github', fullName: 'a/b' };

  test('a log the server says is not available opens on the forge', () => {
    expect(
      checkControl({ ...running, logAvailable: 'unavailable' }, repo),
    ).toBe('open-on-forge');
  });

  test('a log that is available, or unknown, or not stated, opens the output', () => {
    for (const logAvailable of ['available', 'unknown', undefined] as const) {
      expect(checkControl({ ...running, logAvailable }, repo)).toBe('output');
    }
  });

  test('a token the page does not recognise reads as unknown, never as no', () => {
    for (const logAvailable of [
      'false',
      'off',
      '',
      'No',
      'yes',
      'no',
      7,
      null,
    ]) {
      expect(
        checkControl({ ...running, logAvailable } as never, repo),
        String(logAvailable),
      ).toBe('output');
    }
  });

  test('no repository names no log, so the job is a plain link', () => {
    expect(checkControl(running, undefined)).toBe('link');
  });
});

describe('logAvailabilityOf', () => {
  test('passes the two known answers and calls anything else unknown', () => {
    expect(logAvailabilityOf({ logAvailable: 'available' })).toBe('available');
    expect(logAvailabilityOf({ logAvailable: 'unavailable' })).toBe(
      'unavailable',
    );
    expect(logAvailabilityOf({ logAvailable: 'unknown' })).toBe('unknown');
    expect(logAvailabilityOf({})).toBe('unknown');
    expect(logAvailabilityOf({ logAvailable: 'maybe' as never })).toBe(
      'unknown',
    );
  });
});

// The toggle says what pressing it does: with an excerpt already on screen it
// opens more, so "Show output" would read as a broken toggle (#4236). The
// visible words are short enough to keep the row on one line at 390px; the
// accessible name spells them out and still contains them (WCAG 2.5.3).
describe('outputToggleLabel', () => {
  test('closed with no excerpt offers Show output', () => {
    expect(outputToggleLabel(false, false)).toBe('Show output');
    expect(outputToggleName(false, false)).toBe('Show output');
  });

  test('closed beside a visible excerpt offers the full output', () => {
    expect(outputToggleLabel(false, true)).toBe('Full output');
    expect(outputToggleName(false, true)).toBe('Show full output');
    expect(
      outputToggleName(false, true)
        .toLowerCase()
        .includes(outputToggleLabel(false, true).toLowerCase()),
    ).toBe(true);
  });

  test('open says Hide output, whether or not there was an excerpt', () => {
    for (const excerpt of [false, true]) {
      expect(outputToggleLabel(true, excerpt)).toBe('Hide output');
      expect(outputToggleName(true, excerpt)).toBe('Hide output');
    }
  });
});

// Each line's number is its copy button (#4280). Copying takes only the line's
// text: no number, no timestamp, no Error tag.
describe('line copy', () => {
  test('copies a line’s own text and nothing else', () => {
    const [warn, err, plain] = parseLogLines(
      [
        '2026-11-13T10:00:02.000Z ##[warning]slow test',
        '2026-11-13T10:00:03.000Z ##[error]boom: exit 1',
        '  indented  text ',
      ].join('\n'),
    );
    expect(lineCopyText(warn)).toBe('slow test');
    expect(lineCopyText(err)).toBe('boom: exit 1');
    expect(lineCopyText(plain)).toBe('  indented  text ');
  });

  test('the name carries the visible number (WCAG 2.5.3)', () => {
    expect(copyLineLabel(7)).toBe('Copy line 7');
  });

  test('the announcement names the line', () => {
    expect(copyLineStatus(7, 'copied')).toBe('Line 7 copied');
    expect(copyLineStatus(7, 'selected')).toBe("Couldn't copy line 7.");
    expect(copyLineStatus(7, 'nothing')).toBe('Line 7 is empty');
  });
});

// One tab stop; the arrow keys move between the line buttons (roving tabindex).
describe('rovingLine', () => {
  test('arrows step by one and stop at the ends', () => {
    expect(rovingLine(3, 'ArrowDown', 10)).toBe(4);
    expect(rovingLine(3, 'ArrowUp', 10)).toBe(2);
    expect(rovingLine(0, 'ArrowUp', 10)).toBe(0);
    expect(rovingLine(9, 'ArrowDown', 10)).toBe(9);
  });

  test('Home and End jump to the first and last line', () => {
    expect(rovingLine(3, 'Home', 10)).toBe(0);
    expect(rovingLine(3, 'End', 10)).toBe(9);
  });

  test('PageUp and PageDown jump ten lines, clamped', () => {
    expect(rovingLine(3, 'PageDown', 100)).toBe(13);
    expect(rovingLine(95, 'PageDown', 100)).toBe(99);
    expect(rovingLine(5, 'PageUp', 100)).toBe(0);
  });

  test('other keys, and an empty log, move nothing', () => {
    expect(rovingLine(3, 'a', 10)).toBeNull();
    expect(rovingLine(3, 'Enter', 10)).toBeNull();
    expect(rovingLine(0, 'ArrowDown', 0)).toBeNull();
  });
});

// A failed log opens at its first error and says where that is (#6160).
describe('errorSummary', () => {
  test('names the first error line and counts the error lines', () => {
    const lines = parseLogLines('a\nb\nerror: one\nc\nerror: two');
    expect(errorSummary(lines)).toBe('First error on line 3. 2 error lines.');
  });

  test('says line, not lines, for one', () => {
    expect(errorSummary(parseLogLines('error: one'))).toBe(
      'First error on line 1. 1 error line.',
    );
  });

  test('uses the number the view shows after JSON is gathered', () => {
    const lines = groupJsonBlocks(parseLogLines('{\n}\nerror: one'));
    expect(errorSummary(lines)).toBe('First error on line 3. 1 error line.');
  });

  test('says nothing without an error line', () => {
    expect(errorSummary(parseLogLines('a\nwarning: b'))).toBeNull();
  });
});
