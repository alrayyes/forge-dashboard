<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, userEvent, within } from "storybook/test";
  import HelpSearch from "./HelpSearch.svelte";
  import { searchRecords } from "./search.ts";

  // The search box on the Help index (#6855), with made-up pages. The index
  // below the box is a stand-in for the real one.
  const { Story } = defineMeta({
    title: "Help/HelpSearch",
    component: HelpSearch,
  });

  const records = searchRecords([
    {
      slug: "bring-a-branch-up-to-date",
      title: "Bring a branch up to date",
      description: "Update a branch that is behind, or ask a bot to rebase it.",
      sections: [
        { id: null, heading: null, text: "A behind branch can be updated." },
        {
          id: "ask-a-bot",
          heading: "Ask a bot",
          text: "Dependabot and Renovate pull requests have a rebase button of their own.",
        },
      ],
    },
    {
      slug: "act-on-many-pull-requests",
      title: "Act on many pull requests",
      description: "Update, rebase or rerun every pull request a page lists.",
      sections: [
        {
          id: "rebase-all",
          heading: "Rebase all",
          text: "Rebase all asks Dependabot and Renovate to rebase, through the same button.",
        },
      ],
    },
  ]);
</script>

{#snippet index()}
  <p>Pick what you want to do.</p>
  <h2>Merge pull requests</h2>
  <ul>
    <li>
      <a href="/help/bring-a-branch-up-to-date">Bring a branch up to date</a>
    </li>
  </ul>
{/snippet}

<Story name="Empty box" args={{ records, children: index }} />

<Story
  name="Results"
  args={{ records, children: index }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("textbox"), "rebase");
    await expect(canvas.getByText("2 pages match")).toBeVisible();
  }}
/>

<Story
  name="No match"
  args={{ records, children: index }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByRole("textbox"), "zebra");
    await expect(canvas.getByText("Nothing matched “zebra”.")).toBeVisible();
  }}
/>
