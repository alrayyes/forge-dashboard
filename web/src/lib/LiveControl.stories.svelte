<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn, userEvent, waitFor, within } from "storybook/test";
  import LiveControl from "./LiveControl.svelte";
  import { liveStatus } from "./live-control";

  const { Story } = defineMeta({
    title: "LiveControl",
    component: LiveControl,
  });

  const ago = (seconds: number) =>
    new Date(Date.now() - seconds * 1000).toISOString();

  const control = (el: HTMLElement) =>
    el.querySelector(".live-control") as HTMLElement;

  // Runs axe over the story in the given theme and fails on any violation,
  // with the rule ids in the message. The theme is put back afterwards.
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

  // The status word the control shows must be what liveStatus() says for these
  // forges (#7528), and it must pass axe in both themes.
  async function expectFaultWord(
    el: HTMLElement,
    forges: Parameters<typeof liveStatus>[1],
  ) {
    const word = liveStatus(false, forges);
    await expect(word).not.toBe("Live");
    await expect(
      control(el).querySelector(".live-status")?.textContent?.trim(),
    ).toBe(word);
    await expectNoViolations(el, "light");
    await expectNoViolations(el, "dark");
  }

  const onpause = fn();
  const onrefresh = fn();
</script>

<script lang="ts">
  let paused = $state(false);
  let freshness = $state({ heardAt: 0, downSince: null });
</script>

<!-- Live: the status word, the age of the snapshot, the switch and refresh,
     in that order, as one named group (#3699, #6137). -->
<Story
  name="Live"
  args={{ paused: false, updatedAt: ago(12), onpause, onrefresh }}
  beforeEach={() => {
    onpause.mockClear();
    onrefresh.mockClear();
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    await expect(live.getAttribute("role")).toBe("group");
    await expect(live.getAttribute("aria-label")).toBe("Live updates");
    await expect(live.querySelector(".live-status")?.textContent).toBe("Live");
    // The switch shows the state by its position, so there is no dot.
    await expect(live.querySelector(".live-dot")).toBeNull();
    await expect(live.querySelector(".live-updated")?.textContent).toMatch(
      /^updated \d+s ago$/,
    );
    // Status, time, switch, refresh: in that order.
    await expect(
      [...live.querySelectorAll(".live-status, .live-updated, button")].map(
        (c) => c.id || c.getAttribute("class")?.split(" ")[0],
      ),
    ).toEqual([
      "live-status",
      "live-updated",
      "pause-updates-button",
      "force-refresh-button",
    ]);

    const toggle = within(live).getByRole("switch", { name: "Live updates" });
    await expect(toggle.getAttribute("aria-checked")).toBe("true");
    // The button has no words of its own, so none can swap.
    await expect(toggle.textContent).toBe("");
    await expect(toggle.id).toBe("pause-updates-button");
    await expect(toggle.getAttribute("type")).toBe("button");
    const refresh = within(live).getByRole("button", { name: "Refresh now" });
    await expect(refresh.id).toBe("force-refresh-button");
    await expect(refresh.getAttribute("type")).toBe("button");
    await expect(refresh.getAttribute("title")).toBe("Refresh now");
    await expect(
      refresh.querySelector("svg")?.getAttribute("aria-hidden"),
    ).toBe("true");
    await expect(refresh.getAttribute("aria-disabled")).toBeNull();

    await userEvent.click(toggle);
    await expect(onpause).toHaveBeenCalledTimes(1);
    await userEvent.click(refresh);
    await expect(onrefresh).toHaveBeenCalledTimes(1);
  }}
/>

<!-- Paused: the word changes and the switch is off, the time stays. The
     switch keeps its name. -->
<Story
  name="Paused"
  args={{ paused: true, updatedAt: ago(7200), onpause, onrefresh }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    await expect(live.querySelector(".live-status")?.textContent).toBe(
      "Paused",
    );
    await expect(live.querySelector(".live-updated")?.textContent).toBe(
      "updated 2h ago",
    );
    await expect(
      within(live)
        .getByRole("switch", { name: "Live updates" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  }}
/>

<!-- No snapshot yet: the time is left out rather than drawn as 0s. -->
<Story
  name="No time yet"
  args={{ paused: false, updatedAt: null, onpause, onrefresh }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    await expect(live.querySelector(".live-updated")).toBeNull();
    await expect(live.querySelector(".live-status")?.textContent).toBe("Live");
  }}
/>

<!-- A refresh the user asked for is running: aria-disabled keeps keyboard
     focus on the button, and a press is ignored. -->
<Story
  name="Refreshing"
  args={{
    paused: false,
    updatedAt: ago(30),
    onpause,
    onrefresh,
    refreshing: true,
  }}
  beforeEach={() => onrefresh.mockClear()}
  play={async ({ canvasElement }) => {
    const refresh = within(control(canvasElement)).getByRole("button", {
      name: "Refresh now",
    });
    await expect(refresh.getAttribute("aria-disabled")).toBe("true");
    await expect(refresh.hasAttribute("disabled")).toBe(false);
    await expect(refresh.classList.contains("is-refreshing")).toBe(true);
    refresh.focus();
    await expect(document.activeElement).toBe(refresh);
    await userEvent.click(refresh);
    await userEvent.keyboard("{Enter}");
    await expect(onrefresh).not.toHaveBeenCalled();
    await expect(document.activeElement).toBe(refresh);
  }}
/>

<!-- The page owns what a press does and passes it back as `paused`: the word
     and the switch follow, both ways, by Space. -->
<Story
  asChild
  name="Switched off and on"
  beforeEach={() => {
    paused = false;
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    const toggle = within(live).getByRole("switch", { name: "Live updates" });
    const word = () => live.querySelector(".live-status")?.textContent;
    toggle.focus();
    await userEvent.keyboard(" ");
    await expect(word()).toBe("Paused");
    await expect(toggle.getAttribute("aria-checked")).toBe("false");
    await userEvent.keyboard(" ");
    await expect(word()).toBe("Live");
    await expect(toggle.getAttribute("aria-checked")).toBe("true");
    await expect(document.activeElement).toBe(toggle);
  }}
>
  <LiveControl
    {paused}
    updatedAt={ago(5)}
    onpause={() => (paused = !paused)}
    {onrefresh}
  />
</Story>

<!-- A forge with a cause has rows held from an earlier read, so the control
     does not call them live (#4998). -->
<Story
  name="Slow to answer"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ cause: "slow" }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    await expect(live.querySelector(".live-status")?.textContent?.trim()).toBe(
      "Slow to answer",
    );
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<Story
  name="Starting up"
  args={{
    paused: false,
    updatedAt: ago(300),
    forges: [{ cause: "starting" }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    await expect(live.querySelector(".live-status")?.textContent?.trim()).toBe(
      "Starting up",
    );
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- Nothing has arrived for longer than two read intervals (#6135): the word
     changes and one polite line says so. -->
<Story
  name="Not updating"
  args={{
    paused: false,
    updatedAt: ago(300),
    freshness: { heardAt: Date.now() - 300_000, downSince: null },
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    await expect(live.querySelector(".live-status")?.textContent?.trim()).toBe(
      "Not updating",
    );
    await expect(within(canvasElement).getByRole("status").textContent).toBe(
      "Not updating",
    );
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- Updates arrive again: Live comes back by itself, and is said once. -->
<Story
  asChild
  name="Updates resume"
  beforeEach={() => {
    freshness = { heardAt: Date.now() - 300_000, downSince: null };
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    const word = () =>
      live.querySelector(".live-status")?.textContent?.trim() ?? "";
    await expect(word()).toBe("Not updating");
    await userEvent.click(
      within(live).getByRole("switch", { name: "Live updates" }),
    );
    await waitFor(() => expect(word()).toBe("Live"));
    await expect(within(canvasElement).getByRole("status").textContent).toBe(
      "Updates resumed",
    );
  }}
>
  <!-- The switch stands in for the next answer from the server. -->
  <LiveControl
    paused={false}
    updatedAt={ago(5)}
    {freshness}
    onpause={() => (freshness = { heardAt: Date.now(), downSince: null })}
    {onrefresh}
  />
</Story>

<!-- Paused wins on screen, so the line says nothing the control does not
     show. -->
<Story
  name="Paused while nothing arrives"
  args={{
    paused: true,
    updatedAt: ago(300),
    freshness: { heardAt: Date.now() - 300_000, downSince: null },
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("Paused");
    await expect(within(canvasElement).getByRole("status").textContent).toBe(
      "",
    );
  }}
/>

<!-- No accessibility violations in either theme, live and paused. -->
<Story
  name="Live, light and dark"
  args={{ paused: false, updatedAt: ago(12), onpause, onrefresh }}
  play={async ({ canvasElement }) => {
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<Story
  name="Paused, light and dark"
  args={{ paused: true, updatedAt: ago(7200), onpause, onrefresh }}
  play={async ({ canvasElement }) => {
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- A budget that is running low but not spent: an amber chip names the
     forge, and the status word stays Live (#6350). -->
<Story
  name="Low budget"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      {
        forge: "github",
        rateLimits: [
          {
            name: "rest",
            limit: 5000,
            remaining: 100,
            resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        ],
      },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    await expect(live.querySelector(".live-low")?.textContent?.trim()).toBe(
      "github: budget low",
    );
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- A fault gives the status words something to open: the details dialog, and
     closing it hands focus back to the status (#6350). -->
<Story
  name="Opens details"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", reachable: false, errorKind: "unreachable" }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    const status = within(canvasElement).getByRole("button", {
      name: "github: not reachable",
    });
    await userEvent.click(status);
    const dialog = within(canvasElement).getByRole("dialog", {
      name: "Forge status",
    });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Close" }),
    );
    await waitFor(() => expect(document.activeElement).toBe(status));
  }}
/>

<!-- One story per fault kind the status names (#7528). -->
<Story
  name="Fault: Token rejected"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", errorKind: "unauthorized", reachable: false }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement, args }) => {
    await expectFaultWord(canvasElement, args.forges);
  }}
/>
<Story
  name="Fault: Wrong URL"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", errorKind: "not_found", reachable: false }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement, args }) => {
    await expectFaultWord(canvasElement, args.forges);
  }}
/>
<Story
  name="Fault: Budget spent"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      {
        forge: "github",
        rateLimits: [
          {
            name: "rest",
            limit: 5000,
            remaining: 0,
            resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        ],
      },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement, args }) => {
    await expectFaultWord(canvasElement, args.forges);
  }}
/>
<Story
  name="Fault: Sign-in expired"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      { forge: "github", errorKind: "signin_expired", reachable: false },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement, args }) => {
    await expectFaultWord(canvasElement, args.forges);
  }}
/>
<Story
  name="Fault: Degraded"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      { forge: "github", errorKind: "upstream_error", reachable: false },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement, args }) => {
    await expectFaultWord(canvasElement, args.forges);
  }}
/>
<Story
  name="Fault: Not reachable"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", errorKind: "unreachable", reachable: false }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement, args }) => {
    await expectFaultWord(canvasElement, args.forges);
  }}
/>
<Story
  name="Fault: Two faulty forges"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      { forge: "github", errorKind: "unauthorized", reachable: false },
      { forge: "forgejo", errorKind: "unreachable", reachable: false },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement, args }) => {
    await expect(liveStatus(false, args.forges)).toMatch(/ \+1$/);
    await expectFaultWord(canvasElement, args.forges);
  }}
/>

<!-- The status word and the age text share one baseline, and the switch and
     refresh stay centred on the control, at desktop and phone width, in both
     themes (#7553). The word is a button here, the case that sat low. -->
<Story
  name="Shares one baseline"
  args={{
    paused: false,
    updatedAt: ago(32),
    forges: [{ forge: "github", reachable: false, errorKind: "unreachable" }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    const live = control(canvasElement);
    const status = live.querySelector(".live-status") as HTMLElement;
    const updated = live.querySelector(".live-updated") as HTMLElement;
    const sw = live.querySelector(".live-switch") as HTMLElement;
    const refresh = live.querySelector(".live-refresh") as HTMLElement;
    // Same font size on both words, so the bottom of a text box is the
    // baseline's offset from it alike: equal bottoms mean one baseline.
    const textBottom = (node: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().bottom;
    };
    const middle = (node: HTMLElement) => {
      const box = node.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    const wrap = canvasElement.style.width;
    try {
      for (const theme of ["light", "dark"]) {
        for (const width of ["1280px", "390px"]) {
          root.setAttribute("data-theme", theme);
          canvasElement.style.width = width;
          const gap = Math.abs(textBottom(status) - textBottom(updated));
          await expect(gap, `${theme} ${width} baseline gap`).toBeLessThan(1);
          await expect(
            Math.abs(middle(sw) - middle(refresh)),
            `${theme} ${width} switch and refresh centre`,
          ).toBeLessThan(1);
          await expect(
            Math.abs(middle(sw) - middle(live)),
            `${theme} ${width} switch on the control's centre`,
          ).toBeLessThan(1);
        }
      }
    } finally {
      canvasElement.style.width = wrap;
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    }
  }}
/>
