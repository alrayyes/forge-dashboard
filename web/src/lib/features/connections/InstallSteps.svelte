<script lang="ts">
  import PrimaryLink from "./PrimaryLink.svelte";
  import WarningNote from "./WarningNote.svelte";
  // What comes next on the GitHub card until the App is installed (#7358).
  let {
    stage = "install",
    waiting = false,
    url = "",
    onfollow,
  }: {
    // Which step is next: signing in, or installing the app.
    stage?: "sign-in" | "install";
    // An organization owner still has to approve the install.
    waiting?: boolean;
    // The App's page on GitHub, "" when the server has none to give.
    url?: string;
    onfollow?: (e: MouseEvent) => void;
  } = $props();

  const ORG_GUIDE = "/help/install-the-github-app#install-on-an-organization";
  const signIn = $derived(stage === "sign-in");
  const steps = $derived([
    { name: "Set up the app", state: "done" },
    { name: "Sign in with GitHub", state: signIn ? "current" : "done" },
    { name: "Install the app", state: signIn ? "todo" : "current" },
  ]);
</script>

<!-- The role stays: Safari drops list semantics with list-style: none. -->
<ol
  class="install-steps"
  role="list"
  aria-label={`Setup, step ${signIn ? 2 : 3} of 3`}
>
  {#each steps as { name, state }, i (name)}
    <li class={state} aria-current={state === "current" ? "step" : undefined}>
      <span class="marker" aria-hidden="true">
        {#if state === "done"}
          <svg viewBox="0 0 16 16" width="12" height="12">
            <path
              d="M3 8.5l3 3 7-7"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            />
          </svg>
        {:else}
          {i + 1}
        {/if}
      </span>
      <span>{name}</span>
      {#if state === "done"}
        <span class="sr-only">(done)</span>
      {:else if state === "todo"}
        <span class="sr-only">(not done yet)</span>
      {:else}
        <span class="tag">{waiting ? "Waiting for an owner" : "Next"}</span>
      {/if}
    </li>
  {/each}
</ol>

{#if signIn}
  <p>
    Sign in with GitHub, then install the app on your account or organisation so
    the board can read your repositories.
  </p>
{:else if !waiting}
  <WarningNote>
    <strong>The app is not installed yet.</strong>
    Until it is, the board reads with your account. For an organization, the app must
    be public.
    <a class="org-link" href={ORG_GUIDE} target="_blank" rel="noopener">
      Install on an organization (opens in a new tab)
    </a>
  </WarningNote>
  {#if url && onfollow}
    <PrimaryLink href={url} {onfollow}>Install the app on GitHub</PrimaryLink>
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
  /* A tint: the step you are on is state, not something to press (#6851). */
  .current .marker {
    border-color: var(--accent);
    background: var(--accent-tint);
    color: var(--accent-text);
  }
  @media (forced-colors: active) {
    .current .marker {
      outline: 2px solid Highlight;
    }
  }
  .todo {
    color: var(--ink-2);
  }
  .todo .marker {
    border-color: var(--control-border);
    color: var(--ink-2);
  }
  .org-link {
    color: var(--accent-text);
  }
  .tag {
    padding: 0 8px;
    border: 1px solid var(--accent);
    border-radius: 999px;
    color: var(--ink);
    font-size: 0.6875rem;
  }
</style>
