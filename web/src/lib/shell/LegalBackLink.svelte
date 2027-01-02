<script lang="ts">
  import { afterNavigate } from "$app/navigation";
  import {
    backTarget,
    rememberedOrigin,
    stepsBack,
  } from "#lib/shell/legal-back.js";
  import { session } from "#lib/session-state.svelte.js";
  import { tabStorage } from "#lib/data/tab-storage.js";

  // The way out of Disclaimer and Privacy, for someone who opened one from a
  // footer and has no menu to leave by. It is a real link, so it works in a
  // new tab (middle-click, or a page opened there) and without scripts. Where it goes is the page the visitor was on
  // before the first legal page, kept for the tab so a hop between the two
  // legal pages does not lose it.
  const KEY = "legal-back-origin";

  let origin = $state<string | null>(null);
  // Whether this tab moved here from that page, so an entry before this one
  // exists and Back lands on it as it was left (scroll position, filters). A
  // page loaded fresh, such as one opened in a new tab, never claims it.
  let previousIsOrigin = $state(false);

  afterNavigate(({ from }) => {
    const storage = tabStorage();
    const previous = from ? from.url.href : document.referrer;
    const next = rememberedOrigin({
      previous,
      stored: storage?.getItem(KEY) ?? null,
      origin: location.origin,
    });
    try {
      if (next) storage?.setItem(KEY, next);
      else storage?.removeItem(KEY);
    } catch {
      /* storage refused: the link still works for this page */
    }
    origin = next;
    previousIsOrigin = stepsBack({
      movedHere: from !== null,
      previous,
      origin: next,
      site: location.origin,
    });
  });

  const target = $derived(backTarget({ signedIn: session.signedIn, origin }));

  function onclick(event: MouseEvent) {
    const plain =
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey;
    if (!plain || event.defaultPrevented) return;
    if (!previousIsOrigin || session.signedIn !== true) return;
    event.preventDefault();
    history.back();
  }
</script>

<div class="legal-back">
  {#if session.signedIn !== null}
    <a href={target.href} {onclick}>
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M10 3 5 8l5 5" />
      </svg>
      {target.label}
    </a>
  {/if}
</div>

<style>
  /* Holds the height before the session answers, so the heading below stays
     put when the link appears. */
  .legal-back {
    min-height: 44px;
    margin-bottom: 4px;
  }
  a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    /* The page colour under it is too light for the accent at this size. */
    color: var(--ink);
    text-decoration: underline;
  }
</style>
