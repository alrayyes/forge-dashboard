<script lang="ts">
  // The thumbs reactions on a description, release notes or a comment (#5182).
  // Display only. `shown` is the one list on show in the whole dialog, as
  // "<scope>:<label>": the dialog owns it so Escape can dismiss the list first.
  import type { Schema } from "#lib/data/api.js";
  import { pillName, who } from "./reactions.js";

  let {
    reactions,
    scope,
    shown = $bindable(),
  }: {
    reactions: Schema<"Reactions">;
    scope: string;
    shown: string | null;
  } = $props();
</script>

{#if reactions.thumbsUp.count > 0 || reactions.thumbsDown.count > 0}
  <div class="reactions">
    {#each [{ r: reactions.thumbsUp, label: "thumbs up", icon: "👍" }, { r: reactions.thumbsDown, label: "thumbs down", icon: "👎" }] as pill (pill.label)}
      {#if pill.r.count > 0}
        {const key = $derived(`${scope}:${pill.label}`)}
        <!-- Display only, so not a button: a focusable group whose name
             carries the count and the people, with a list that shows on
             hover or focus. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <span
          class="reaction"
          role="group"
          tabindex="0"
          aria-label={pillName(pill.r, pill.label)}
          onmouseenter={() => (shown = key)}
          onmouseleave={() => {
            if (shown === key) shown = null;
          }}
          onfocusin={() => (shown = key)}
          onfocusout={() => {
            if (shown === key) shown = null;
          }}
        >
          <span class="reaction-pill" aria-hidden="true">
            <span>{pill.icon}</span>
            <span>{pill.r.count}</span>
          </span>
          {#if shown === key}
            <span class="reaction-people" aria-hidden="true">
              {who(pill.r)
                ? `${pill.label}: ${who(pill.r).replace(/^from /, "")}`
                : pill.label}
            </span>
          {/if}
        </span>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .reactions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }
  .reaction {
    position: relative;
    border-radius: 999px;
  }
  .reaction:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .reaction-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--surface-sunken);
    color: var(--ink);
    font: inherit;
    font-size: 0.78125rem;
    cursor: default;
  }
  .reaction-people {
    display: block;
    position: absolute;
    top: 100%;
    margin-top: 2px;
    left: 0;
    z-index: 2;
    width: max-content;
    max-width: min(260px, 70vw);
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    box-shadow: var(--shadow);
    font-size: 0.75rem;
    color: var(--ink);
  }
  .reaction-pill:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  /* The 44px target applies under 761px, the same cut as style.css. */
  @media (width <= 760px) {
    .reaction {
      display: inline-flex;
    }
    .reaction-pill {
      min-height: 44px;
      min-width: 44px;
      justify-content: center;
    }
  }
</style>
