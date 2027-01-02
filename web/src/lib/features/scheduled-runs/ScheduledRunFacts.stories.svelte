<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, within } from "storybook/test";
  import ScheduledRunFacts from "./ScheduledRunFacts.svelte";
  import type { ScheduledRow } from "./scheduled-runs.js";

  const now = Date.now();
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

  const row = (over: Partial<ScheduledRow> = {}): ScheduledRow => ({
    forge: "github",
    fullName: "demo-org/website",
    workflow: "nightly.yml",
    name: "Nightly build",
    url: "https://example.com/demo-org/website/actions/workflows/nightly.yml",
    schedules: [{ cron: "0 3 * * *" }],
    state: "active",
    dispatchable: true,
    since: at(-500),
    nextRunAt: at(11),
    lastRunStatus: "run",
    lastRunReadAt: at(-1),
    lastRun: {
      id: 9,
      status: "failure",
      url: "https://example.com/demo-org/website/actions/runs/9",
      commit: "d98f3c2",
      startedAt: at(-13),
      finishedAt: at(-13),
    },
    failingSince: at(-50),
    missed: null,
    rerun: null,
    runByHand: { available: true },
    lastRunByHand: null,
    ...over,
  });

  const { Story } = defineMeta({
    title: "Scheduled runs/ScheduledRunFacts",
    component: ScheduledRunFacts,
    parameters: { a11y: { test: "error" } },
    args: { row: row(), now },
  });
</script>

<!-- Under a failed line on Needs you. -->
<Story
  name="Failed line"
  args={{ line: "failed" }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Every day at 03:00 UTC")).toBeVisible();
    await expect(canvas.getByText("Failing for 2 days")).toBeVisible();
  }}
/>

<!-- The line's sentence says when it last ran. -->
<Story
  name="Missed line"
  args={{ line: "missed", row: row({ failingSince: null }) }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText(/^last run/)).toBeNull();
    await expect(canvas.getByText(/next run/)).toBeVisible();
  }}
/>

<Story
  name="Switched-off line"
  args={{
    line: "off",
    row: row({
      state: "disabledInactivity",
      nextRunAt: null,
      failingSince: null,
      runByHand: null,
    }),
  }}
/>
