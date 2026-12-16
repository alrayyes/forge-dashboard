<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect } from "storybook/test";
  import RateLimitGauge from "./RateLimitGauge.svelte";

  // One rate limit budget bar (#7573): a healthy budget, a low one and a spent
  // one, which wears the alert variant. Insights draws every budget through it.
  const { Story } = defineMeta({
    title: "RateLimitGauge",
    component: RateLimitGauge,
  });

  const NOW = Date.parse("2026-01-01T12:00:00Z");
  const budget = (remaining: number) => ({
    name: "rest" as const,
    limit: 5000,
    remaining,
    resetsAt: "2026-01-01T13:30:00Z",
  });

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

  async function expectClean(el: HTMLElement, spent: boolean) {
    const gauge = el.querySelector(".rate-limit-budget");
    await expect(gauge?.classList.contains("rl-exhausted")).toBe(spent);
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

{#snippet three()}
  <div style="display: grid; gap: 14px; max-width: 320px">
    <RateLimitGauge kind="REST" budget={budget(4000)} now={NOW} />
    <RateLimitGauge kind="GraphQL" budget={budget(150)} now={NOW} />
    <RateLimitGauge kind="REST" budget={budget(0)} now={NOW} />
  </div>
{/snippet}

{#snippet one(remaining: number)}
  <div style="max-width: 320px">
    <RateLimitGauge kind="REST" budget={budget(remaining)} now={NOW} />
  </div>
{/snippet}

<Story
  asChild
  name="Normal, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectClean(canvasElement, false)}
>
  {@render one(4000)}
</Story>

<Story
  asChild
  name="Normal, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectClean(canvasElement, false)}
>
  {@render one(4000)}
</Story>

<Story
  asChild
  name="Low, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectClean(canvasElement, false)}
>
  {@render one(150)}
</Story>

<Story
  asChild
  name="Low, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectClean(canvasElement, false)}
>
  {@render one(150)}
</Story>

<Story
  asChild
  name="Spent, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectClean(canvasElement, true)}
>
  {@render one(0)}
</Story>

<Story
  asChild
  name="Spent, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectClean(canvasElement, true)}
>
  {@render one(0)}
</Story>

<Story asChild name="All three" beforeEach={() => theme("light")}>
  {@render three()}
</Story>
