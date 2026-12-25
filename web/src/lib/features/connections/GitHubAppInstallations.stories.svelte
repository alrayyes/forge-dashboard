<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, within } from "storybook/test";
  import GitHubAppInstallations from "./GitHubAppInstallations.svelte";

  const contents = {
    name: "contents",
    need: "read" as const,
    have: "none" as const,
  };

  const { Story } = defineMeta({
    title: "Connections/GitHubAppInstallations",
    component: GitHubAppInstallations,
  });
</script>

<Story
  name="Missing permissions"
  args={{
    installations: [
      {
        id: 1,
        name: "acme-demo",
        missing: [contents],
        optional: [],
        settingsUrl: "https://github.com/settings/installations/1",
      },
      {
        id: 2,
        name: "an-organization-with-a-very-long-demo-name",
        missing: [
          { name: "pull_requests", need: "write", have: "read" },
          contents,
        ],
        optional: ["deployments"],
        settingsUrl: "",
      },
    ],
  }}
  play={async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("acme-demo")).toBeVisible();
    await expect(
      canvas.getByText("Pull requests: needs write access, has read access"),
    ).toBeVisible();
  }}
/>

<Story
  name="Not checked"
  args={{
    installations: [
      {
        id: 3,
        name: "globex-demo",
        missing: null,
        optional: [],
        settingsUrl: "",
      },
    ],
  }}
  play={async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(/couldn't be checked/),
    ).toBeVisible();
  }}
/>
