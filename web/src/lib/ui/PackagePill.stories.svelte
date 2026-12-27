<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, within } from "storybook/test";
  import PackagePill from "./PackagePill.svelte";
  import { loadPackageMarks } from "./package-marks-loaded.svelte.js";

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
    // The logos arrive after the first pill asks for them. A story is about the
    // pill that has them.
    beforeEach: () => loadPackageMarks(),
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

<!-- A type with a logo shows it beside the type name, hidden from a screen
     reader because the name is text. -->
<Story
  name="Docker mark for a container"
  args={{ packages: { pills: [link("container")], more: 0 } }}
  play={async ({ canvasElement }) => {
    const pill = within(canvasElement).getByTestId("package-pill");
    const icon = pill.querySelector("svg");
    await expect(icon).toHaveAttribute("data-mark", "container");
    await expect(icon).toHaveAttribute("aria-hidden", "true");
    await expect(pill).toHaveTextContent("container");
  }}
/>

<!-- Generic, and a type a forge adds later, keep the box. -->
<Story
  name="Box for generic and unknown types"
  args={{
    packages: { pills: [link("generic"), link("brand-new")], more: 0 },
  }}
  play={async ({ canvasElement }) => {
    const icons = canvasElement.querySelectorAll(".pkg-pill svg");
    await expect(icons).toHaveLength(2);
    for (const icon of icons) {
      await expect(icon).toHaveAttribute("data-mark", "box");
      await expect(icon).toHaveAttribute("aria-hidden", "true");
    }
  }}
/>

<!-- The sheet: every type, one pill each, to check each mark against the
     theme's pill background. -->
<Story
  name="Every type"
  args={{ packages: { pills: [], more: 0 } }}
  play={async ({ canvasElement }) => {
    const pills = canvasElement.querySelectorAll(".pkg-pill");
    await expect(pills).toHaveLength(22);
    await expect(
      canvasElement.querySelectorAll("svg[data-mark='box']"),
    ).toHaveLength(1);
  }}
>
  {#snippet template()}
    <div style="display: flex; flex-wrap: wrap; gap: 6px; max-width: 320px">
      {#each ["container", "npm", "composer", "pypi", "maven", "nuget", "rubygems", "cargo", "go", "debian", "rpm", "alpine", "arch", "helm", "conda", "conan", "swift", "pub", "vagrant", "cran", "chef", "generic"] as type (type)}
        <PackagePill packages={{ pills: [link(type)], more: 0 }} />
      {/each}
    </div>
  {/snippet}
</Story>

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
