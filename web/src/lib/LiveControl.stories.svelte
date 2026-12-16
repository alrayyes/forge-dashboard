<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, fn, userEvent, waitFor, within } from "storybook/test";
  import LiveControl from "./LiveControl.svelte";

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

  const spent = (remaining = 0) => [
    {
      name: "rest" as const,
      limit: 5000,
      remaining,
      resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
    },
  ];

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

<!-- A rejected token: the worst fault, named with its forge (#6350). -->
<Story
  name="Token rejected"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", reachable: false, errorKind: "unauthorized" }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("github: token rejected");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- A wrong instance URL (#6350). -->
<Story
  name="Wrong URL"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", reachable: false, errorKind: "not_found" }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("github: wrong URL");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- A spent budget names itself although the forge answers (#6350). -->
<Story
  name="Budget spent"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", rateLimits: spent() }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("github: budget spent");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- An expired sign-in (#6350). -->
<Story
  name="Sign-in expired"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      { forge: "github", reachable: false, errorKind: "signin_expired" },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("github: sign-in expired");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- The forge answers with an upstream error (#6350). -->
<Story
  name="Degraded"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      { forge: "github", reachable: false, errorKind: "upstream_error" },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("github: degraded");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- A forge that does not answer, with no more specific kind (#6350). -->
<Story
  name="Not reachable"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", reachable: false }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("github: not reachable");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- Two faulty forges: the worst one is named and the other is counted. -->
<Story
  name="Two faults"
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [
      { forge: "github", reachable: false, errorKind: "upstream_error" },
      { forge: "forgejo", reachable: false, errorKind: "unauthorized" },
    ],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await expect(
      control(canvasElement).querySelector(".live-status")?.textContent?.trim(),
    ).toBe("forgejo: token rejected +1");
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>

<!-- The details sheet at phone width, open, with no violation (#6350). -->
<Story
  name="Details at phone width"
  globals={{ viewport: { value: "mobile1" } }}
  args={{
    paused: false,
    updatedAt: ago(12),
    forges: [{ forge: "github", rateLimits: spent() }],
    onpause,
    onrefresh,
  }}
  play={async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: "github: budget spent",
      }),
    );
    await expect(
      within(canvasElement).getByRole("dialog", { name: "Forge status" }),
    ).toBeTruthy();
    await expectNoViolations(canvasElement, "light");
    await expectNoViolations(canvasElement, "dark");
  }}
/>
