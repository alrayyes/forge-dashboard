<script lang="ts">
  import { onMount } from "svelte";
  import { install, installPrompt } from "../../data/install-prompt.svelte.js";

  // The browser answers the first three; a test passes them in (#6846).
  // `ongone` is told when using the offer takes the whole card away.
  let {
    ios,
    android,
    installed,
    ongone,
  }: {
    ios?: boolean;
    android?: boolean;
    installed?: boolean;
    ongone?: () => void;
  } = $props();

  // Unknown until mounted: the page is prerendered, with no browser to ask.
  let found = $state<{
    ios: boolean;
    android: boolean;
    installed: boolean;
  } | null>(null);

  let heading = $state<HTMLHeadingElement>();

  // Only where it can help: an offer to use, or a way we can name (#8500).
  const shown = $derived(
    found !== null &&
      !found.installed &&
      (installPrompt.event !== null || found.ios || found.android),
  );

  // Using the offer takes the button away, with the focus on it.
  function useOffer() {
    if (found?.android) heading?.focus();
    else ongone?.();
    void install();
  }

  onMount(() => {
    const agent = navigator.userAgent;
    found = {
      // An iPad asks for the desktop site and calls itself a Mac.
      ios:
        ios ??
        (/iPhone|iPad|iPod/.test(agent) ||
          (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)),
      android: android ?? /Android/.test(agent),
      installed:
        installed ?? window.matchMedia("(display-mode: standalone)").matches,
    };
  });
</script>

{#if shown}
  <div class="card" id="install-help">
    <h2 tabindex="-1" bind:this={heading}>Install the app</h2>
    {#if found?.ios}
      <p>In Safari, choose Share, then Add to Home Screen.</p>
      <p>
        The installed app signs in separately from Safari, so you sign in there
        once.
      </p>
    {:else}
      <p>
        Put Forge Board on your home screen or in your app launcher, with its
        own icon and no browser bar.
      </p>
      {#if installPrompt.event}
        <button type="button" class="btn btn-primary" onclick={useOffer}>
          Install app
        </button>
      {:else}
        <p>
          In your browser's menu, choose Install app or Add to Home screen.
          Firefox calls it Add app to Home screen.
        </p>
      {/if}
    {/if}
  </div>
{/if}
