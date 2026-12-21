<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, within } from "storybook/test";
  import PackagePill from "./PackagePill.svelte";

  const link = (type: string) => ({
    type,
    href: `https://example.com/demo-lab/portal/packages/${type}`,
    label: `${type} package portal 2.4.1, open`,
  });

  const { Story } = defineMeta({
    title: "PackagePill",
    component: PackagePill,
    args: { packages: { pills: [link("npm")], more: 0 } },
    parameters: { a11y: { test: "error" } },
  });
</script>

<!-- One package of the release's version: the type is the only word, the
     link's name carries the package. -->
<Story
  name="One package"
  play={async ({ canvasElement }) => {
    const pill = within(canvasElement).getByRole("link", {
      name: "npm package portal 2.4.1, open",
    });
    await expect(pill).toHaveTextContent("npm");
    await expect(pill).toHaveAttribute(
      "href",
      "https://example.com/demo-lab/portal/packages/npm",
    );
    await expect(pill).toHaveAttribute("rel", "noopener noreferrer");
  }}
/>

<!-- Two types sit side by side. -->
<Story
  name="Two types"
  args={{ packages: { pills: [link("container"), link("npm")], more: 0 } }}
  play={async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getAllByTestId("package-pill"),
    ).toHaveLength(2);
  }}
/>

<!-- More than two: two show, the rest are counted. -->
<Story
  name="Two and two more"
  args={{ packages: { pills: [link("container"), link("maven")], more: 2 } }}
  play={async ({ canvasElement }) => {
    const more = within(canvasElement).getByTestId("package-more");
    await expect(more).toHaveTextContent("+2");
    await expect(more).toHaveTextContent("and 2 more package types");
  }}
/>

<!-- No web address came with the package: the pill names the type and is not
     a link. -->
<Story
  name="No link"
  args={{
    packages: {
      pills: [{ type: "npm", href: null, label: "npm package portal 2.4.1" }],
      more: 0,
    },
  }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("link")).toBeNull();
    await expect(
      within(canvasElement).getByTestId("package-pill"),
    ).toHaveTextContent("npm package portal 2.4.1");
  }}
/>

<!-- A version with no package draws nothing. -->
<Story
  name="Nothing"
  args={{ packages: { pills: [], more: 0 } }}
  play={async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByTestId("package-pills"),
    ).toBeNull();
  }}
/>
