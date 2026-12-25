<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, fn, within } from "storybook/test";
  import PermissionsNotice from "./PermissionsNotice.svelte";

  const account = {
    forge: "github" as const,
    account: "demo-lab",
    url: "https://github.com/apps/example-board/installations/new",
    permissions: [
      "secret_scanning_alerts",
      "security_events",
      "repository_advisories",
      "deployments",
    ].map((name) => ({ name, required: "read" as const })),
  };

  const { Story } = defineMeta({
    title: "PermissionsNotice",
    component: PermissionsNotice,
    args: { account, ondismiss: fn() },
  });
</script>

<!-- Everything one account has still to accept, in one notice. -->
<Story
  name="Read-only permissions"
  play={async ({ canvasElement, args, userEvent }) => {
    const notice = within(canvasElement).getByRole("region", {
      name: "Some things can't be read yet",
    });
    await expect(notice).toHaveTextContent("Repository security advisories");
    await userEvent.click(
      within(notice).getByRole("button", { name: "Not now" }),
    );
    await expect(args.ondismiss).toHaveBeenCalled();
  }}
/>
