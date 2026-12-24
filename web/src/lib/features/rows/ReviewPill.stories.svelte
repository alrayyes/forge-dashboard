<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn } from "storybook/test";
  import ReviewPill from "./ReviewPill.svelte";

  // The row's comment pill (#5892), 24px in the title cell (#8473): outlined with an amber dot and "N open"
  // while threads are open, quiet with the total otherwise. Dummy data only.
  const { Story } = defineMeta({
    title: "Rows/ReviewPill",
    component: ReviewPill,
  });

  const minutesAgo = (n: number) =>
    new Date(Date.now() - n * 60_000).toISOString();

  // The stylesheet's dark tokens hang on the root's data-theme.
  function theme(value: "light" | "dark") {
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    root.setAttribute("data-theme", value);

    return () => {
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    };
  }

  const STATES = [
    {
      name: "open",
      item: {
        reviewComments: 4,
        conversationComments: 2,
        unresolvedThreads: 2,
      },
      shown: "2 open",
      spoken: "6 comments, 2 unresolved threads",
    },
    {
      name: "one open",
      item: { reviewComments: 1, unresolvedThreads: 1 },
      shown: "1 open",
      spoken: "1 review comment, 1 unresolved thread",
    },
    {
      name: "resolved",
      item: { reviewComments: 4, unresolvedThreads: 0 },
      shown: "4",
      spoken: "4 review comments",
    },
    {
      name: "forge cannot say",
      item: { reviewComments: 12, unresolvedThreads: null },
      shown: "12",
      spoken: "12 review comments",
    },
    {
      name: "one comment",
      item: { reviewComments: 1, unresolvedThreads: 0 },
      shown: "1",
      spoken: "1 review comment",
    },
    {
      name: "open, no time",
      item: {
        reviewComments: 3,
        unresolvedThreads: 1,
        lastCommentAt: undefined,
      },
      shown: "1 open",
      spoken: "3 review comments, 1 unresolved thread",
    },
  ] as const;

  async function expectStates(el: HTMLElement) {
    const buttons = [...el.querySelectorAll<HTMLButtonElement>("button")];
    await expect(buttons).toHaveLength(STATES.length);
    for (const [i, s] of STATES.entries()) {
      await expect(
        buttons[i].querySelector(".review-pill-text")?.textContent?.trim(),
      ).toBe(s.shown);
      await expect(buttons[i].querySelector(".sr-only")?.textContent).toBe(
        s.spoken,
      );
      // The open state is a dot and a word as well as the outline.
      await expect(buttons[i].querySelector(".dot") !== null).toBe(
        s.shown.endsWith("open"),
      );
      await expect(buttons[i].getBoundingClientRect().height).toBe(24);
    }
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

{#snippet states()}
  <!-- Drawn as a row draws it, in the title cell (#8473). -->
  <div
    class="title-cell"
    style="display: flex; gap: 12px; flex-wrap: wrap; padding: 24px 12px"
  >
    {#each STATES as s, i (s.name)}
      <ReviewPill
        item={{ lastCommentAt: minutesAgo(14), ...s.item }}
        triggerId={`pill-${i}`}
        onOpen={fn()}
      />
    {/each}
  </div>
{/snippet}

<!-- Open, one open, resolved, a forge that cannot say, one comment, no time. -->
<Story
  asChild
  name="Open, resolved and unknown, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectStates(canvasElement)}
>
  {@render states()}
</Story>

<Story
  asChild
  name="Open, resolved and unknown, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectStates(canvasElement)}
>
  {@render states()}
</Story>
