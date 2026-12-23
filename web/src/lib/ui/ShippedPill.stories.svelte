<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, within } from "storybook/test";
  import { shippedModel } from "../shipped-in.js";
  import ShippedPill from "./ShippedPill.svelte";

  const release = (tag: string) => ({
    tag,
    name: "",
    url: `https://example.com/demo-lab/portal/releases/tag/${tag}`,
    publishedAt: "2026-12-01T00:00:00Z",
    prerelease: false,
  });

  const { Story } = defineMeta({
    title: "ShippedPill",
    component: ShippedPill,
    args: { model: shippedModel([release("v1.4.0")]) },
    parameters: { a11y: { test: "error" } },
  });
</script>

<!-- One release: the pill says it and links to it. -->
<Story
  name="One release"
  play={async ({ canvasElement }) => {
    const pill = within(canvasElement).getByRole("link", {
      name: "Shipped in v1.4.0",
    });
    await expect(pill).toHaveAttribute(
      "href",
      "https://example.com/demo-lab/portal/releases/tag/v1.4.0",
    );
    await expect(pill).toHaveAttribute(
      "title",
      "Shipped in v1.4.0. Opens the release.",
    );
  }}
/>

<!-- A backport: the row shows the first and counts the rest. -->
<Story
  name="Backported, on a row"
  args={{
    model: shippedModel([
      release("v1.4.0"),
      release("v1.3.2"),
      release("v1.2.9"),
    ]),
  }}
  play={async ({ canvasElement }) => {
    const pills = within(canvasElement).getAllByRole("link");
    await expect(pills).toHaveLength(1);
    await expect(pills[0]).toHaveTextContent("Shipped in v1.4.0");
    await expect(pills[0]).toHaveTextContent("+2");
    await expect(pills[0]).toHaveAttribute(
      "title",
      expect.stringContaining("Also in v1.3.2, v1.2.9"),
    );
  }}
/>

<!-- A dialog lists every release. -->
<Story
  name="Backported, in a dialog"
  args={{
    all: true,
    model: shippedModel([release("v1.4.0"), release("v1.3.2")]),
  }}
  play={async ({ canvasElement }) => {
    const pills = within(canvasElement).getAllByRole("link");
    await expect(pills.map((p) => p.textContent?.trim())).toEqual([
      "Shipped in v1.4.0",
      "Also in v1.3.2",
    ]);
  }}
/>

<!-- Nothing shipped it: nothing is drawn. -->
<Story
  name="Unreleased"
  args={{ model: shippedModel([]) }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("link")).toBeNull();
    await expect(
      canvasElement.querySelector("[data-testid=shipped-pills]"),
    ).toBeNull();
  }}
/>
