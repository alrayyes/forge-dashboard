<script lang="ts">
  import { onMount } from "svelte";
  import { install, installPrompt } from "./install-prompt.svelte.js";

  // The browser answers both; a test passes them in (#6846).
  let { ios, installed }: { ios?: boolean; installed?: boolean } = $props();

  // Unknown until mounted: the page is prerendered, with no browser to ask.
  let found = $state<{ ios: boolean; installed: boolean } | null>(null);

  let heading = $state<HTMLHeadingElement>();

  // Using the offer takes the button away, with the focus on it.
  function useOffer() {
    heading?.focus();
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
      installed:
        installed ?? window.matchMedia("(display-mode: standalone)").matches,
    };
  });
</script>

<div class="card" id="install-help">
  <h2 tabindex="-1" bind:this={heading}>Install the app</h2>
  {#if found?.installed}
    <p>You are using the installed app.</p>
  {:else if found?.ios}
    <p>In Safari, choose Share, then Add to Home Screen.</p>
    <p>
      The installed app signs in separately from Safari, so you sign in there
      once.
    </p>
  {:else}
    <p>
      Put Forge Board on your home screen or in your app launcher, with its own
      icon and no browser bar.
    </p>
    {#if installPrompt.event}
      <button type="button" class="btn btn-primary" onclick={useOffer}>
        Install app
      </button>
    {:else}
      <p>If your browser can install it, the option is in its menu.</p>
    {/if}
  {/if}
</div>
