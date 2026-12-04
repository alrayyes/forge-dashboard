<script module lang="ts">
  import { defineMeta } from "@storybook/addon-svelte-csf";
  import { expect, fn, userEvent, within } from "storybook/test";
  import ErrorBanner from "./ErrorBanner.svelte";

  const { Story } = defineMeta({
    title: "ErrorBanner",
    component: ErrorBanner,
  });
</script>

<Story
  name="Failed read, with Retry"
  args={{
    error: {
      message: "The backend answered with an error (500)",
      onretry: fn(),
    },
  }}
  play={async ({ canvasElement, args }) => {
    const banner = within(canvasElement).getByRole("alert");
    await expect(banner).toHaveTextContent(
      "The backend answered with an error (500)",
    );
    await userEvent.click(
      within(banner).getByRole("button", { name: "Retry" }),
    );
    await expect(args.error?.onretry).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Failed write, nothing to retry"
  args={{ error: { message: "Could not refresh: the forge said no" } }}
  play={async ({ canvasElement }) => {
    const banner = within(canvasElement).getByRole("alert");
    await expect(banner).toHaveTextContent(
      "Could not refresh: the forge said no",
    );
    await expect(within(banner).queryByRole("button")).toBeNull();
  }}
/>

<Story
  name="No error"
  args={{ error: null }}
  play={async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("alert")).toBeNull();
  }}
/>
