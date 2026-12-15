<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn, userEvent, waitFor, within } from "storybook/test";
  import LiveDetails from "./LiveDetails.svelte";

  const { Story } = defineMeta({
    title: "LiveDetails",
    component: LiveDetails,
    parameters: { layout: "fullscreen" },
  });

  const ahead = () => new Date(Date.now() + 3_600_000).toISOString();
  const onretry = fn();
  const onbusyretry = fn();

  // Runs axe over the open dialog in the given theme and fails on any
  // violation. The theme is put back afterwards.
  async function expectNoViolations(el: HTMLElement, theme: "light" | "dark") {
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    root.setAttribute("data-theme", theme);
    try {
      const { violations } = await axe.run(el);
      await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    } finally {
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    }
  }
</script>

<script lang="ts">
  let spent: LiveDetails | undefined = $state();
  let down: LiveDetails | undefined = $state();
  let opener: HTMLButtonElement | undefined = $state();
  let busy: LiveDetails | undefined = $state();
  let twin: LiveDetails | undefined = $state();
</script>

<!-- A spent budget comes back by itself at its reset, so there is no Retry. -->
<Story
  asChild
  name="Spent budget"
  play={async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", {
      name: "Open details",
    });
    await userEvent.click(button);
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    await expect(within(dialog).getByText(/budget spent/)).toBeTruthy();
    await expect(
      within(dialog).getByText(/REST: 0 of 5,000 left/),
    ).toBeTruthy();
    await expect(
      within(dialog).queryByRole("button", { name: "Retry github" }),
    ).toBe(null);
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
>
  <button
    type="button"
    bind:this={opener}
    onclick={() => spent?.open(opener ?? null)}
  >
    Open details
  </button>
  <LiveDetails
    bind:this={spent}
    forges={[
      {
        forge: "github",
        rateLimits: [
          { name: "rest", limit: 5000, remaining: 0, resetsAt: ahead() },
        ],
      },
    ]}
  />
</Story>

<!-- An unreachable forge can answer next time, so Retry is offered; closing
     the dialog gives focus back to the button that opened it. -->
<Story
  asChild
  name="Unreachable"
  play={async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole("button", {
      name: "Open details",
    });
    await userEvent.click(button);
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Retry github" }),
    );
    await expect(onretry).toHaveBeenCalledWith("github");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Close" }),
    );
    await waitFor(() => expect(document.activeElement).toBe(button));
  }}
>
  <button type="button" onclick={(e) => down?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={down}
    {onretry}
    forges={[{ forge: "github", reachable: false, errorKind: "unreachable" }]}
  />
</Story>

<!-- While a refresh runs or is locked, Retry does nothing, as the refresh
     button does, and a click inside the dialog doesn't close it. -->
<Story
  asChild
  name="Busy"
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Open details" }),
    );
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    const retry = within(dialog).getByRole("button", { name: "Retry github" });
    await expect(retry).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(retry);
    await expect(onbusyretry).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("heading", { level: 2 }));
    await expect(dialog).toHaveAttribute("open");
  }}
>
  <button type="button" onclick={(e) => busy?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={busy}
    onretry={onbusyretry}
    busy
    forges={[{ forge: "github", reachable: false, errorKind: "unreachable" }]}
  />
</Story>

<!-- Two hosts of one kind are two rows, each with its own Retry, and no id
     is shared between them. -->
<Story
  asChild
  name="Two hosts of one kind"
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Open details" }),
    );
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    await expect(within(dialog).getAllByRole("group")).toHaveLength(2);
    await expect(
      within(dialog).getAllByRole("button", { name: "Retry github" }),
    ).toHaveLength(1);
    await expectNoViolations(canvasElement, "light");
  }}
>
  <button type="button" onclick={(e) => twin?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={twin}
    onretry={fn()}
    forges={[
      { forge: "github", reachable: false, errorKind: "unreachable" },
      {
        forge: "github",
        rateLimits: [
          { name: "rest", limit: 5000, remaining: 0, resetsAt: ahead() },
        ],
      },
    ]}
  />
</Story>
