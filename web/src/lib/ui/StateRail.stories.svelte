<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect } from "storybook/test";
  import StateRail from "./StateRail.svelte";

  // The rail on a row's leading edge: the row's own pill picks its colour, so
  // each story draws the least row that holds one.
  const { Story } = defineMeta({
    title: "StateRail",
    component: StateRail,
  });

  const takes =
    (token: string) =>
    async ({ canvasElement }: { canvasElement: HTMLElement }) => {
      const rail = canvasElement.querySelector(".state-rail") as HTMLElement;
      const probe = document.createElement("span");
      probe.style.color = `var(${token})`;
      canvasElement.append(probe);
      await expect(getComputedStyle(rail).borderLeftColor).toBe(
        getComputedStyle(probe).color,
      );
      probe.remove();
    };
</script>

{#snippet row(word: string, pill: string)}
  <div class="row">
    <span class="ci-slot"><span class="ci-pill {pill}">{word}</span></span>
    <StateRail />
  </div>
{/snippet}

<Story name="Passed" asChild play={takes("--good")}>
  {@render row("Passed", "success")}
</Story>

<Story name="Failed" asChild play={takes("--critical")}>
  {@render row("Failed", "failure")}
</Story>

<Story name="Running" asChild play={takes("--warning")}>
  {@render row("Running", "pending")}
</Story>

<Story name="Queued" asChild play={takes("--queued")}>
  {@render row("Queued", "pending queued")}
</Story>

<Story name="No checks" asChild play={takes("--neutral")}>
  {@render row("No checks", "none")}
</Story>
