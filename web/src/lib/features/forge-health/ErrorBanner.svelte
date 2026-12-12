<script lang="ts">
  // Said above the list when a read or a write failed (#3211): the words, and a
  // Retry for someone who doesn't want to wait for the next poll, which recovers
  // a failed read by itself. The page hands over a new object each time it has
  // something to say, so the banner is drawn anew even for the same words and a
  // screen reader hears it again. role="alert" carries an implicit
  // aria-live="assertive", which is how a failed write to a forge surfaces. A
  // calm message is a status instead, said politely.
  import type { Snippet } from "svelte";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";
  import type { BannerError } from "./error-banner.js";

  let {
    error,
    id = "error-banner",
    extra,
  }: {
    // What to say; none draws nothing.
    error: BannerError | null;
    // Another banner on the same page needs an id of its own.
    id?: string;
    // A second control, before the action.
    extra?: Snippet;
  } = $props();
</script>

{#if error}
  {#key error}
    <div
      {id}
      class="error-banner"
      class:calm={error.calm}
      role={error.calm ? "status" : "alert"}
    >
      <span class="error-banner-text">{error.message}</span>
      {@render extra?.()}
      {#if error.onretry}
        {#snippet retryButton()}
          <button
            type="button"
            class="error-banner-retry"
            onclick={error.onretry}
          >
            {error.actionLabel ?? "Retry"}
          </button>
        {/snippet}
        {#if error.calm}
          {@render retryButton()}
        {:else}
          <LoadFailureActions
            failure={{ error: error.message }}
            retry={retryButton}
            copyClass="error-banner-retry"
          />
        {/if}
      {/if}
    </div>
  {/key}
{/if}
