import './.storybook/app-styles.ts';
import {
  afterAll,
  afterEach,
  beforeEach,
  type RunnerTestFile,
  type RunnerTestSuite,
} from 'vitest';
import { cdp, commands } from 'vitest/browser';
import baseline from '../tests/mock-spec-component-baseline.json';
import { installMockSpecGuard, takeProblems } from './mock-spec-guard.ts';

declare module 'vitest/browser' {
  interface BrowserCommands {
    parkPointer: () => Promise<void>;
    resetPermissions: () => Promise<void>;
    mockSpecRecording: () => Promise<boolean>;
    recordMockSpec: (file: string, keys: string[]) => Promise<void>;
  }
}

// Each mocked /api/ answer is checked against api/openapi.yaml
// (mock-spec-guard.ts). The mismatches that predate the check are listed per
// file in tests/mock-spec-component-baseline.json. Any other fails the test,
// and an entry the file no longer produces fails the file, so fixed mocks
// leave the list. Nothing stops an entry being added: that is for review.
// MOCK_SPEC_RECORD=1 rewrites the entries of the files that ran.
installMockSpecGuard();
const known: Record<string, string[] | undefined> = baseline;
const found = new Set<string>();
let testFile: RunnerTestFile | undefined;

async function mismatches(): Promise<string[]> {
  const allowed = new Set(known[`web/${testFile?.name}`]);
  const fresh = new Map<string, string>();
  for (const { key, detail } of await takeProblems()) {
    found.add(key);
    if (!allowed.has(key)) fresh.set(key, `  ${key}\n    ${detail}`);
  }
  return [...fresh.values()];
}

function mismatchError(lines: string[]): Error {
  return new Error(
    `A mock does not match api/openapi.yaml:\n${lines.join('\n')}\nFix the mock, or the spec if the API is meant to change.`,
  );
}

function everyTestPassed(suite: RunnerTestSuite): boolean {
  return suite.tasks.every((task) =>
    task.type === 'suite'
      ? everyTestPassed(task)
      : task.result?.state === 'pass',
  );
}

beforeEach(({ task }) => {
  testFile = task.file;
});
afterEach(async () => {
  const lines = await mismatches();
  if (lines.length > 0 && !(await commands.mockSpecRecording()))
    throw mismatchError(lines);
});
afterAll(async () => {
  if (!testFile) return;
  // Answers that arrived after their test ended.
  const lines = await mismatches();
  // A skipped or failed test may not have reached its mock, so only a whole,
  // passing run says which entries are left. A file with entries declares no
  // skips (scripts/mock-spec-baseline.test.ts).
  const whole = everyTestPassed(testFile);
  const file = `web/${testFile.name}`;
  if (await commands.mockSpecRecording()) {
    // A partial run only adds: it can't tell that an entry is gone.
    await commands.recordMockSpec(file, [
      ...(whole ? found : new Set([...(known[file] ?? []), ...found])),
    ]);
    return;
  }
  if (lines.length > 0) throw mismatchError(lines);
  const stale = (known[file] ?? []).filter((key) => !found.has(key));
  if (whole && stale.length > 0) {
    throw new Error(
      `tests/mock-spec-component-baseline.json lists what ${file} no longer produces:\n  ${stale.join('\n  ')}\nRemove them.`,
    );
  }
});

// Cookies and storage outlive the file that wrote them, and Vitest orders files
// by how they went last time. A saved author pick left behind drew a line above
// the Insights cards once the closed items were read, and failed the layout
// tests in whichever file came next (#9010). Each file starts with none of it.
for (const cookie of document.cookie.split(';')) {
  const name = cookie.split('=')[0].trim();
  // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
  if (name) document.cookie = `${name}=; max-age=0; path=/`;
}
localStorage.clear();
sessionStorage.clear();

// Above phone width the list pages' filters start shut (#5896). Most tests are
// about the filters themselves, so each starts as a reader who left them open.
// A test about the Filters button shuts them again.
beforeEach(() => {
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
});

// So no test's page is drawn under a pointer that an earlier one left behind:
// see parkPointer in vitest.config.ts.
beforeEach(() => commands.parkPointer());

// Nor does it hold a permission an earlier one was granted: see
// resetPermissions in vitest.config.ts. A test that needs one asks for it.
beforeEach(() => commands.resetPermissions());

// Touch emulation belongs to the page too, and pick-row-press leaves it on. A
// later file then sees (hover: none), and CSS gated on (hover: hover), such as
// a pill's tip, never shows (#8413). Every test starts with it off.
beforeEach(async () => {
  await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
});
