<script lang="ts">
  import { startSignIn } from "./start.js";

  // The one GitHub sign-in button, on the setup page and in Settings.
  let {
    label,
    busyLabel,
    returnTo,
    onstart,
    onfail,
  }: {
    label: string;
    busyLabel: string;
    // Omitted means the setup page, as the API reads it.
    returnTo?: "settings";
    onstart: () => void;
    onfail: (message: string) => void;
  } = $props();

  let starting = $state(false);

  async function authorize() {
    starting = true;
    onstart();
    const failed = await startSignIn("github", returnTo ? { returnTo } : {});
    if (!failed) return;
    starting = false;
    onfail(
      "GitHub could not be reached from here. Nothing was saved. Try again.",
    );
  }
</script>

<!-- Back from GitHub may restore this page as it was left, still busy. -->
<svelte:window
  onpageshow={(e) => {
    if (e.persisted) starting = false;
  }}
/>

<button
  type="button"
  class="btn btn-primary"
  aria-busy={starting}
  disabled={starting}
  onclick={authorize}
>
  {starting ? busyLabel : label}
</button>
