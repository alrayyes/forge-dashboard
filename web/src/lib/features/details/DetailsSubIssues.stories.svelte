<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, userEvent, within } from "storybook/test";
  import DetailsBlockers from "./DetailsBlockers.svelte";
  import DetailsSubIssues from "./DetailsSubIssues.svelte";

  // The issue dialog's Sub-issues and Blocked by sections (#8047). Dummy data.
  const { Story } = defineMeta({
    title: "Details/Sub-issues and blockers",
    component: DetailsSubIssues,
  });

  const repo = "demo-lab/portal";
  const link = (
    number: number,
    state: "open" | "closed",
    over: object = {},
  ) => ({ repo, number, title: `Step ${number}`, state, ...over });

  const subIssues = [
    link(61, "open", {
      blockedBy: { open: 1, blockers: [{ repo, number: 62 }] },
    }),
    link(62, "open"),
    link(63, "closed"),
    link(12, "open", { repo: "demo-lab/other", title: "Elsewhere" }),
  ];

  async function expectSections(el: HTMLElement) {
    const view = within(el);
    await expect(view.getByText("1 of 4 done")).toBeVisible();
    await expect(view.getByText("Blocked by #62")).toBeVisible();
    await expect(view.getByText("demo-lab/other#12")).toBeVisible();
    const fold = view.getByRole("button", { name: "Show 1 done" });
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(fold);
    await expect(view.getByRole("link", { name: /#63 Step 63/ })).toBeVisible();
    await expect(
      view.getByRole("button", { name: "Hide 1 done" }),
    ).toBeVisible();
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

<Story
  asChild
  name="Blockers, open and finished sub-issues"
  play={async ({ canvasElement }) => expectSections(canvasElement)}
>
  <div style="max-width: 560px; padding: 16px">
    <DetailsBlockers
      blockers={[link(9, "open", { title: "Ship the API" })]}
      forge="github"
      {repo}
    />
    <DetailsSubIssues
      progress={{ done: 1, total: 4 }}
      {subIssues}
      forge="github"
      {repo}
    />
  </div>
</Story>
