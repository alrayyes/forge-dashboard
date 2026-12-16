<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect } from "storybook/test";
  import SectionHeader from "./SectionHeader.svelte";

  // The one section header of an overview page (#5896): the heading is the
  // first row of the panel it names, the page's controls follow it.
  const { Story } = defineMeta({
    title: "SectionHeader",
    component: SectionHeader,
  });

  function theme(value: "light" | "dark") {
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    root.setAttribute("data-theme", value);

    return () => {
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    };
  }

  async function expectHeader(el: HTMLElement) {
    const h1 = el.querySelector("h1");
    await expect(h1?.textContent).toBe("Pull requests");
    await expect(h1?.parentElement?.firstElementChild === h1).toBe(true);
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

{#snippet panel()}
  <section class="board" aria-label="Open pull requests">
    <SectionHeader heading="Pull requests">
      {#snippet controls()}
        <button type="button" class="btn">Update all (2)</button>
        <span>12s ago</span>
      {/snippet}
    </SectionHeader>
  </section>
{/snippet}

<Story
  asChild
  name="Light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectHeader(canvasElement)}
>
  {@render panel()}
</Story>

<Story
  asChild
  name="Dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectHeader(canvasElement)}
>
  {@render panel()}
</Story>
