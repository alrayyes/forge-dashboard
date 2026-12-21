<!--
@component
One of the board's addresses, to paste into GitHub, with a button that copies
it. "Copied" is said, in a status region that exists before it is filled, only
once a copy worked. Where the clipboard refuses, the selection copy tries, and
if that fails too the address is still on screen to select (#5342).
-->
<script lang="ts">
  import { onDestroy } from "svelte";
  import { selectCopy } from "#lib/copy-flow.svelte.js";
  import ConnectionButton from "./ConnectionButton.svelte";
  import { copySaid, copyText } from "./copy-text.js";

  // `name` says which address, for the button: "homepage URL".
  let { url, name }: { url: string; name: string } = $props();

  // How long the outcome stays before the line empties.
  const SAID_MS = 4000;

  let said = $state("");
  let box = $state<HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let press = 0;

  async function copy() {
    const mine = ++press;
    // Emptied first, so a second press is announced again.
    clearTimeout(timer);
    said = "";
    const host = box ?? document.body;
    const outcome = await copyText(url, {
      clipboard: navigator.clipboard,
      select: (text) => selectCopy(text, host),
    });
    if (mine !== press) return;
    said = copySaid(outcome);
    timer = setTimeout(() => (said = ""), SAID_MS);
  }

  onDestroy(() => {
    press++;
    clearTimeout(timer);
  });
</script>

<div class="copy-url" bind:this={box}>
  <code>{url}</code>
  <ConnectionButton
    label={`Copy ${name}`}
    busyLabel={`Copy ${name}`}
    onclick={copy}
  />
  <span class="said" role="status">{said}</span>
</div>

<style>
  .copy-url {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    margin: 4px 0;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface-sunken);
  }
  code {
    flex: 1 1 14rem;
    min-width: 0;
    overflow-wrap: anywhere;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.8125rem;
    color: var(--ink);
  }
  .said:not(:empty) {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink);
  }
</style>
