import { describe, expect, test } from 'bun:test';
import {
  type Approval,
  approvalTitle,
  approvedSentence,
  approveLabel,
  deploymentLines,
  heldRunsOf,
  runNames,
  waitingSince,
} from './approvals.js';

const run = (
  runId: number,
  name: string,
  over: Partial<Approval['runs'][number]> = {},
): Approval['runs'][number] => ({
  runId,
  name,
  url: `https://forge.example/acme/widgets/actions/runs/${runId}`,
  headSha: '4f2a9c1d0b7e6a5f4c3b2a1908f7e6d5c4b3a291',
  headOwner: 'acme',
  deployment: false,
  ...over,
});
const deploy = (runId: number, name: string) =>
  run(runId, name, { deployment: true });
const held = (...runs: Approval['runs']) => heldRunsOf({ hideId: 'a', runs });

describe('what an approval line says and offers', () => {
  test.each([
    [[run(1, 'CI')], 'Run waiting for approval', 'Approve', 'CI'],
    [
      [run(1, 'CI'), run(2, 'Lint')],
      '2 runs waiting for approval',
      'Approve all 2 runs',
      'CI and Lint',
    ],
    [
      [run(1, 'CI'), deploy(2, 'Deploy preview')],
      '1 run and 1 deployment waiting for approval',
      'Review approvals',
      'CI and Deploy preview',
    ],
    [
      [deploy(1, 'Deploy')],
      'Deployment waiting for approval',
      'Approve',
      'Deploy',
    ],
    [
      [deploy(1, 'Deploy staging'), deploy(2, 'Deploy preview')],
      '2 deployments waiting for approval',
      'Review approvals',
      'Deploy staging and Deploy preview',
    ],
  ])('%j', (runs, title, button, names) => {
    expect(approvalTitle(held(...runs))).toBe(title);
    expect(approveLabel(held(...runs))).toBe(button);
    expect(runNames(held(...runs))).toBe(names);
  });

  test('tells runs of one name apart, and keeps what an approval needs', () => {
    const runs = held(run(1, 'CI'), deploy(2, 'CI'));

    expect(runs.map((r) => r.label)).toEqual(['CI (id 1)', 'CI (id 2)']);
    expect(runs[0].deploymentUrl).toBeUndefined();
    expect(runs[1].deploymentUrl).toBe(
      'https://forge.example/acme/widgets/actions/runs/2',
    );
    expect(runs[0].headOwner).toBe('acme');
  });

  test('is as old as its longest waiting run', () => {
    expect(
      waitingSince({
        hideId: 'a',
        runs: [
          run(1, 'CI', { since: '2026-05-02T10:00:00Z' }),
          run(2, 'Lint', { since: '2026-05-01T10:00:00Z' }),
          run(3, 'Docs'),
        ],
      }),
    ).toBe('2026-05-01T10:00:00Z');
    expect(waitingSince({ hideId: 'a', runs: [run(1, 'CI')] })).toBeUndefined();
  });

  test('says what was approved, and what happens next', () => {
    expect(approvedSentence(['CI'], 'acme/widgets#8', 'GitHub')).toBe(
      'CI was approved on acme/widgets#8. Waiting for GitHub to start it.',
    );
    expect(approvedSentence(['CI', 'Lint'], 'acme/widgets#8', 'GitHub')).toBe(
      'CI and Lint were approved on acme/widgets#8. Waiting for GitHub to start them.',
    );
  });
});

describe('a line for each waiting deployment', () => {
  const waiting = (
    runId: number,
    over: Partial<Approval['runs'][number]> = {},
  ): Approval => ({
    hideId: `deployment:${runId}@4f2a9c1`,
    runs: [
      run(runId, 'Release', {
        deployment: true,
        environments: ['production'],
        ...over,
      }),
    ],
  });
  const branch = (...deploymentApprovals: Approval[]) =>
    ({
      forge: 'github',
      fullName: 'acme/widgets',
      deploymentApprovals,
    }) as never;
  const places = (...approvals: Approval[]) =>
    deploymentLines([branch(...approvals)]).map((l) => l.where);

  test('names the environments, the repository and the tag', () => {
    expect(places(waiting(1))).toEqual(['production of acme/widgets']);
    expect(
      places(
        waiting(1, { environments: ['staging', 'production'], tag: 'v1.4.0' }),
      ),
    ).toEqual(['staging and production of acme/widgets (v1.4.0)']);
    expect(places(waiting(1, { environments: undefined }))).toEqual([
      'acme/widgets',
    ]);
  });

  test('tells two waits on the same place apart by their run', () => {
    expect(places(waiting(1), waiting(2))).toEqual([
      'production of acme/widgets, run 1',
      'production of acme/widgets, run 2',
    ]);
  });

  test('keys each line by its run, and skips a row without any', () => {
    expect(
      deploymentLines([branch(waiting(7)), branch()]).map((l) => l.key),
    ).toEqual(['approval:github:acme/widgets!7']);
  });
});
