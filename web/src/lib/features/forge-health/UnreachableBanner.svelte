<script lang="ts">
  // The one banner for every forge that can't be reached (#1199, #3719): which
  // forge, how old the rows on screen are, that the page retries on its own, and
  // one Retry. The page hands over a new list every second, which is what keeps
  // the relative age counting (#3745). The time follows the saved zone by
  // itself.
  import {
    EARLIER_DATA_BANNER_LINE,
    EARLIER_DATA_REFUSED_BANNER_LINE,
  } from "#lib/earlier-data.js";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import { formatTime } from "#lib/time.svelte.js";
  import {
    bannerCopy,
    bannerFactLines,
    type DownForge,
    type SharedFailure,
  } from "./unreachable-banner.js";

  let {
    down,
    shared,
    earlier,
    refused = false,
    ago,
    onretry,
    onsignin = goToSignIn,
  }: {
    // The forges that are down; none draws nothing.
    down: DownForge[];
    // What every forge failing together says about where the fault is (#5641);
    // absent says nothing.
    shared?: SharedFailure;
    // Whether rows of a forge named here are marked as earlier data (#5127).
    earlier: boolean;
    // Their rate limit refused the read, so those rows' actions are open.
    refused?: boolean;
    // The age of the rows, as the page words it ("5m ago").
    ago: (iso: string) => string;
    // Asks the forges again now.
    onretry: () => void;
    // Opens the sign-in page, for a forge whose sign-in has expired (#6954).
    // The page that asked a forge needs no wiring: it is the shared route.
    onsignin?: () => void;
  } = $props();

  const copy = $derived(
    down.length > 0
      ? bannerCopy(down, { time: (iso) => formatTime(iso), ago }, shared)
      : null,
  );
</script>

<!-- What the last refresh did, for telling a false alarm from a real outage
     (#4977), is a native disclosure under the sentence: the keyboard works and
     the open state survives the page's redraw each second.

     The age sits in its own live=off span, so a screen reader doesn't hear the
     banner again each time it counts. -->
{#if copy}
  <div id="unreachable-banner" class="unreachable-banner" role="status">
    <div class="unreachable-banner-row">
      <p class="unreachable-banner-text">
        <strong>{copy.headline}</strong>
        {#if copy.age}
          {copy.age.before}<span class="unreachable-banner-age" aria-live="off">
            {copy.age.text}
          </span>{copy.age.after}
        {:else}
          {copy.detail}
        {/if}
        <!-- The forge's own report, a second line of the same banner (#3633). -->
        {#if copy.incident}
          <span class="unreachable-banner-incident">{copy.incident}</span>
        {/if}
        <!-- Facts the server sent about the data on show (#5644). -->
        {#each copy.older ?? [] as line, i (`${i}:${line}`)}
          <span class="unreachable-banner-incident">{line}</span>
        {/each}
        {#if copy.local}
          <span class="unreachable-banner-incident">{copy.local}</span>
        {/if}
        {#if earlier}
          <span class="unreachable-banner-earlier">
            {refused
              ? EARLIER_DATA_REFUSED_BANNER_LINE
              : EARLIER_DATA_BANNER_LINE}
          </span>
        {/if}
      </p>
      <!-- A forge's own status page says whether the fault is theirs. A
           self-hosted instance has none to link (#1301). -->
      {#if copy.statusLink}
        <a
          class="unreachable-banner-retry unreachable-banner-link"
          href={copy.statusLink.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="{copy.statusLink.label} (opens in a new tab)"
        >
          {copy.statusLink.label}
        </a>
      {/if}
      {#if copy.signIn}
        <button
          type="button"
          class="unreachable-banner-retry unreachable-banner-signin"
          onclick={onsignin}
        >
          Sign in
        </button>
      {/if}
      {#snippet retryButton()}
        <button
          type="button"
          class="unreachable-banner-retry"
          onclick={onretry}
        >
          Retry
        </button>
      {/snippet}
      <LoadFailureActions
        failure={{
          error: `${copy.headline} ${copy.detail}`,
          forge: down.map((d) => d.label).join(", "),
          facts: bannerFactLines(copy, down),
        }}
        retry={copy.retry ? retryButton : undefined}
        copyClass="unreachable-banner-retry"
      />
    </div>
    {#if copy.details || copy.shared}
      <details class="unreachable-banner-details">
        <summary class="unreachable-banner-summary">Details</summary>
        {#if copy.shared}
          <section class="unreachable-banner-forge">
            <p class="unreachable-banner-what">
              <strong>Shared by every forge.</strong>
              {copy.shared.length > 0
                ? "What was seen:"
                : "No single sign was recorded."}
            </p>
            {#if copy.shared.length > 0}
              <ul class="unreachable-banner-facts">
                {#each copy.shared as signal (signal)}
                  <li>{signal}</li>
                {/each}
              </ul>
            {/if}
          </section>
        {/if}
        {#each copy.details ?? [] as d, i (`${d.forge}#${i}`)}
          <section class="unreachable-banner-forge">
            <p class="unreachable-banner-what">
              <strong>{d.label}.</strong>
              {d.what}
            </p>
            <dl class="unreachable-banner-facts">
              {#each d.facts as fact (fact.term)}
                <div>
                  <dt>{fact.term}:</dt>
                  {" "}
                  <dd>{fact.value}</dd>
                </div>
              {/each}
            </dl>
          </section>
        {/each}
      </details>
    {/if}
  </div>
{/if}

<style>
  /* :global(...):where(*), as in features/rows/AuthorAndTimes.svelte. */

  /* An unreachable forge (#1199): the same weight as the rate-limit banner,
     in the warning colour since nothing is wrong with the account. */
  :global(.unreachable-banner):where(*) {
    position: sticky;
    top: env(safe-area-inset-top, 0px);
    z-index: 5;
    background: var(--warning-bg);
    border: 1px solid var(--warning);
    border-radius: var(--radius);
    padding: 12px 16px;
    margin-bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  :global(.unreachable-banner-row):where(*) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  :global(.unreachable-banner-text):where(*) {
    margin: 0;
    flex: 1 1 260px;
    font-size: 0.875rem;
    color: var(--ink);
    /* At 400% text one word is wider than a phone; break it rather than let
       the banner push the page sideways (#4644). */
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* GitHub's own report sits under the sentence, on its own line (#3633). */
  :global(.unreachable-banner-incident):where(*) {
    display: block;
    margin-top: 4px;
  }

  /* No :where(*) on the button: it would scope the rule to this component,
     and Copy error details is drawn by a child (#7183). */
  :global(.unreachable-banner-retry) {
    min-height: 44px;
    padding: 0 16px;
    font-family: inherit;
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    cursor: pointer;
    /* The label wraps inside the 44px-minimum control at any text size
       (#4644). */
    max-width: 100%;
    overflow-wrap: anywhere;
  }

  :global(.unreachable-banner-link):where(*) {
    display: inline-flex;
    align-items: center;
    text-decoration: none;
  }

  /* The disclosure under the sentence (#4977): a 44px target for the summary
     and the facts as small two-column rows that wrap at any text size. */
  :global(.unreachable-banner-summary):where(*) {
    display: flex;
    align-items: center;
    min-height: 44px;
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--ink);
    cursor: pointer;
  }

  :global(.unreachable-banner-what):where(*) {
    margin: 4px 0;
    font-size: 0.875rem;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  :global(.unreachable-banner-facts):where(*) {
    margin: 0 0 8px;
    font-size: 0.875rem;
    color: var(--ink);
  }

  :global(.unreachable-banner-facts div):where(*) {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
  }

  :global(.unreachable-banner-facts dt):where(*) {
    font-weight: 500;
  }

  :global(.unreachable-banner-facts dd):where(*) {
    margin: 0;
    overflow-wrap: anywhere;
  }

  /* On a phone the one sentence takes the width and the two controls sit under
     it, each a full-width 44px target (#3719). */
  @media (max-width: 480px) {
    :global(.unreachable-banner-row):where(*) {
      flex-direction: column;
      align-items: stretch;
    }
    /* In a column the 260px flex-basis is a height, so the sentence would
       keep 260px of empty space under it (#3802). */
    :global(.unreachable-banner-text):where(*) {
      flex: 0 0 auto;
    }
    :global(.unreachable-banner-row .unreachable-banner-retry) {
      justify-content: center;
      text-align: center;
    }
  }
</style>
