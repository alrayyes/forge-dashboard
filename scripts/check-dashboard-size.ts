// web/src/lib/page/Dashboard.svelte is being split by job (#5182), which has no
// line limit on purpose. So this is a ratchet, not a cap: a change may not
// leave the file longer than it was where the change branched off its base:
// the pull request's base branch in CI (DASHBOARD_SIZE_BASE_REF), else main. The
// size is read from git, not from a committed number, which every pull request
// that touched the file had to edit and so conflicted on (#6374). Run by
// `bun run lint:dashboard-size` (lefthook, ci.yml); CI needs the full history.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FILE = 'web/src/lib/page/Dashboard.svelte';
// Where it was before the move into page/ (#9269), for a base older than that.
const FORMER = 'web/src/lib/Dashboard.svelte';
// Empty outside a pull request.
const BRANCH = process.env.DASHBOARD_SIZE_BASE_REF || 'main';
const BASE = `origin/${BRANCH}`;

// What `wc -l` prints: the number of newlines.
export function countLines(text: string): number {
  return text.split('\n').length - 1;
}

// null when the file did not grow, else the reason it fails.
export function judge(count: number, base: number): string | null {
  if (count <= base) return null;
  return (
    `${FILE} has ${count} lines, ${count - base} more than the ${base} it ` +
    'had at the base. Move a job out of it instead of adding to it (#5182).'
  );
}

function git(root: string, ...args: string[]): string {
  const p = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (p.status !== 0) {
    console.error(
      `git ${args.join(' ')} failed: ${(p.stderr ?? '').trim()}\n` +
        `The check compares with ${BASE}: run \`git fetch origin ${BRANCH}\` ` +
        '(and `git fetch --unshallow` in a shallow clone).',
    );
    process.exit(1);
  }
  return p.stdout;
}

function textAt(root: string, commit: string): string {
  const there = git(root, 'ls-tree', '--name-only', commit, '--', FILE) !== '';
  return git(root, 'show', `${commit}:${there ? FILE : FORMER}`);
}

// The commit the change is measured from: where HEAD left the base. On main
// itself that is HEAD, so the last commit is measured against its parent.
function baseCommit(root: string, text: string): string {
  const fork = git(root, 'merge-base', 'HEAD', BASE).trim();
  const head = git(root, 'rev-parse', 'HEAD').trim();
  if (fork === head && textAt(root, 'HEAD') === text) {
    return 'HEAD^';
  }
  return fork;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // DASHBOARD_SIZE_ROOT lets the tests run against a temp repository.
  const root =
    process.env.DASHBOARD_SIZE_ROOT ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const text = readFileSync(path.join(root, FILE), 'utf8');
  const base = textAt(root, baseCommit(root, text));
  const failure = judge(countLines(text), countLines(base));
  if (failure) {
    console.error(failure);
    process.exit(1);
  }
}
