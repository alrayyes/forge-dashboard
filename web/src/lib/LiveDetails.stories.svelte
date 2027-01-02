<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn, userEvent, waitFor, within } from "storybook/test";
  import { registerForgeCapabilities } from "./data/forges.js";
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
      // A row's background eases over 120ms (#7422); axe would read a colour
      // part-way between the two themes.
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
          .map((a) => a.finished.catch(() => {})),
      );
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
  let linked: LiveDetails | undefined = $state();
  let outage: LiveDetails | undefined = $state();
  let expired: LiveDetails | undefined = $state();
  let every: LiveDetails | undefined = $state();
  let sheet: LiveDetails | undefined = $state();
  const onsignin = fn();
  // Only this story's forge has a status page, so no other story shows one.
  registerForgeCapabilities([
    {
      forge: "statusforge",
      capabilities: { statusPageUrl: "https://status.example.test" },
    },
  ]);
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
    await expect(within(dialog).getByText("Budget spent")).toBeTruthy();
    await expect(within(dialog).getByText("0 of 5,000 left")).toBeTruthy();
    await expect(within(dialog).getByText("Not reported.")).toBeTruthy();
    await expect(
      within(dialog).queryByRole("button", { name: "Retry github" }),
    ).toBe(null);
    await expect(
      within(dialog).getByText(/Read-only until the budgets reset/),
    ).toBeTruthy();
    // The cause and what still works, as the rate limit banner said them.
    await userEvent.click(within(dialog).getByText("Why?"));
    await expect(
      within(dialog).getByText(/not a fault in the dashboard/),
    ).toBeTruthy();
    await expect(
      within(dialog).getByRole("link", { name: /rate limit docs/ }),
    ).toHaveAttribute("href", "https://docs.example/limits");
    await userEvent.click(within(dialog).getByText("What still works"));
    await expect(within(dialog).getByText(/View pipeline/)).toBeTruthy();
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
      { forge: "gitea" },
      {
        forge: "github",
        rateLimits: [
          {
            name: "rest",
            limit: 5000,
            remaining: 0,
            resetsAt: ahead(),
            helpUrl: "https://docs.example/limits",
          },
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
    await expect(
      within(dialog).getAllByRole("heading", { level: 3 }),
    ).toHaveLength(2);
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

<!-- What the banners said: where to read the forge's own status, how old the
     data on screen is, and where the forge explains a spent budget. -->
<Story
  asChild
  name="Links and age"
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Open details" }),
    );
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    await expect(
      within(dialog).getByRole("link", { name: /status page/ }),
    ).toHaveAttribute("href", "https://status.example.test");
    await expect(
      within(dialog).getByRole("link", { name: /rate limit/ }),
    ).toHaveAttribute("href", "https://docs.example.test/limits");
    await expect(within(dialog).getByText(/Showing data from/)).toBeTruthy();
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
>
  <button type="button" onclick={(e) => linked?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={linked}
    forges={[
      {
        forge: "statusforge",
        reachable: false,
        errorKind: "unreachable",
        staleSince: new Date(Date.now() - 300_000).toISOString(),
      },
      {
        forge: "gitea",
        rateLimits: [
          {
            name: "rest",
            limit: 5000,
            remaining: 0,
            resetsAt: ahead(),
            helpUrl: "https://docs.example.test/limits",
          },
        ],
      },
    ]}
  />
</Story>

<!-- What the banner for an unreachable forge used to say: the forge's incident,
     what to do, the older data, the facts of the failed refresh and a note when
     the fault looks to be on this side. -->
<Story
  asChild
  name="Outage facts"
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Open details" }),
    );
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    await expect(
      within(dialog).getByText(/reports an incident: Degraded API/),
    ).toBeVisible();
    await expect(
      within(dialog).getByText("Retrying automatically."),
    ).toBeVisible();
    await expect(
      within(dialog).getByText(/2 repositories show older data/),
    ).toBeVisible();
    await expect(
      within(dialog).getByText(/This looks like a problem on this side/),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole("button", { name: /^Retry/ }).offsetHeight,
    ).toBeGreaterThanOrEqual(44);
    await expect(
      within(dialog).getByRole("button", { name: "Copy error details" })
        .offsetHeight,
    ).toBeGreaterThanOrEqual(44);
    await expect(
      within(dialog).getByRole("button", { name: "Close" }).offsetHeight,
    ).toBeGreaterThanOrEqual(44);
    await userEvent.click(within(dialog).getByText("Last failed refresh"));
    await expect(within(dialog).getByText("In a row:")).toBeVisible();
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
>
  <button type="button" onclick={(e) => outage?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={outage}
    {onretry}
    shared={{ looksLocal: true, signals: ["dns"] }}
    forges={[
      {
        forge: "github",
        reachable: false,
        errorKind: "unreachable",
        staleRepoCount: 2,
        providerStatus: {
          indicator: "major",
          incidents: ["Degraded API"],
          components: [],
        },
        failure: {
          path: "error",
          request: "listing",
          fault: "dns",
          at: new Date().toISOString(),
          consecutive: 2,
        },
      },
    ]}
  />
</Story>

<!-- Every forge is listed, faults first, each with its state in words. A
     healthy forge with no budget says so, a held forge says until when, and
     Copy error details sits only on a forge with a fault. -->
<Story
  asChild
  name="Every forge listed"
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Open details" }),
    );
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    const names = within(dialog)
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    await expect(names).toEqual(["forgejo", "github", "gitea"]);
    await expect(within(dialog).getByText("Not reachable")).toBeVisible();
    await expect(within(dialog).getAllByText("Answering")).toHaveLength(2);
    // Only the forge that answers and reports no budget says so; the one that
    // can't be reached draws no gauge.
    await expect(within(dialog).getAllByText("Not reported.")).toHaveLength(1);
    await expect(
      within(dialog).getByText(/Background refreshes are held until/),
    ).toBeVisible();
    await expect(
      within(dialog).getAllByRole("button", { name: "Copy error details" }),
    ).toHaveLength(1);
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
>
  <button type="button" onclick={(e) => every?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={every}
    {onretry}
    forges={[
      {
        forge: "github",
        refreshHeldUntil: ahead(),
        rateLimits: [
          { name: "rest", limit: 5000, remaining: 100, resetsAt: ahead() },
        ],
      },
      { forge: "forgejo", reachable: false, errorKind: "unreachable" },
      { forge: "gitea" },
    ]}
  />
</Story>

<!-- An expired sign-in is the one fault the person fixes from here: Sign in is
     offered and Retry is not. -->
<Story
  asChild
  name="Sign-in expired"
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Open details" }),
    );
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    await expect(
      within(dialog).queryByRole("button", { name: /^Retry/ }),
    ).toBeNull();
    await expect(
      within(dialog).getByRole("button", { name: "Sign in" }).offsetHeight,
    ).toBeGreaterThanOrEqual(44);
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Sign in" }),
    );
    await expect(onsignin).toHaveBeenCalled();
  }}
>
  <button type="button" onclick={(e) => expired?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={expired}
    {onsignin}
    {onretry}
    forges={[
      { forge: "github", reachable: false, errorKind: "signin_expired" },
    ]}
  />
</Story>

<!-- On a phone the details are a sheet pinned to the bottom edge and as wide
     as the screen, not a centred dialog (#6350). Closing hands focus back. -->
<Story
  asChild
  name="Phone sheet"
  globals={{ viewport: { value: "mobile1" } }}
  play={async ({ canvasElement }) => {
    const opener = within(canvasElement).getByRole("button", {
      name: "Open details",
    });
    await userEvent.click(opener);
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    // The catalog scan draws every story at desktop width too, where the
    // dialog is centred; the sheet's geometry holds only where the phone
    // viewport applies (the test runner's), so it is asserted there.
    if (window.matchMedia("(max-width: 640px)").matches) {
      const box = dialog.getBoundingClientRect();
      await expect(Math.round(box.bottom)).toBe(window.innerHeight);
      await expect(Math.round(box.left)).toBe(0);
      // Square at the bottom, as a sheet is, not a centred dialog.
      await expect(getComputedStyle(dialog).borderBottomLeftRadius).toBe("0px");
      await expect(
        within(dialog).getByRole("button", { name: "Close" }).offsetHeight,
      ).toBeGreaterThanOrEqual(44);
    }
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Close" }),
    );
    await waitFor(() => expect(document.activeElement).toBe(opener));
  }}
>
  <button type="button" onclick={(e) => sheet?.open(e.currentTarget)}>
    Open details
  </button>
  <LiveDetails
    bind:this={sheet}
    {onretry}
    forges={[{ forge: "github", reachable: false, errorKind: "unreachable" }]}
  />
</Story>
