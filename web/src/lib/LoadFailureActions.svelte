<script module lang="ts">
  // When Retry was last pressed. A panel whose Retry unmounts the failure while
  // it reads again draws it anew if the read fails, and that Retry takes focus
  // back, so the key that pressed it is still on it. Older than this, the press
  // is forgotten and a panel shown for another reason takes no focus.
  const RESTORE_MS = 15_000;
  let retryPressedAt = Number.NEGATIVE_INFINITY;
</script>

<script lang="ts">
  // The buttons beside a failed load's message: Retry, and a Copy that puts the
  // error and what was asked for on the clipboard as plain text. One piece for
  // every panel that offers a Retry, so each says and does the same. The
  // wording rule for Copy buttons holds: the visible word names what it copies.
  import { onMount, type Snippet } from "svelte";
  import { appVersion } from "#lib/data/app-version.js";
  import {
    type LoadFailure,
    loadFailureText,
  } from "#lib/data/load-failure-text.js";

  let {
    failure,
    retry,
    copyClass = "row-action row-action-outlined",
  }: {
    failure: Omit<LoadFailure, "version">;
    // The panel's own Retry button, so it keeps its look, its wording and its
    // behaviour; this piece only puts Copy beside it. A failure with nothing
    // to retry, like the error page, passes none.
    retry?: Snippet;
    copyClass?: string;
  } = $props();

  // How long the button says Copied before it says Copy again.
  const COPIED_MS = 2000;

  // When the failure was shown: set as the panel appears and again whenever it
  // is handed a different failure, so a copy minutes later still points at the
  // right log entries (#7470).
  let shownAt = $state(new Date());
  $effect.pre(() => {
    void failure;
    shownAt = new Date();
  });

  let copied = $state(false);
  let said = $state("");
  // The text, shown to select where the clipboard is refused.
  let fallback = $state<string | null>(null);
  let box = $state<HTMLTextAreaElement>();
  let timer: number | undefined;
  let root = $state<HTMLElement>();

  onMount(() => {
    if (Date.now() - retryPressedAt > RESTORE_MS) return;
    retryPressedAt = Number.NEGATIVE_INFINITY;
    root?.querySelector<HTMLElement>(".load-failure-retry button")?.focus();
  });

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
    const text = loadFailureText({
      ...failure,
      version: appVersion(),
      at: shownAt,
    });
    // Cleared first, so a second press is announced again.
    said = "";
    try {
      navigator.clipboard.writeText(text).then(done, () => refused(text));
    } catch {
      void refused(text);
    }
  }
</script>

<div class="load-failure-actions" bind:this={root}>
  {#if retry}
    <span
      class="load-failure-retry"
      onclickcapture={() => (retryPressedAt = Date.now())}
    >
      {@render retry()}
    </span>
  {/if}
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
  .load-failure-retry {
    display: contents;
  }
  .load-failure-details {
    flex: 1 1 100%;
  }
</style>
