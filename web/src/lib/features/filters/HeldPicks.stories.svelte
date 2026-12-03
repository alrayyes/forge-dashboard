<script module lang="ts">
  import { defineMeta } from "@storybook/addon-svelte-csf";
  import { expect, fn, userEvent, within } from "storybook/test";
  import HeldPicks from "./HeldPicks.svelte";

  const { Story } = defineMeta({
    title: "HeldPicks",
    component: HeldPicks,
    args: { onclear: fn() },
  });

  const author = {
    group: "shared" as const,
    key: "author",
    name: "author",
    text: "ryan",
    noForge: true,
  };
  const label = {
    group: "shared" as const,
    key: "label",
    name: "label",
    text: "bug",
  };
</script>

<Story
  name="One pick"
  args={{ picks: [label] }}
  play={async ({ canvasElement, args }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      'Saved label "bug" is not on this page.',
    );
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: 'Clear saved label "bug"',
      }),
    );
    await expect(args.onclear).toHaveBeenCalledWith(label);
  }}
/>

<Story
  name="A pick with no forge"
  args={{ picks: [author, label] }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("status")).toHaveTextContent(
      'Saved author "ryan" has no forge and is not on this page.',
    );
    await expect(within(canvasElement).getAllByRole("button")).toHaveLength(2);
  }}
/>

<Story
  name="Nothing held"
  args={{ picks: [] }}
  play={async ({ canvasElement }) => {
    const note = within(canvasElement).getByRole("status");
    await expect(note.textContent?.trim()).toBe("");
    await expect(note.querySelector(".held-pick")).toBeNull();
  }}
/>
