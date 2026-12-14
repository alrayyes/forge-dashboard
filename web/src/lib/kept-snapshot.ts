import { type TabStorage, tabStorage } from './tab-storage';

// Every page is a full page load, so a page's rows wait for the first answer
// before they draw. The last answer is kept in this tab and drawn on the first
// frame, marked as from before, until the first fresh answer replaces it in
// place. Like the nav counts hint (nav-counts-hint.ts) it lives in the tab
// only: never read from another one, and gone with the session.
export const KEPT_SNAPSHOT_KEY = 'forge-dashboard.kept-snapshot';

// Bump when the answer's shape changes, so an older tab's copy is not drawn.
const KEPT_SNAPSHOT_VERSION = 1;

// True from the draw of the kept rows until the server answers. Here rather
// than in the .svelte.ts module so the filters can read it in a unit test.
export const keptRows = { painted: false };

export type KeptAnswer = {
  generatedAt: string;
  firstRefreshDone?: boolean;
  // These belong to the answer that carried them: a toast said once, and the
  // requests that were queued then.
  autoMerged?: unknown;
  queuedActions?: unknown;
};

export function keepAnswer(
  answer: KeptAnswer,
  storage: TabStorage | undefined = tabStorage(),
): void {
  if (!storage || answer.firstRefreshDone === false) return;
  const { autoMerged: _toast, queuedActions: _queued, ...rest } = answer;
  try {
    storage.setItem(
      KEPT_SNAPSHOT_KEY,
      JSON.stringify({ version: KEPT_SNAPSHOT_VERSION, answer: rest }),
    );
  } catch {
    // Too big or blocked: the next page just waits for its first answer.
  }
}

export function readKeptAnswer<S extends KeptAnswer>(
  storage: TabStorage | undefined = tabStorage(),
): S | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEPT_SNAPSHOT_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { version, answer } = parsed as {
      version?: unknown;
      answer?: unknown;
    };
    if (version !== KEPT_SNAPSHOT_VERSION) return null;
    if (typeof answer !== 'object' || answer === null) return null;
    const { generatedAt } = answer as { generatedAt?: unknown };
    return typeof generatedAt === 'string' ? (answer as S) : null;
  } catch {
    return null;
  }
}

export function forgetKeptAnswer(
  storage: TabStorage | undefined = tabStorage(),
): void {
  try {
    storage?.removeItem(KEPT_SNAPSHOT_KEY);
  } catch {
    // Nothing kept that could be read anyway.
  }
}
