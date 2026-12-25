/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  DashboardStore,
  type Snapshot,
  type SnapshotPage,
} from './dashboard-store.svelte';
import { latestIssues } from './issues-landed';

type Forge = { forge: string; reachable?: boolean; starting?: boolean };
type Pull = { number: number; kind?: string };
type Issue = { number: number };
type Data = Snapshot<Forge, Pull, Issue>;

const T1 = '2026-01-02T10:00:00Z';
const T2 = '2026-01-02T10:01:00Z';
const T3 = '2026-01-02T10:02:00Z';
const ZERO = '0001-01-01T00:00:00Z';

const data = (more: Partial<Data> = {}): Data => ({
  generatedAt: T1,
  ...more,
});

function harness() {
  const store = new DashboardStore<Forge, Pull, Issue>();
  const log: string[] = [];
  const state = {
    paused: false as boolean,
    kind: null as string | null,
    botChanged: new Set<string>(),
  };
  const drawn: Parameters<SnapshotPage<Forge, Pull, Issue, Data>['draw']>[0][] =
    [];
  const recovered: string[][] = [];
  const seqs: (number | undefined)[] = [];
  // What the page was handed to draw, by update.
  const view = (i: number) => {
    const v = drawn[i];
    if (!v) throw new Error(`no draw ${i}`);
    return v;
  };
  const page: SnapshotPage<Forge, Pull, Issue, Data> = {
    kind: () => state.kind,
    paused: () => state.paused,
    accept: () => {
      log.push(`accept at ${store.generatedAt}`);
    },
    forgesSent: () => {
      log.push(`forges sent, store has ${store.forges.length}`);
    },
    forgesRead: (back) => {
      recovered.push(back.map((f) => f.forge));
      log.push(
        `forges read, store has ${store.forges.length}, settings ${store.issueSettingsKnown}`,
      );
    },
    overlay: (pulls, _data, startedSeq) => {
      seqs.push(startedSeq);
      log.push(`overlay, settings ${store.issueSettingsKnown}`);
      return pulls.map((p) => ({ ...p, number: p.number + 100 }));
    },
    counted: (pulls) => {
      log.push(
        `counted ${pulls.length}, drafts ${store.hiddenDrafts}, hidden ${store.hiddenPullRequests}`,
      );
    },
    settle: (pulls, startedSeq) => {
      seqs.push(startedSeq);
      log.push(`settle ${pulls.length}, store has ${store.pulls.length}`);
      return state.botChanged;
    },
    pullsStored: () => {
      log.push(
        `pulls stored ${store.pulls.length}, issues ${store.issues.length}`,
      );
    },
    draw: (view) => {
      drawn.push(view);
      log.push(
        `draw, issues ${store.issues.length}, known ${store.listKnown}, repos ${store.repos.size}`,
      );
    },
  };
  return {
    store,
    log,
    state,
    view,
    recovered,
    seqs,
    apply: (more: Partial<Data> = {}, userAsked?: boolean, seq?: number) =>
      store.apply(data(more), page, userAsked, seq),
    page,
  };
}

describe('the one handler', () => {
  test('says when a page is switched to be kept, and only then', () => {
    const h = harness();
    const kept = { pullRequests: true, bots: false };
    h.apply({});
    h.apply({ generatedAt: T2, pageAutoUpdate: kept });
    h.apply({ generatedAt: T3, pageAutoUpdate: { ...kept } });

    expect([0, 1, 2].map((i) => h.view(i).pageKeptChanged)).toEqual([
      false,
      true,
      false,
    ]);
    expect(h.store.pageAutoUpdate).toEqual(kept);
  });

  test('starts empty', () => {
    const { store } = harness();
    expect(store.generatedAt).toBeNull();
    expect(store.refreshedKnown).toBe(false);
    expect(store.liveUpdatedAt).toBeNull();
    expect(store.forges).toEqual([]);
    expect(store.pulls).toEqual([]);
    expect(store.issues).toEqual([]);
    expect(store.listKnown).toBe(false);
    expect(store.issueSettingsKnown).toBe(false);
    expect(store.settingsHiddenIssues).toBe(0);
  });

  test('writes the store and calls the page in order', () => {
    const h = harness();
    h.apply({
      forges: [{ forge: 'a' }],
      pullRequests: [{ number: 1 }],
      issues: [{ number: 2 }],
      repos: [
        { forge: 'github', fullName: 'o/r', url: 'u', hasWebhook: false },
      ],
    });
    expect(h.log).toEqual([
      'accept at null',
      'forges sent, store has 0',
      'forges read, store has 1, settings false',
      'overlay, settings true',
      'counted 1, drafts 0, hidden 0',
      'settle 1, store has 0',
      'pulls stored 1, issues 0',
      'draw, issues 1, known true, repos 1',
    ]);
    expect(h.store.pulls).toEqual([{ number: 101 }]);
    expect([...h.store.repos.keys()]).toHaveLength(1);
  });

  test('hands the page what it needs to draw', () => {
    const h = harness();
    h.state.botChanged = new Set(['x']);
    h.apply({ pullRequests: [{ number: 1 }] }, true);
    const view = h.view(0);
    expect(view.userAsked).toBe(true);
    expect(view.botChanged).toEqual(new Set(['x']));
    expect(view.reachabilityChanged).toBe(false);
    expect(view.data.generatedAt).toBe(T1);
  });

  test('an update not asked for says so', () => {
    const h = harness();
    h.apply();
    expect(h.view(0).userAsked).toBe(false);
  });

  test('says which fetch the rows came from to whoever reads row actions', () => {
    const h = harness();
    h.apply({}, false, 7);
    expect(h.seqs).toEqual([7, 7]);
  });

  test('an older snapshot changes nothing', () => {
    const h = harness();
    h.apply({ generatedAt: T2, pullRequests: [{ number: 1 }] });
    h.log.length = 0;
    h.apply({ generatedAt: T1, pullRequests: [] });
    expect(h.log).toEqual([]);
    expect(h.store.pulls).toHaveLength(1);
    expect(h.store.generatedAt).toBe(T2);
  });

  test('says whether the snapshot was taken or left as older', () => {
    const h = harness();
    expect(h.apply({ generatedAt: T2 })).toBe(true);
    expect(h.apply({ generatedAt: T1 })).toBe(false);
  });

  test('says when the issue settings changed under rows already drawn', () => {
    const h = harness();
    h.apply({});
    h.apply({ hideDependencyDashboard: true });
    h.apply({ hideDependencyDashboard: true });
    h.apply({ ignoredTitlesSet: true, hideDependencyDashboard: true });
    expect([0, 1, 2, 3].map((i) => h.view(i).issueSettingsChanged)).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  test('a snapshot of the same time is applied', () => {
    const h = harness();
    h.apply({ pullRequests: [{ number: 1 }] });
    h.apply({ pullRequests: [] });
    expect(h.store.pulls).toEqual([]);
  });

  test('a snapshot before the first refresh carries no time', () => {
    const h = harness();
    h.apply({ generatedAt: ZERO });
    expect(h.store.refreshedKnown).toBe(false);
    expect(h.store.generatedAt).toBeNull();
    expect(h.store.liveUpdatedAt).toBeNull();
    h.apply({ generatedAt: T1 });
    expect(h.store.refreshedKnown).toBe(true);
    expect(h.store.liveUpdatedAt).toBe(T1);
  });
});

describe('the time of what is on screen', () => {
  test('holds still while updates are paused, and resume moves it', () => {
    const h = harness();
    h.apply();
    h.state.paused = true;
    h.apply({ generatedAt: T2 });
    h.apply({ generatedAt: T3 });
    expect(h.store.liveUpdatedAt).toBe(T1);
    expect(h.store.generatedAt).toBe(T3);
    h.store.resume();
    expect(h.store.liveUpdatedAt).toBe(T3);
  });

  test('resume with nothing held leaves it', () => {
    const h = harness();
    h.apply();
    h.store.resume();
    expect(h.store.liveUpdatedAt).toBe(T1);
  });

  test('the first time lands even when paused', () => {
    const h = harness();
    h.state.paused = true;
    h.apply();
    expect(h.store.liveUpdatedAt).toBe(T1);
  });

  test('a read the user asked for moves it and drops the held one', () => {
    const h = harness();
    h.apply();
    h.state.paused = true;
    h.apply({ generatedAt: T2 });
    h.apply({ generatedAt: T3 }, true);
    expect(h.store.liveUpdatedAt).toBe(T3);
    h.store.resume();
    expect(h.store.liveUpdatedAt).toBe(T3);
  });
});

describe('a read just before the snapshot (#6823)', () => {
  const entry = (freshestReadAt: string) => ({
    forge: 'a',
    reachable: false,
    freshestReadAt,
  });
  const marked = (freshestReadAt: string) => {
    const h = harness();
    h.apply({ generatedAt: T2, forges: [entry(freshestReadAt)] as Forge[] });
    return (h.store.forges[0] as { freshRead?: boolean }).freshRead;
  };

  test('marks the forge once, from the snapshot time', () => {
    expect(marked('2026-01-02T10:00:30Z')).toBe(true);
    expect(marked('2026-01-02T10:00:00Z')).toBeUndefined();
  });

  test('59.999s before the snapshot is fresh, 60s is not', () => {
    expect(marked('2026-01-02T10:00:00.001Z')).toBe(true);
    expect(marked('2026-01-02T10:00:00.000Z')).toBeUndefined();
  });

  test('a read after the snapshot is not fresh', () => {
    expect(marked('2026-01-02T10:01:00.001Z')).toBeUndefined();
  });

  test('a snapshot with no time marks nothing', () => {
    const h = harness();
    h.apply({ generatedAt: '', forges: [entry(T1)] as Forge[] });
    expect(
      (h.store.forges[0] as { freshRead?: boolean }).freshRead,
    ).toBeUndefined();
  });
});

describe('forges', () => {
  const up = (forge: string) => ({ forge, reachable: true });
  const down = (forge: string) => ({ forge, reachable: false });
  const starting = (forge: string) => ({
    forge,
    reachable: false,
    starting: true,
  });
  const change = (first: Forge[], next: Forge[]) => {
    const h = harness();
    h.apply({ forges: first });
    h.apply({ forges: next });
    return {
      recovered: h.recovered[1],
      changed: h.view(1).reachabilityChanged,
    };
  };

  test('one that answers again is recovered, and rows are redrawn', () => {
    expect(change([down('a'), up('b')], [up('a'), up('b')])).toEqual({
      recovered: ['a'],
      changed: true,
    });
  });

  test('one that goes down redraws the rows', () => {
    expect(change([up('a')], [down('a')])).toEqual({
      recovered: [],
      changed: true,
    });
  });

  test('one that stays down changes nothing', () => {
    expect(change([down('a')], [down('a')])).toEqual({
      recovered: [],
      changed: false,
    });
  });

  test('finishing starting up is not a recovery', () => {
    expect(change([starting('a')], [up('a')])).toEqual({
      recovered: [],
      changed: true,
    });
  });

  test('starting up that turns into an outage redraws the rows', () => {
    expect(change([starting('a')], [down('a')])).toEqual({
      recovered: [],
      changed: true,
    });
  });

  test('still starting changes nothing', () => {
    expect(change([starting('a')], [starting('a')])).toEqual({
      recovered: [],
      changed: false,
    });
  });

  test('keeps the forges and whether the server just restarted', () => {
    const h = harness();
    h.apply({ forges: [up('a')], recentlyStarted: true });
    expect(h.store.forges).toEqual([up('a')]);
    expect(h.store.recentlyStarted).toBe(true);
    h.apply();
    expect(h.store.forges).toEqual([]);
    expect(h.store.recentlyStarted).toBe(false);
  });

  test('keeps the shared failure the server reports, and drops it when absent', () => {
    const h = harness();
    h.apply({
      forges: [up('a')],
      sharedFailure: { looksLocal: true, signals: ['dns' as const] },
    });
    expect(h.store.sharedFailure).toEqual({
      looksLocal: true,
      signals: ['dns' as const],
    });
    h.apply({ forges: [up('a')] });
    expect(h.store.sharedFailure).toBeUndefined();
  });
});

describe('what the snapshot says about this viewer', () => {
  test('keeps the issue settings', () => {
    const h = harness();
    h.apply({
      hideDependencyDashboard: true,
      ignoredTitlesSet: true,
      settingsHiddenIssueCount: 3,
    });
    expect(h.store.issueSettingsKnown).toBe(true);
    expect(h.store.settingsHideDependencyDashboard).toBe(true);
    expect(h.store.settingsIgnoreTitles).toBe(true);
    expect(h.store.settingsHiddenIssues).toBe(3);
    h.apply();
    expect(h.store.settingsHideDependencyDashboard).toBe(false);
    expect(h.store.settingsIgnoreTitles).toBe(false);
    expect(h.store.settingsHiddenIssues).toBe(0);
  });

  const all = [
    { number: 1 },
    { number: 2, kind: 'release' },
    { number: 3, kind: 'dependency' },
  ];
  const counts = { regular: 4, release: 5, dependency: 6 };
  for (const [kind, number, drafts] of [
    [null, 101, 4],
    ['release', 102, 5],
    ['dependency', 103, 6],
  ] as const) {
    test(`the ${kind ?? 'pull request'} page keeps its own rows and counts`, () => {
      const h = harness();
      h.state.kind = kind;
      h.apply({
        pullRequests: all,
        hiddenDraftsByKind: counts,
        hiddenPullRequests: 2,
      });
      expect(h.store.pulls.map((p) => p.number)).toEqual([number]);
      expect(h.store.hiddenDrafts).toBe(drafts);
      expect(h.store.hiddenPullRequests).toBe(2);
      expect(h.log).toContain(`counted 1, drafts ${drafts}, hidden 2`);
    });
  }

  test('counts nothing hidden when the server sends no count', () => {
    const h = harness();
    h.apply({ hiddenDraftsByKind: counts, hiddenPullRequests: 2 });
    h.apply();
    expect(h.store.hiddenDrafts).toBe(0);
    expect(h.store.hiddenPullRequests).toBe(0);
  });

  test('publishes the issues of a snapshot for dialogs drawn outside the page', () => {
    const h = harness();
    h.apply({ issues: [{ number: 4 }, { number: 9 }] });
    expect(latestIssues().map((i) => i.number)).toEqual([4, 9]);
  });
});
