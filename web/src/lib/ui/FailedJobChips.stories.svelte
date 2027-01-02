<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { textMarks } from "#lib/ui/search-marks.js";
  import { expect, fn, userEvent, within } from "storybook/test";
  import FailedJobChips from "./FailedJobChips.svelte";

  // A failed branch's failed jobs: up to three chips, then "+N more". Dummy
  // names only.
  const { Story } = defineMeta({
    title: "FailedJobChips",
    component: FailedJobChips,
  });

  async function clean(el: HTMLElement) {
    const results = await axe.run(el, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    });
    await expect(results.violations).toEqual([]);
  }
</script>

<Story
  name="Three jobs"
  args={{ jobs: ["lint", "unit", "e2e-playwright"], onopen: fn() }}
  play={async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("group", { name: "Failed jobs" }),
    ).toBeVisible();
    await expect(canvas.queryByText(/more/)).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "unit failed" }));
    await expect(args.onopen).toHaveBeenCalledWith(expect.anything(), "unit");
    await clean(canvasElement);
  }}
/>

<Story
  name="More than three"
  args={{
    jobs: ["lint", "unit", "e2e-playwright", "build", "docs"],
    onopen: fn(),
  }}
  play={async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByTestId("failed-job-chip")).toHaveLength(3);
    await userEvent.click(
      canvas.getByRole("button", { name: "+2 more failed jobs" }),
    );
    await expect(args.onopen).toHaveBeenCalledWith(expect.anything());
    await clean(canvasElement);
  }}
/>

<Story
  name="Searched: the match is past the third"
  args={{
    jobs: ["lint", "unit", "e2e-playwright", "build", "deploy docs"],
    marks: (job: string) => textMarks(job, "docs"),
    onopen: fn(),
  }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "deploy docs failed" }),
    ).toBeVisible();
    await expect(canvasElement.querySelector("mark")).toHaveTextContent("docs");
    await expect(canvas.queryByRole("button", { name: /^e2e/ })).toBeNull();
    await clean(canvasElement);
  }}
/>

<Story
  name="Long name"
  args={{
    jobs: [
      "integration tests / api / a-very-long-job-name-that-has-to-wrap-on-a-phone",
    ],
    onopen: fn(),
  }}
  play={async ({ canvasElement }) => clean(canvasElement)}
/>
