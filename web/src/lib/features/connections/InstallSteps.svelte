<script lang="ts">
  // What comes next on the GitHub card until the App is installed (#7358).
  let {
    waiting,
    url,
    onfollow,
  }: {
    // An organization owner still has to approve the install.
    waiting: boolean;
    // The App's page on GitHub, "" when the server has none to give.
    url: string;
    onfollow: (e: MouseEvent) => void;
  } = $props();
</script>

<!-- The role stays: Safari drops list semantics with list-style: none. -->
<ol class="install-steps" role="list" aria-label="Setup, step 3 of 3">
  {#each ["Set up the app", "Sign in with GitHub"] as name (name)}
    <li class="done">
      <span class="marker" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="12" height="12">
          <path
            d="M3 8.5l3 3 7-7"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          />
        </svg>
      </span>
      <span>{name}</span>
      <span class="sr-only">(done)</span>
    </li>
  {/each}
  <li class="current" aria-current="step">
    <span class="marker" aria-hidden="true">3</span>
    <span>Install the app</span>
    <span class="tag">{waiting ? "Waiting for an owner" : "Next"}</span>
  </li>
</ol>

{#if !waiting}
  <div class="warning-note" role="note">
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        d="M8 2l6.5 11.5h-13zM8 6.5v3M8 11.2v1"
        fill="none"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linejoin="round"
      />
    </svg>
    <span>
      <strong>The app is not installed yet.</strong>
      Until it is, the board sees public repositories only.
    </span>
  </div>
  {#if url}
    <p>
      <a
        class="btn btn-primary install-button"
        href={url}
        rel="external"
        onclick={onfollow}
      >
        Install the app on GitHub <span aria-hidden="true">→</span>
      </a>
    </p>
  {/if}
{/if}

<style>
  .install-steps {
    list-style: none;
    margin: 0 0 12px;
    padding: 0;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 3px 0;
  }
  .marker {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 1px solid var(--good);
    color: var(--good);
    font-size: 0.6875rem;
    font-weight: 700;
  }
  .current {
    color: var(--ink);
    font-weight: 600;
  }
  .current .marker {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-ink);
  }
  .tag {
    padding: 0 8px;
    border: 1px solid var(--accent);
    border-radius: 999px;
    color: var(--ink);
    font-size: 0.6875rem;
  }
  .warning-note {
    display: flex;
    gap: 8px;
    margin: 0 0 12px;
    padding: 10px 12px;
    border: 1px solid var(--warning);
    border-radius: 8px;
    background: var(--warning-bg);
    color: var(--ink);
  }
  .warning-note svg {
    flex: none;
    margin-top: 2px;
    color: var(--warning);
  }
  /* Over the card's own link colour, which would hide the label. */
  p a.install-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 36px;
    padding: 8px 14px;
    border-radius: 8px;
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 600;
    text-decoration: none;
  }
  @media (width <= 760px) {
    p a.install-button {
      box-sizing: border-box;
      width: 100%;
      min-height: var(--tap);
    }
  }
</style>
