<!--
@component
A commit's short hash, linked to the commit on its forge, with a button that
copies the whole id. Success is said only once the clipboard write resolves.
-->
<script lang="ts">
  import { onDestroy } from "svelte";
  import { httpHref } from "#lib/main-branches.js";
  import type { Range } from "#lib/ui/search-marks.js";
  import Marked from "./Marked.svelte";

  let {
    short,
    full,
    url,
    marks = [],
  }: {
    short: string;
    full?: string;
    url?: string;
    // What a search matched in the short hash.
    marks?: Range[];
  } = $props();

  // How long the outcome stays before the line empties.
  const SAID_MS = 4000;

  const href = $derived(url ? httpHref(url) : null);
  // The outcome belongs to the hash that was copied, so a new commit on the
  // same row shows none, and the button stays where focus is.
  let outcome = $state({ of: "", text: "" });
  const said = $derived(outcome.of === full ? outcome.text : "");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let press = 0;

  function say(of: string, text: string) {
    outcome = { of, text };
    timer = setTimeout(() => (outcome = { of, text: "" }), SAID_MS);
  }

  async function copy(text: string) {
    const mine = ++press;
    // Emptied first, so a second press is announced again.
    clearTimeout(timer);
    outcome = { of: text, text: "" };
    let result = "Copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = "Couldn't copy";
    }
    if (mine === press) say(text, result);
  }

  onDestroy(() => {
    press++;
    clearTimeout(timer);
  });
</script>

{#snippet hash()}<span>
    <Marked text={short} ranges={marks} />
  </span>{/snippet}{#if href}<a
    class="commit-link"
    {href}
    target="_blank"
    rel="noopener noreferrer"
    aria-label="Commit {short} (opens in a new tab)"
  >
    {@render hash()}
  </a>{:else}{@render hash()}{/if}{#if full}<button
    type="button"
    class="commit-copy"
    aria-label="Copy full commit hash {short}"
    onclick={() => copy(full)}
  >
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path
        d="M10.5 3.5v-.5A1 1 0 0 0 9.5 2H3A1 1 0 0 0 2 3v6.5a1 1 0 0 0 1 1h.5"
      />
    </svg>
  </button><span class="commit-said" role="status">{said}</span>{/if}

<style>
  .commit-link,
  .commit-copy {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    vertical-align: middle;
    box-sizing: border-box;
    min-width: 24px;
    min-height: 24px;
  }
  .commit-link {
    color: var(--ink);
    text-decoration: underline;
  }
  .commit-copy {
    appearance: none;
    width: 24px;
    height: 24px;
    padding: 0;
    margin-left: 4px;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px solid var(--control-border);
    border-radius: 6px;
    cursor: pointer;
  }
  svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.5;
  }
  .commit-said {
    font-family: system-ui, sans-serif;
  }
  /* A tinted chip, so the outcome doesn't read as part of the commit's
     subject beside it. */
  .commit-said:not(:empty) {
    margin-left: 6px;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--neutral-bg);
    color: var(--ink);
    font-weight: 600;
    white-space: nowrap;
  }
  /* Drawn 32px on a phone, with an invisible reach to 44px. The gap between
     the two keeps one's reach off the other. */
  @media (width <= 760px) {
    .commit-link,
    .commit-copy {
      min-width: 32px;
      min-height: 32px;
    }
    .commit-copy {
      width: 32px;
      height: 32px;
      margin-left: 8px;
    }
    .commit-link::after,
    .commit-copy::after {
      content: "";
      position: absolute;
      inset: -6px 0;
    }
    /* The border is outside the box an absolute child is placed in. */
    .commit-copy::after {
      inset: -7px;
    }
  }
</style>
