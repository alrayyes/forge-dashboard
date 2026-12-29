<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, userEvent } from "storybook/test";
  import CiPill from "./CiPill.svelte";
  import CiTally from "./CiTally.svelte";
  import { ciPillModel } from "./ci-pill-model.js";

  // The CI pill: one fixed-size fill pill. A run shows its word and one count
  // and fills as checks finish; a finished run fills whole and shows the word.
  const { Story } = defineMeta({
    title: "CiPill",
    component: CiPill,
  });

  type Counts = {
    passed: number;
    running: number;
    waiting: number;
    failed: number;
    skipped?: number;
    cancelled?: number;
  };
  const all = (passed: number, running: number, waiting: number, failed = 0) =>
    ({ passed, running, waiting, failed }) satisfies Counts;

  // The state a board hands over, and the word and name it must show.
  const STATES = [
    {
      story: "Running",
      word: "Running",
      name: "Running. 12 of 44 checks done",
      model: ciPillModel({
        cls: "pending",
        glyph: "running",
        word: "Running",
        counts: all(12, 2, 30),
      }),
    },
    {
      story: "Queued",
      word: "Queued",
      name: "Queued. 0 of 5 checks done",
      model: ciPillModel({
        cls: "pending",
        glyph: "running",
        word: "Running",
        reportsQueued: true,
        counts: all(0, 0, 5),
      }),
    },
    {
      story: "Passed",
      word: "Passed",
      name: "Passed. 44 checks passed",
      model: ciPillModel({
        cls: "success",
        glyph: "success",
        word: "Passed",
        counts: all(44, 0, 0),
      }),
    },
    {
      story: "Failed",
      word: "Failed",
      name: "Failed. 4 of 44 checks failed",
      model: ciPillModel({
        cls: "failure",
        glyph: "failure",
        word: "Failed",
        counts: all(40, 0, 0, 4),
      }),
    },
    {
      story: "Failing",
      word: "Failing",
      name: "Failing. 13 of 44 checks done, 3 failed",
      model: ciPillModel({
        cls: "failure",
        glyph: "failure",
        word: "Failed",
        counts: all(10, 3, 28, 3),
      }),
    },
    {
      story: "Skipped",
      word: "Skipped",
      name: "Skipped. 3 checks skipped",
      model: ciPillModel({
        cls: "success",
        glyph: "success",
        word: "Passed",
        counts: { ...all(3, 0, 0), skipped: 3 },
      }),
    },
    {
      story: "Cancelled",
      word: "Cancelled",
      name: "Cancelled. 4 passed, 9 cancelled",
      model: ciPillModel({
        cls: "cancelled",
        glyph: "cancelled",
        word: "Cancelled",
        counts: { ...all(4, 0, 0), cancelled: 9 },
      }),
    },
    {
      story: "Approval",
      word: "Approval",
      name: "Approval. Waiting for workflow approval",
      model: ciPillModel({
        cls: "pending",
        glyph: "awaiting_approval",
        word: "Waiting for workflow approval",
        awaiting: true,
        counts: all(1, 0, 2),
      }),
    },
    {
      story: "No checks",
      word: "No checks",
      name: "No checks",
      model: ciPillModel({ cls: "none", glyph: "", word: "No checks" }),
    },
    {
      story: "Incomplete list",
      word: "Running",
      name: "Running. The list of checks is not complete yet.",
      model: ciPillModel({
        cls: "pending",
        glyph: "running",
        word: "Running",
        incomplete: true,
        counts: all(1, 1, 2),
      }),
    },
  ];

  const pill = (el: HTMLElement) => el.querySelector<HTMLElement>(".ci-pill");

  async function expectState(el: HTMLElement, word: string, name: string) {
    const found = pill(el) as HTMLElement;
    await expect(
      found.querySelector(".ci-label:not(.ci-label-over) .ci-word")
        ?.textContent,
    ).toBe(word);
    await expect(found.textContent?.replace(/\s+/g, " ").trim()).toContain(
      name.split(". ")[0],
    );
    await expect(found.getAttribute("title")).toBeNull();
  }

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

  // The row's counts (#6158): a glyph and a number per state under the pill,
  // said once in words, and axe finds nothing.
  async function expectTally(el: HTMLElement, label: string, drawn: string) {
    await expect(el.querySelector(".ci-tally .sr-only")?.textContent).toBe(
      label,
    );
    const marks = el.querySelector(".ci-tally-marks");
    await expect(marks?.getAttribute("aria-hidden")).toBe("true");
    await expect(
      [...el.querySelectorAll(".ci-tally-item")]
        .map((i) => i.textContent?.trim())
        .join(" "),
    ).toBe(drawn);
    const results = await axe.run(el, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    });
    await expect(results.violations).toEqual([]);
  }

  // Every state fills the same cell, and none has an axe violation. The
  // capsule is a bare word wide when settled and the cell wide with a count.
  async function expectEvery(el: HTMLElement) {
    const boxes = [...el.querySelectorAll<HTMLElement>(".ci-slot")].map((p) => {
      const r = p.getBoundingClientRect();
      return `${Math.round(r.width)}x${Math.round(r.height)}`;
    });
    await expect(boxes).toHaveLength(STATES.length);
    await expect(new Set(boxes).size).toBe(1);
    const results = await axe.run(el, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
    });
    await expect(results.violations).toEqual([]);
  }
</script>

{#snippet every()}
  <div style="display: grid; gap: 0.5rem; justify-items: start; padding: 1rem">
    {#each STATES as state (state.story)}
      <div class="ci-slot">
        <CiPill model={state.model} onopen={() => {}} />
      </div>
    {/each}
  </div>
{/snippet}

<Story
  asChild
  name="Every state, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectEvery(canvasElement)}
>
  {@render every()}
</Story>

<Story
  asChild
  name="Every state, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectEvery(canvasElement)}
>
  {@render every()}
</Story>

<Story
  name="Running"
  args={{ model: STATES[0].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[0].word, STATES[0].name)}
/>

<Story
  name="Queued"
  args={{ model: STATES[1].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[1].word, STATES[1].name)}
/>

<!-- A job has passed and the rest wait: the same word, the hourglass inside a
     turning arc (#9047). -->
<Story
  name="Queued part way through"
  args={{
    model: ciPillModel({
      cls: "pending",
      glyph: "running",
      word: "Running",
      reportsQueued: true,
      counts: all(1, 0, 4),
    }),
    onopen: () => {},
  }}
  play={async ({ canvasElement }) => {
    await expectState(canvasElement, "Queued", "Queued. 1 of 5 checks done");
    await expect(
      canvasElement.querySelector(".check-glyph-spin"),
    ).not.toBeNull();
  }}
/>

<Story
  name="Passed"
  args={{ model: STATES[2].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[2].word, STATES[2].name)}
/>

<Story
  name="Failed"
  args={{ model: STATES[3].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[3].word, STATES[3].name)}
/>

<Story
  name="Failing"
  args={{ model: STATES[4].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[4].word, STATES[4].name)}
/>

<Story
  name="Skipped"
  args={{ model: STATES[5].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[5].word, STATES[5].name)}
/>

<Story
  name="Cancelled"
  args={{ model: STATES[6].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[6].word, STATES[6].name)}
/>

<Story
  name="Approval"
  args={{ model: STATES[7].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[7].word, STATES[7].name)}
/>

<Story
  name="No checks"
  args={{ model: STATES[8].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[8].word, STATES[8].name)}
/>

<Story
  name="Incomplete list"
  args={{ model: STATES[9].model, onopen: () => {} }}
  play={async ({ canvasElement }) =>
    expectState(canvasElement, STATES[9].word, STATES[9].name)}
/>

{#snippet counted(state: (typeof STATES)[number])}
  <div class="ci-slot" style="display: flex">
    <CiPill model={state.model} onopen={() => {}} />
    <CiTally tally={state.model.tally} />
  </div>
{/snippet}

<Story
  asChild
  name="With counts, failing"
  play={async ({ canvasElement }) =>
    expectTally(
      canvasElement,
      "Checks: 3 failed, 3 running, 28 waiting, 10 passed",
      "3 3 28 10",
    )}
>
  {@render counted(STATES[4])}
</Story>

<Story
  asChild
  name="With counts, skipped"
  play={async ({ canvasElement }) =>
    expectTally(canvasElement, "Checks: 3 skipped", "3")}
>
  {@render counted(STATES[5])}
</Story>
