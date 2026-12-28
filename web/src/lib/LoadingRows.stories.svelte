<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, waitFor } from "storybook/test";
  import LoadingRows from "./LoadingRows.svelte";

  const message = "Loading passkeys…";
  const { Story } = defineMeta({
    title: "LoadingRows",
    component: LoadingRows,
    args: { message },
  });

  const rows = (canvas: Element) =>
    canvas.querySelector(".list-skeleton") as HTMLElement;
  const status = (canvas: Element) =>
    canvas.querySelector('[role="status"]')?.textContent;

  async function shown(canvas: Element, count: number) {
    await waitFor(() => expect(status(canvas)).toBe(message));
    await expect(getComputedStyle(rows(canvas)).visibility).toBe("visible");
    await expect(rows(canvas).children).toHaveLength(count);
  }

  // Holds the first 200 ms open: the delay timer is never started.
  function holdDelay() {
    const real = window.setTimeout;
    window.setTimeout = ((...args: Parameters<typeof real>) =>
      args[1] === 200 ? 0 : real(...args)) as typeof window.setTimeout;
    return () => {
      window.setTimeout = real;
    };
  }
</script>

<!-- A quick read: the space is held, with nothing painted or said. -->
<Story
  name="Waiting"
  beforeEach={holdDelay}
  play={async ({ canvasElement }) => {
    await expect(getComputedStyle(rows(canvasElement)).visibility).toBe(
      "hidden",
    );
    await expect(status(canvasElement)).toBe("");
  }}
/>

<!-- A slow read: two placeholder rows and what is loading. -->
<Story
  name="Loading"
  play={async ({ canvasElement }) => shown(canvasElement, 2)}
/>

<!-- A section that answers in one line holds one row. -->
<Story
  name="One row"
  args={{ rows: 1 }}
  play={async ({ canvasElement }) => shown(canvasElement, 1)}
/>
