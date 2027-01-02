<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import axe from "axe-core";
  import { expect, userEvent } from "storybook/test";
  import FilterGroup from "./FilterGroup.svelte";
  import FilterPill from "../FilterPill.svelte";
  import { setPicked } from "./pill-radio.js";

  // A group of pills says how many it takes. One choice is a radio group: the
  // group is named, each pill is a radio, one is checked, arrows move the
  // choice and Tab leaves in one stop (ARIA APG, Radio group pattern,
  // https://www.w3.org/WAI/ARIA/apg/patterns/radio/). Several choices stay
  // toggle buttons with aria-pressed (APG, Button pattern).
  const { Story } = defineMeta({
    title: "FilterGroup",
    component: FilterGroup,
  });

  // The page sets the pick on the buttons itself, so the story does too.
  function pick(group: HTMLElement, clicked: HTMLElement) {
    for (const b of group.querySelectorAll<HTMLElement>(".filter-pill"))
      setPicked(b, b === clicked);
  }

  const radios = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLElement>("[role=radio]"),
  ];

  async function expectOneChoice(el: HTMLElement) {
    const group = el.querySelector<HTMLElement>("[role=radiogroup]");
    await expect(group).not.toBeNull();
    const label = group?.querySelector(".filter-group-label");
    await expect(group?.getAttribute("aria-labelledby")).toBe(label?.id);
    await expect(el.querySelectorAll("[aria-pressed]")).toHaveLength(0);
    const all = radios(el);
    await expect(all.map((r) => r.tagName)).toEqual([
      "BUTTON",
      "BUTTON",
      "BUTTON",
    ]);
    await expect(all.map((r) => r.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    // One tab stop: the checked radio.
    await expect(all.map((r) => r.tabIndex)).toEqual([0, -1, -1]);

    all[0].focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(document.activeElement).toBe(all[1]);
    await expect(all.map((r) => r.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
      "false",
    ]);
    await expect(all.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);

    await userEvent.keyboard("{ArrowDown}");
    await expect(document.activeElement).toBe(all[2]);
    await userEvent.keyboard("{ArrowRight}");
    await expect(document.activeElement).toBe(all[0]);
    await userEvent.keyboard("{ArrowLeft}");
    await expect(document.activeElement).toBe(all[2]);
    await userEvent.keyboard("{Home}");
    await expect(document.activeElement).toBe(all[0]);
    await userEvent.keyboard("{End}");
    await expect(document.activeElement).toBe(all[2]);
    await expect(all[2].getAttribute("aria-checked")).toBe("true");

    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }

  async function expectSkipsLocked(el: HTMLElement) {
    const all = radios(el);
    all[0].focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(document.activeElement).toBe(all[2]);
    await expect(all[1].getAttribute("aria-checked")).toBe("false");
  }

  async function expectSeveral(el: HTMLElement) {
    await expect(el.querySelector("[role=radiogroup]")).toBeNull();
    await expect(el.querySelector("[role=radio]")).toBeNull();
    const group = el.querySelector("[role=group]");
    await expect(group?.getAttribute("aria-describedby")).toContain("-hint");
    const buttons = [...el.querySelectorAll<HTMLElement>(".filter-pill")];
    await expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "true",
    ]);
    await expect(buttons.map((b) => b.tabIndex)).toEqual([0, 0, 0]);
    const { violations } = await axe.run(el);
    await expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
</script>

<Story
  asChild
  name="One choice"
  play={async ({ canvasElement }) => expectOneChoice(canvasElement)}
>
  <FilterGroup label="Forge" id="story-one">
    <FilterPill
      pressed={true}
      count={42}
      onclick={(e) =>
        pick(e.currentTarget.closest("[role=radiogroup]")!, e.currentTarget)}
    >
      All
    </FilterPill>
    <FilterPill
      pressed={false}
      count={30}
      onclick={(e) =>
        pick(e.currentTarget.closest("[role=radiogroup]")!, e.currentTarget)}
    >
      GitHub
    </FilterPill>
    <FilterPill
      pressed={false}
      count={12}
      onclick={(e) =>
        pick(e.currentTarget.closest("[role=radiogroup]")!, e.currentTarget)}
    >
      Forgejo
    </FilterPill>
  </FilterGroup>
</Story>

<Story
  asChild
  name="One choice with a locked pill"
  play={async ({ canvasElement }) => expectSkipsLocked(canvasElement)}
>
  <FilterGroup label="Forge" id="story-locked">
    <FilterPill
      pressed={true}
      onclick={(e) =>
        pick(e.currentTarget.closest("[role=radiogroup]")!, e.currentTarget)}
    >
      All
    </FilterPill>
    <FilterPill pressed={false} aria-disabled="true" data-no-match="true">
      GitHub
    </FilterPill>
    <FilterPill
      pressed={false}
      onclick={(e) =>
        pick(e.currentTarget.closest("[role=radiogroup]")!, e.currentTarget)}
    >
      Forgejo
    </FilterPill>
  </FilterGroup>
</Story>

<Story
  asChild
  name="Several choices"
  play={async ({ canvasElement }) => expectSeveral(canvasElement)}
>
  <FilterGroup
    label="Event"
    id="story-many"
    multiple
    hint="Choose one or more"
    chosen={2}
  >
    <FilterPill pressed={false}>Any</FilterPill>
    <FilterPill pressed={true}>Pushes</FilterPill>
    <FilterPill pressed={true}>Settings</FilterPill>
  </FilterGroup>
</Story>
