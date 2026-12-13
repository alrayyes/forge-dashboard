<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, userEvent, waitFor } from "storybook/test";
  import table from "../../../tests/generated/forge-capabilities.json";
  import { mockFetch } from "../../.storybook/mock-fetch";
  import Dashboard from "./Dashboard.svelte";
  import { KEPT_SNAPSHOT_KEY } from "./kept-snapshot";
  import type { Schema } from "./data/api.js";

  // The whole Pull requests and Bots views over a fixed snapshot: the page's
  // own code decides what each row and the filter bar draw, so a story cannot
  // drift from the app (#5873).
  const { Story } = defineMeta({
    title: "Dashboard",
    component: Dashboard,
    parameters: { layout: "fullscreen" },
  });

  // The snapshot the stories hand the page, with the pull requests as GET
  // /api/v1/dashboard sends them. `allowedActions` and `status` follow
  // internal/dashboard, which decides them for every client.
  type Pull = Schema<"PullRequest">;
  type Action = Pull["allowedActions"][number];

  const REPO = "demo-owner/demo-repo";
  const AT = "2026-01-02T00:00:00Z";

  const counts = (over: Partial<Pull["checks"]> = {}): Pull["checks"] => ({
    passed: 0,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
    ...over,
  });

  function pull(number: number, title: string, over: Partial<Pull> = {}): Pull {
    return {
      forge: "github",
      repo: REPO,
      number,
      title,
      url: `https://example.com/${REPO}/pull/${number}`,
      author: "demo-user",
      authorAvatarUrl: "",
      authorUrl: "https://example.com/demo-user",
      draft: false,
      labels: [],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: AT,
      ci: "success",
      checks: counts({ passed: 3 }),
      mergeStatus: "mergeable",
      behind: false,
      editedByOthers: false,
      headSha: `sha${number}`,
      kind: "regular",
      baseBranch: "main",
      headBranch: `change-${number}`,
      crossRepository: false,
      stack: null,
      stackedOn: null,
      stackChildren: [],
      requestedReviewerLogins: [],
      awaitingWorkflowApproval: false,
      runAwaitingApproval: null,
      checksIncomplete: false,
      reviewComments: 0,
      conversationComments: 0,
      closesIssues: [],
      refsIssues: [],
      mentionsIssues: [],
      unresolvedThreads: 0,
      reviewRequestedFromMe: false,
      empty: false,
      allowedActions: [{ action: "merge", primary: true }, { action: "close" }],
      status: null,
      readyToMerge: false,
      failingCi: false,
      outOfDate: false,
      greenBehindBase: false,
      needsReview: false,
      autoUpdate: { enabled: false, source: "none", unavailable: "" },
      ...over,
    } as Pull;
  }

  const blockedMerge = (
    code: string,
    message: string,
    next: string,
  ): Action & { blocked: object } =>
    ({ action: "merge", blocked: { code, message, next } }) as Action & {
      blocked: object;
    };

  /** A row Merge is held back on, with the reason as its status. */
  function held(
    number: number,
    title: string,
    merge: ReturnType<typeof blockedMerge>,
    over: Partial<Pull> = {},
    rest: Action[] = [],
  ) {
    return pull(number, title, {
      allowedActions: [merge, { action: "close" }, ...rest],
      status: merge.blocked as Pull["status"],
      ...over,
    });
  }

  const pending = () =>
    blockedMerge("checks_pending", "Waiting for CI to finish", "");

  const running = {
    ci: "pending",
    mergeStatus: "blocked",
    checks: counts({ passed: 1, running: 2 }),
  } as const;

  const PULLS = {
    passing: pull(1, "Add a health endpoint", { readyToMerge: true }),
    running: held(2, "Cache the repository list", pending(), running, [
      { action: "auto_merge" },
      { action: "cancel_run" },
    ]),
    failed: held(
      3,
      "Rework the retry loop",
      blockedMerge("checks_failing", "Blocked, CI is failing", ""),
      {
        ci: "failure",
        checks: counts({ passed: 2, failed: 1 }),
        mergeStatus: "blocked",
        failingCi: true,
      },
      [{ action: "auto_merge" }, { action: "rerun_checks" }],
    ),
    conflict: held(
      4,
      "Rename the config keys",
      blockedMerge(
        "conflict",
        "Merge conflict",
        "Resolve it on the forge to unlock Merge",
      ),
      { mergeStatus: "conflicting", conflictConfirmed: true },
    ),
    behind: (() => {
      const merge = blockedMerge("behind", "Behind the base branch", "");
      return held(
        5,
        "Document the webhook setup",
        merge,
        {
          mergeStatus: "blocked",
          behind: true,
          outOfDate: true,
          greenBehindBase: true,
          status: {
            ...merge.blocked,
            action: "update_branch",
          } as Pull["status"],
        },
        [{ action: "update_branch", primary: true }, { action: "auto_merge" }],
      );
    })(),
    nothingToMerge: pull(6, "Bump the base image", {
      empty: true,
      allowedActions: [{ action: "close", primary: true }],
      status: {
        code: "already_up_to_date",
        message:
          "Nothing to merge: the branch is already on the target branch.",
        next: "Close it. There is nothing left to land.",
      },
    }),
    autoMerge: held(
      7,
      "Show the queue length",
      pending(),
      {
        ...running,
        autoMergeEnabled: true,
        autoMerge: {
          state: "waiting",
          code: "checks_pending",
          message: "Waiting for CI",
        },
      },
      [{ action: "cancel_auto_merge" }, { action: "cancel_run" }],
    ),
    bot: pull(8, "build(deps): bump vite from 7.0.0 to 7.0.1", {
      author: "dependabot[bot]",
      authorUrl: "https://example.com/apps/dependabot",
      kind: "dependency",
      headBranch: "dependabot/npm_and_yarn/vite-7.0.1",
      readyToMerge: true,
      allowedActions: [
        { action: "merge", primary: true },
        { action: "close" },
        { action: "dependabot_rebase" },
        { action: "dependabot_recreate" },
      ],
    }),
  };

  const snapshot = (pullRequests: Pull[]) => ({
    queuedActions: [],
    autoMerged: [],
    openIssueCount: 0,
    hideDependencyDashboard: false,
    ignoredTitlesSet: false,
    firstRefreshDone: true,
    navCounts: null,
    countsByKind: null,
    mainBranchPage: null,
    mainBranches: null,
    generatedAt: AT,
    recentlyStarted: false,
    readIntervalSeconds: 300,
    hiddenDrafts: 0,
    hiddenDraftsByPage: null,
    hiddenDraftsByKind: null,
    forges: [
      {
        forge: "github",
        reachable: true,
        repoCount: 1,
        capabilities: table.forges.github,
      },
    ],
    pullRequests,
    issues: [],
    repos: [],
  });

  // No server and no stream: the page keeps the snapshot it first read. The
  // stories share one tab, so the rows the last story kept are not the next
  // story's to draw before its own answer.
  function serve(pulls: (typeof PULLS)[keyof typeof PULLS][]) {
    return () => {
      sessionStorage.removeItem(KEPT_SNAPSHOT_KEY);
      const source = window.EventSource;
      window.EventSource = undefined as unknown as typeof EventSource;
      const restore = mockFetch([
        { match: /\/api\/v1\/pull-requests\/merge/, hang: true },
        { match: /\/api\/v1\/dashboard/, body: snapshot(pulls) },
        { match: /\/api\/v1\//, status: 404 },
      ]);
      return () => {
        restore();
        sessionStorage.removeItem(KEPT_SNAPSHOT_KEY);
        window.EventSource = source;
      };
    };
  }

  const row = (root: HTMLElement, title: string) =>
    root
      .querySelector(`#pr-rows button.title[aria-label$=" ${title}"]`)
      ?.closest<HTMLElement>(".row") ?? null;

  async function drawn(root: HTMLElement, ...titles: string[]) {
    await waitFor(
      () => {
        for (const title of titles) expect(row(root, title)).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    return row(root, titles[0]) as HTMLElement;
  }

  const clean = async (root: HTMLElement) =>
    expect((await axe.run(root)).violations).toEqual([]);

  const button = (root: HTMLElement, name: RegExp) =>
    [...root.querySelectorAll("button")].find(
      (b) =>
        b.checkVisibility() &&
        name.test(b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""),
    );

  const ALL = Object.values(PULLS);
</script>

<!-- A row per state. Each check names what sets the state apart. -->
<Story
  name="Passing and mergeable"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.passing])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.passing.title);
    await expect(button(found, /^merge/i)).toBeDefined();
    await clean(canvasElement);
  }}
/>

<Story
  name="Checks running"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.running])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.running.title);
    await expect(found.textContent).toMatch(/running/i);
    await expect(button(found, /^auto-merge$/i)).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await clean(canvasElement);
  }}
/>

<Story
  name="Checks failed"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.failed])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.failed.title);
    await expect(found.textContent).toMatch(/fail/i);
    await expect(button(found, /^merge/i)).toBeUndefined();
    await clean(canvasElement);
  }}
/>

<Story
  name="Merge conflict"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.conflict])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.conflict.title);
    await expect(found.textContent).toMatch(/conflict/i);
    await clean(canvasElement);
  }}
/>

<Story
  name="Behind the base branch"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.behind])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.behind.title);
    await expect(button(found, /update/i)).toBeDefined();
    await clean(canvasElement);
  }}
/>

<Story
  name="Nothing to merge"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.nothingToMerge])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.nothingToMerge.title);
    await expect(found.textContent).toContain("Nothing to merge");
    await clean(canvasElement);
  }}
/>

<!-- The merge request never answers, so the row stays merging. -->
<Story
  name="Merging"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.passing])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.passing.title);
    await userEvent.click(button(found, /^merge/i) as HTMLElement);
    // A confirmation, where the page asks for one, is a second press.
    const confirm = button(canvasElement, /^confirm/i);
    if (confirm) await userEvent.click(confirm);
    await waitFor(() =>
      expect(row(canvasElement, PULLS.passing.title)?.textContent).toMatch(
        /merging/i,
      ),
    );
    await clean(canvasElement);
  }}
/>

<Story
  name="Waiting for CI with auto-merge on"
  args={{ view: "pulls" }}
  beforeEach={serve([PULLS.autoMerge])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.autoMerge.title);
    // The switch, on, is all the row draws for a plain wait (#5886): the
    // words are in the pop-up.
    await expect(button(found, /^auto-merge$/i)).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await clean(canvasElement);
    await userEvent.click(
      found.querySelector<HTMLElement>("button.title") as HTMLElement,
    );
    await waitFor(() => {
      const popup = canvasElement.ownerDocument.querySelector("dialog[open]");
      expect(
        popup?.querySelector('[role="switch"][aria-checked="true"]'),
      ).toHaveTextContent("Auto-merge");
      expect(popup).toHaveTextContent("Waiting for CI");
    });
  }}
/>

<Story
  name="Bot pull request"
  args={{ view: "bots" }}
  beforeEach={serve([PULLS.bot])}
  play={async ({ canvasElement }) => {
    const found = await drawn(canvasElement, PULLS.bot.title);
    await expect(found.querySelector(".author-name")).toHaveTextContent(
      "dependabot",
    );
    await expect(button(found, /^merge/i)).toBeDefined();
    await clean(canvasElement);
  }}
/>

<Story
  name="Pull request list"
  args={{ view: "pulls" }}
  beforeEach={serve(ALL)}
  play={async ({ canvasElement }) => {
    await drawn(
      canvasElement,
      PULLS.passing.title,
      PULLS.failed.title,
      PULLS.conflict.title,
      PULLS.behind.title,
    );
    await clean(canvasElement);
  }}
/>

<Story
  name="Filter bar"
  args={{ view: "pulls" }}
  beforeEach={serve(ALL)}
  play={async ({ canvasElement }) => {
    await drawn(canvasElement, PULLS.passing.title);
    const bar = canvasElement.querySelector<HTMLElement>(".filter-bar");
    await expect(bar?.checkVisibility()).toBe(true);
    await expect(
      bar?.querySelector('[data-group="ci"] [data-pill="all"]'),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      canvasElement.querySelector("#result-count")?.textContent,
    ).toContain("pull request");
    await clean(bar as HTMLElement);
  }}
/>
