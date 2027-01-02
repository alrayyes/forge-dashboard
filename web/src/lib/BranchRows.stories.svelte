<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, waitFor, within } from "storybook/test";
  import { mockFetch } from "../../.storybook/mock-fetch";
  // The page under test is a route; it is mounted from src/lib so it sits
  // beside the other stories.
  import BranchesPage from "../routes/(app)/+page.svelte";
  import type { MainBranch, MainBranches } from "./main-branches";
  import { resetDashboardRead } from "./data/dashboard-read.svelte.js";

  const { Story } = defineMeta({
    title: "BranchRows",
    component: BranchesPage,
    parameters: { layout: "fullscreen" },
  });

  const ago = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();

  // A dummy picture, so an author without one stands out.
  const AVATAR =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8'%3E%3Crect width='8' height='8' fill='%23567'/%3E%3C/svg%3E";

  const commit = (
    extra: Partial<NonNullable<MainBranch["commit"]>> = {},
  ): NonNullable<MainBranch["commit"]> => ({
    sha: "d98f3c2",
    fullSha: "d98f3c2a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e",
    url: "https://example.com/demo/widgets/commit/d98f3c2",
    subject: "fix: retry a dropped connection once before giving up",
    author: "demo-owner",
    authorUrl: "https://example.com/demo-owner",
    authorAvatarUrl: AVATAR,
    committedAt: ago(7),
    ...extra,
  });

  const row = (extra: Partial<MainBranch> = {}): MainBranch => ({
    forge: "github",
    fullName: "demo/widgets",
    url: "https://example.com/demo/widgets",
    branch: "main",
    status: "passed",
    commit: commit(),
    failingJobs: [],
    finishedAt: ago(5),
    durationSeconds: 80,
    runUrl: "https://example.com/demo/widgets/actions/runs/1",
    checks: { passed: 2, running: 0, waiting: 0, failed: 0 },
    latestRelease: null,
    staleSince: null,
    advisories: { state: "unknown", count: 0 },
    ...extra,
  });

  const unfinished = {
    status: "running",
    finishedAt: null,
    durationSeconds: null,
  } as const;

  const noRun = {
    status: "none",
    finishedAt: null,
    durationSeconds: null,
    runUrl: "",
    checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  } as const;

  // Draws the page with one row; runners is what the offline-runner read says.
  const draw =
    (branch: () => MainBranch, runners: () => unknown[] = () => []) =>
    () => {
      resetDashboardRead();
      // Typed as the API's answer, so a field the type gains is a check error.
      const body: MainBranches = {
        generatedAt: new Date().toISOString(),
        forges: [{ forge: "github", reachable: true }],
        branches: [branch()],
      };
      const restore = mockFetch([
        { match: /^\/api\/v1\/main-branches$/, body },
        {
          match: /^\/api\/v1\/offline-runners$/,
          body: { runners: runners() },
        },
        { match: /^\/api\/v1\/settings\/filter-state$/, status: 204 },
        { match: /^\/api\/v1\/dashboard\/stream\/watch$/, status: 204 },
      ]);
      return () => {
        restore();
        resetDashboardRead();
      };
    };

  // Passes once the row says each of these.
  const says =
    (...texts: string[]) =>
    async ({ canvasElement }: { canvasElement: HTMLElement }) => {
      const canvas = within(canvasElement);
      await waitFor(async () => {
        const line = canvas
          .getByTestId("main-branch-row")
          .textContent?.replace(/\s+/g, " ");
        for (const text of texts) await expect(line).toContain(text);
      });
    };
</script>

<Story
  name="Running"
  beforeEach={draw(() => row(unfinished))}
  play={says("demo-owner", "committed 7 min ago")}
/>

<Story
  name="Waiting for a runner"
  beforeEach={draw(
    () => row({ ...unfinished, queuedOnly: true }),
    () => [
      {
        forge: "github",
        fullName: "demo/widgets",
        name: "demo-runner-1",
        noRunnerOnline: true,
        offlineSince: ago(12),
        url: "https://example.com/demo/widgets/settings/actions/runners",
      },
    ],
  )}
  play={says("No runner is online to take this run.", "committed")}
/>

<Story
  name="Failed with job chips"
  beforeEach={draw(() =>
    row({ status: "failed", failingJobs: ["lint", "unit tests"] }),
  )}
  play={says("lint", "unit tests", "finished 5 min ago")}
/>

<Story
  name="Passed"
  beforeEach={draw(() => row())}
  play={says("demo-owner", "finished 5 min ago (ran 1m 20s)")}
/>

<Story
  name="No run"
  beforeEach={draw(() => row(noRun))}
  play={says("No run was found for this branch.", "committed 7 min ago")}
/>

<Story
  name="No commit"
  beforeEach={draw(() => row({ ...noRun, commit: null }))}
  play={says("No run was found for this branch.")}
/>

<Story
  name="Bot author"
  beforeEach={draw(() =>
    row({ commit: commit({ author: "dependabot[bot]", authorUrl: "" }) }),
  )}
  play={says("dependabot", "bot")}
/>

<Story
  name="Author with no avatar"
  beforeEach={draw(() => row({ commit: commit({ authorAvatarUrl: "" }) }))}
  play={says("demo-owner", "finished 5 min ago")}
/>
