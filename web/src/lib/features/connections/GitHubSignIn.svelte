<script lang="ts">
  import ConnectionButton from "./ConnectionButton.svelte";
  import { startSignIn } from "./start.js";

  // The one GitHub sign-in button, on the setup page and in Settings.
  let {
    label,
    busyLabel,
    variant = "primary",
    name,
    returnTo,
    blocked = false,
    confirm,
    onstart,
    onfail,
  }: {
    label: string;
    busyLabel: string;
    variant?: "primary" | "secondary";
    // The accessible name, where it differs from the label.
    name?: string;
    // Omitted means the setup page, as the API reads it.
    returnTo?: "settings" | "account";
    // Nothing may start now: leaving the page would lose what it has to say.
    blocked?: boolean;
    // Asked first; false starts nothing.
    confirm?: () => Promise<boolean>;
    onstart: () => void;
    onfail: (message: string) => void;
  } = $props();

  let starting = $state(false);

  async function authorize() {
    if (confirm && !(await confirm())) return;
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

<ConnectionButton
  {variant}
  {label}
  {busyLabel}
  {name}
  busy={starting}
  disabled={blocked}
  onclick={authorize}
/>
