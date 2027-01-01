<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, waitFor } from "storybook/test";
  import { mockFetch } from "../../.storybook/mock-fetch";
  import {
    closedMilestoneIssue,
    fullLinkedPullRequest,
    fullMilestoneIssue,
    fullMilestoneIssues,
    minutesAgo,
  } from "../../../tests/milestone-issues-body-helper";
  import { MilestoneDialog } from "#lib/features/milestones/index.js";
  import { createRowCells, relativeTime } from "./features/rows/index.js";

  const { Story } = defineMeta({
    title: "MilestoneDialog",
    component: MilestoneDialog,
    parameters: { layout: "fullscreen" },
  });

  const OPEN = /\/api\/v1\/milestones\/.*state=open/;
  const CLOSED = /\/api\/v1\/milestones\/.*state=closed/;
  const ANY = /\/api\/v1\/milestones\//;

  const milestone = {
    number: 1,
    title: "v2.0",
    state: "open" as const,
    dueOn: "2026-12-01",
    url: "https://github.com/alrayyes/app/milestone/1",
  };

  const page = (over: object) =>
    fullMilestoneIssues({
      repo: "alrayyes/app",
      milestone,
      moreUrl: milestone.url,
      pullRequests: {
        "github:alrayyes/app#20": fullLinkedPullRequest({
          number: 20,
          repo: "alrayyes/app",
        }),
      },
      ...over,
    });

  const openIssues = [
    fullMilestoneIssue({ number: 1, title: "Search forgets the filter" }),
    fullMilestoneIssue({
      number: 2,
      title: "Export is slow",
      linked: [{ key: "github:alrayyes/app#20", relation: "closes" }],
    }),
  ];
  const closedIssues = [
    closedMilestoneIssue({ number: 3, title: "Login loops" }),
  ];

  // The server answers each state with its own issues.
  const LIST: { match: RegExp; body: Record<string, unknown> }[] = [
    {
      match: CLOSED,
      body: page({ items: closedIssues, openCount: 2, closedCount: 1 }),
    },
    {
      match: OPEN,
      body: page({ items: openIssues, openCount: 2, closedCount: 1 }),
    },
  ];

  const opened = async (canvasElement: HTMLElement) => {
    await userEvent.click(
      canvasElement.querySelector("#open-milestone") as HTMLElement,
    );
    await waitFor(() =>
      expect(document.querySelector("dialog[open]")).not.toBeNull(),
    );
  };
  const rows = async (n: number) =>
    waitFor(() =>
      expect(document.querySelectorAll(".ms-list .row").length).toBe(n),
    );
</script>

<script lang="ts">
  let dialog = $state<MilestoneDialog>();
</script>

{#snippet opener()}
  <!-- The control that opens the dialog; focus returns to it on close. -->
  <button
    type="button"
    id="open-milestone"
    onclick={(e) =>
      dialog?.open({
        title: milestone.title,
        targets: [{ forge: "github", repo: "alrayyes/app", number: 1 }],
        opener: e.currentTarget,
        onOpenIssue: () => {},
        onOpenLinked: () => {},
      })}
  >
    Show milestone
  </button>
  <MilestoneDialog bind:this={dialog} {createRowCells} ago={relativeTime} />
{/snippet}

<!-- The read is still going. -->
<Story
  asChild
  name="Loading"
  beforeEach={() => mockFetch([{ match: ANY, hang: true }])}
  play={async ({ canvasElement }) => {
    await opened(canvasElement);
    await waitFor(() =>
      expect(
        document.querySelector(".ms-body")?.getAttribute("aria-busy"),
      ).toBe("true"),
    );
  }}
>
  {@render opener()}
</Story>

<!-- An issue in progress, an open one, and a closed one with the pull request that closed it. -->
<Story
  asChild
  name="In progress, open and closed"
  beforeEach={() => mockFetch(LIST)}
  play={async ({ canvasElement }) => {
    await opened(canvasElement);
    await rows(3);
  }}
>
  {@render opener()}
</Story>

<!-- A long description, cut to three lines, and when it was opened and closed. -->
<Story
  asChild
  name="Description and dates"
  beforeEach={() =>
    mockFetch([
      {
        match: ANY,
        body: page({
          milestone: {
            ...milestone,
            state: "closed",
            description: "Everything the next release needs. ".repeat(20),
            createdAt: "2026-11-02T12:00:00Z",
            closedAt: "2026-12-09T12:00:00Z",
          },
          items: closedIssues,
          openCount: 0,
          closedCount: 1,
        }),
      },
    ])}
  play={async ({ canvasElement }) => {
    await opened(canvasElement);
    await waitFor(() =>
      expect(document.querySelector(".ms-about button")).not.toBeNull(),
    );
  }}
>
  {@render opener()}
</Story>

<!-- The read failed: it says so and offers Retry. -->
<Story
  asChild
  name="Error"
  beforeEach={() => mockFetch([{ match: ANY, status: 500, body: {} }])}
  play={async ({ canvasElement }) => {
    await opened(canvasElement);
    await waitFor(() =>
      expect(document.querySelector(".ms-error")).not.toBeNull(),
    );
  }}
>
  {@render opener()}
</Story>

<!-- A milestone with no issues. -->
<Story
  asChild
  name="Empty"
  beforeEach={() =>
    mockFetch([
      {
        match: ANY,
        body: page({ items: [], openCount: 0, closedCount: 0 }),
      },
    ])}
  play={async ({ canvasElement }) => {
    await opened(canvasElement);
    await waitFor(() =>
      expect(document.querySelector(".ms-empty")).not.toBeNull(),
    );
  }}
>
  {@render opener()}
</Story>

<!-- More issues than the first page: the end of the list counts them and offers Show more. -->
<Story
  asChild
  name="More to load"
  beforeEach={() =>
    mockFetch([
      {
        match: OPEN,
        body: page({
          items: Array.from({ length: 30 }, (_, i) =>
            fullMilestoneIssue({ number: 100 + i, title: `Issue ${100 + i}` }),
          ),
          openCount: 45,
          closedCount: 0,
          nextCursor: "c1",
        }),
      },
      {
        match: CLOSED,
        body: page({ items: [], openCount: 45, closedCount: 0 }),
      },
    ])}
  play={async ({ canvasElement }) => {
    await opened(canvasElement);
    await rows(30);
    await expect(document.querySelector(".ms-end")?.textContent).toContain(
      "Show 15 more",
    );
  }}
>
  {@render opener()}
</Story>

<!-- The server answered from a saved read: the header says it may be old. -->
<Story
  asChild
  name="Stale"
  beforeEach={() =>
    mockFetch(
      LIST.map((route) => ({
        ...route,
        body: {
          ...route.body,
          readAt: minutesAgo(50),
          stale: { reason: "The forge is rate limited" },
        },
      })),
    )}
  play={async ({ canvasElement }) => {
    await opened(canvasElement);
    await rows(3);
    await expect(document.querySelector(".ms-stale")).not.toBeNull();
  }}
>
  {@render opener()}
</Story>
