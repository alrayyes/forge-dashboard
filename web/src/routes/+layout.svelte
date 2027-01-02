<script lang="ts">
  import "../fonts.css";

  import { onMount } from "svelte";
  import { listenTipFit } from "#lib/ui/tip-fit.js";

  // The root layout every route inherits, including the pre-auth login
  // page — deliberately just a passthrough. The shared header/nav chrome
  // (fetched data, the forge-status bar, the theme sync) belongs to
  // signed-in pages only, and lives in (app)/+layout.svelte instead so a
  // route outside that group — currently only /login — renders on its
  // own, with no nav a not-yet-authenticated visitor can't use anyway.
  let { children } = $props();

  // Explanations stay on screen wherever their control sits (#6402).
  onMount(listenTipFit);
</script>

{@render children()}
