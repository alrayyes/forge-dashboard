<script lang="ts">
  // The buttons beside a failed load's message: Retry, and a Copy that puts the
  // error and what was asked for on the clipboard as plain text. One piece for
  // every panel that offers a Retry, so each says and does the same. The
  // wording rule for Copy buttons holds: the visible word names what it copies.
  import type { Snippet } from "svelte";
  import { appVersion } from "#lib/app-version.js";
  import { type LoadFailure, loadFailureText } from "#lib/load-failure-text.js";

  let {
    failure,
    retry,
    copyClass = "row-action",
  }: {
    failure: Omit<LoadFailure, "version">;
    // The panel's own Retry button, so it keeps its look, its wording and its
    // behaviour; this piece only puts Copy beside it.
    retry: Snippet;
    copyClass?: string;
  } = $props();

  // How long the button says Copied before it says Copy again.
  const COPIED_MS = 2000;

  let copied = $state(false);
  let said = $state("");
  // The text, shown to select where the clipboard is refused.
  let fallback = $state<string | null>(null);
  let box = $state<HTMLTextAreaElement>();
  let timer: number | undefined;

  const done = () => {
    fallback = null;
    said = "Copied the error details to the clipboard.";
    copied = true;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => (copied = false), COPIED_MS);
  };

  const refused = async (text: string) => {
    said =
      "Couldn't use the clipboard. The details are shown to select and copy.";
    fallback = text;
    await Promise.resolve();
    box?.focus();
    box?.select();
  };

  function copy() {
    const text = loadFailureText({ ...failure, version: appVersion() });
    // Cleared first, so a second press is announced again.
    said = "";
    try {
      navigator.clipboard.writeText(text).then(done, () => refused(text));
    } catch {
      void refused(text);
    }
  }
</script>

<div class="load-failure-actions">
  {@render retry()}
  <button
    type="button"
    class="{copyClass} load-failure-copy"
    aria-label={copied ? "Copied error details" : "Copy error details"}
    onclick={copy}
  >
    {copied ? "Copied" : "Copy error details"}
  </button>
  <span class="sr-only" role="status">{said}</span>
  {#if fallback !== null}
    <textarea
      bind:this={box}
      class="feedback-details load-failure-details"
      readonly
      rows="6"
      aria-label="Error details"
      value={fallback}></textarea>
  {/if}
</div>

<style>
  .load-failure-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .load-failure-actions :global(.load-failure-copy) {
    min-height: 44px;
  }
  .load-failure-details {
    flex: 1 1 100%;
  }
</style>
