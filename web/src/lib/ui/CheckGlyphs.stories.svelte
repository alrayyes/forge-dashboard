<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect } from "storybook/test";
  import CheckGlyphs from "./CheckGlyphs.svelte";

  // Drawn in no styled container: the glyph is still an outline in the
  // current colour, never the default black fill (#7672, #7371).
  const { Story } = defineMeta({
    title: "CheckGlyphs",
    component: CheckGlyphs,
  });

  // The stylesheet's dark tokens hang on the root's data-theme.
  function dark() {
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    root.setAttribute("data-theme", "dark");
    return () => {
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    };
  }

  const STATES = [
    "success",
    "failure",
    "failing",
    "running",
    "queued",
    "queued_started",
    "unknown",
  ];
</script>

{#each STATES as state}
  <Story
    name="Dark {state}"
    args={{ state }}
    beforeEach={dark}
    play={async ({ canvasElement }) => {
      const glyphs = canvasElement.querySelectorAll("svg.check-glyph");
      await expect(glyphs.length).toBeGreaterThan(0);
      for (const glyph of glyphs) {
        const style = getComputedStyle(glyph);
        await expect(style.fill).toBe("none");
        await expect(style.stroke).not.toBe("none");
      }
    }}
  />
{/each}
