<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn } from "storybook/test";
  import { type AutoMergeInput, autoMergeChip } from "#lib/wait-chip.js";
  import AutoMergeButton from "./AutoMergeButton.svelte";
  import type { AutoMergeOffer } from "#lib/data/offers.js";

  // The row's auto-merge switch (#6458): one name, checked or not. Off, on, off
  // while the enable request is out, and on while the cancel request is out.
  const { Story } = defineMeta({
    title: "Rows/AutoMergeButton",
    component: AutoMergeButton,
  });

  const offer = (over: Partial<AutoMergeOffer> = {}): AutoMergeOffer => ({
    on: false,
    busy: false,
    press: fn(),
    ...over,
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

  async function expectStates(el: HTMLElement) {
    const buttons = [...el.querySelectorAll<HTMLButtonElement>("button")];
    await expect(buttons.map((b) => b.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
      "false",
      "true",
    ]);
    await expect(buttons.map((b) => b.getAttribute("role"))).toEqual(
      Array(4).fill("switch"),
    );
    // The thumb's side tells on from off without colour.
    const sides = buttons.map((b) => {
      const track = b.querySelector(".row-action-switch") as HTMLElement;
      const thumb = track.firstElementChild as HTMLElement;
      const t = track.getBoundingClientRect();
      const k = thumb.getBoundingClientRect();
      return k.left + k.width / 2 > t.left + t.width / 2 ? "right" : "left";
    });
    await expect(sides).toEqual(["left", "right", "left", "right"]);
    // A 44px target, no narrower than the 85px button it replaces.
    for (const b of buttons) {
      const box = b.getBoundingClientRect();
      await expect(box.height).toBeGreaterThanOrEqual(44);
      await expect(box.width).toBeGreaterThanOrEqual(85);
    }
    // The name never changes with the state: the track is hidden from it.
    await expect(
      buttons.map((b) => {
        const copy = b.cloneNode(true) as HTMLElement;
        for (const hidden of copy.querySelectorAll("[aria-hidden]"))
          hidden.remove();
        return copy.textContent;
      }),
    ).toEqual(["Auto-merge", "Auto-merge", "Auto-merge", "Auto-merge"]);
    // A request out turns the thumb into a spinner, still focusable.
    await expect(
      buttons.map((b) => b.querySelector(".row-action-spinner") !== null),
    ).toEqual([false, false, true, true]);
    await expect(buttons.map((b) => b.getAttribute("aria-disabled"))).toEqual([
      null,
      null,
      "true",
      "true",
    ]);
    // The same width in every state, so the action column keeps its right edge.
    const widths = buttons.map((b) =>
      Math.round(b.getBoundingClientRect().width),
    );
    await expect(new Set(widths).size).toBe(1);
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }

  // An armed merge held on a behind branch says who brings it up to date
  // (#7082). The switch is described by the same words as on the row.
  const behind = (
    autoUpdate: AutoMergeInput["autoUpdate"],
    bot = false,
  ): string => {
    const chip = autoMergeChip({
      state: "waiting",
      code: "behind",
      message: "",
      draft: false,
      forge: "github",
      autoUpdate,
      bot,
    });
    return `${chip?.detail}. ${chip?.tooltip}`;
  };
  const BEHIND = [
    ["updating", behind({ enabled: true })],
    ["bot", behind({ enabled: true }, true)],
    ["stuck", behind({ enabled: false })],
    ["failed", behind({ enabled: true, failure: {} })],
  ] as const;

  async function expectBehind(el: HTMLElement) {
    const buttons = [...el.querySelectorAll<HTMLButtonElement>("button")];
    await expect(buttons).toHaveLength(BEHIND.length);
    for (const [i, [, words]] of BEHIND.entries())
      await expect(buttons[i]).toHaveAccessibleDescription(words);
    await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

{#snippet states()}
  <div style="display: flex; gap: 12px">
    <AutoMergeButton offer={offer()} />
    <AutoMergeButton offer={offer({ on: true })} />
    <AutoMergeButton offer={offer({ busy: true })} />
    <AutoMergeButton offer={offer({ on: true, busy: true })} />
  </div>
{/snippet}

<!-- Off, on, off with the enable request out, and on with the cancel request out. -->
<Story
  asChild
  name="Off, on, enabling and cancelling, light"
  beforeEach={() => theme("light")}
  play={async ({ canvasElement }) => expectStates(canvasElement)}
>
  {@render states()}
</Story>

<Story
  asChild
  name="Off, on, enabling and cancelling, dark"
  beforeEach={() => theme("dark")}
  play={async ({ canvasElement }) => expectStates(canvasElement)}
>
  {@render states()}
</Story>

<!-- Armed and behind: updating, asking a bot, stuck, and a failed update. -->
<Story
  asChild
  name="Armed, behind the base branch"
  play={async ({ canvasElement }) => expectBehind(canvasElement)}
>
  <div style="display: grid; gap: 12px; max-width: 390px">
    {#each BEHIND as [state, words] (state)}
      <div>
        <AutoMergeButton
          offer={offer({ on: true, describedby: `behind-${state}` })}
        />
        <p id={`behind-${state}`}>{words}</p>
      </div>
    {/each}
  </div>
</Story>
