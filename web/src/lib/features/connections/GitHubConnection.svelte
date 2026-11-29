<script lang="ts">
  import { tick } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import GitHubSignIn from "./GitHubSignIn.svelte";
  import { rememberInstall } from "./return.js";
  import SetupDetailsFailed from "./SetupDetailsFailed.svelte";
  import { githubInstall, githubStatus } from "./state.js";

  // The sign-in part of Settings → Connections → GitHub.
  let {
    settings,
    facts,
    factsFailed = false,
    onretry,
    installRequested = false,
    installationsUnreadable = false,
    error = "",
  }: {
    settings: Pick<
      Schema<"SettingsResponse">,
      | "githubOAuthConfigured"
      | "githubOAuthConnected"
      | "githubLogin"
      | "githubTokenSet"
      | "githubAppInstallationId"
    >;
    // GET /api/v1/setup, null until it is read.
    facts: Schema<"SetupResponse"> | null;
    factsFailed?: boolean;
    // Reads the setup details again.
    onretry?: () => void | Promise<void>;
    installRequested?: boolean;
    // The sign-in or install came back unable to read the installations.
    installationsUnreadable?: boolean;
    // Why the sign-in this page came back from failed.
    error?: string;
  } = $props();

  let retried = $state(false);
  let failure = $state("");
  let checked = $state(false);
  let checking = $state(false);
  let statusLine = $state<HTMLElement>();

  // The button that asked can be gone once the answer is in, which would
  // drop focus on the body.
  async function retry() {
    checking = true;
    await onretry?.();
    checking = false;
    checked = true;
    await tick();
    if (document.activeElement === document.body) statusLine?.focus();
  }
  const problem = $derived(failure || (retried ? "" : error));

  const status = $derived(githubStatus(settings, facts?.github.account ?? ""));
  const install = $derived(
    status.connected && facts
      ? githubInstall(facts.github, installRequested)
      : null,
  );
  // Waits for the setup details: a listing that has an installation by now
  // leaves nothing to say.
  const returnedUnreadable = $derived(
    installationsUnreadable &&
      !checked &&
      facts !== null &&
      install?.state !== "installed",
  );
  const unreadable = $derived(
    !factsFailed && (returnedUnreadable || install?.state === "unavailable"),
  );
</script>

{#if problem}
  <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
    {problem}
  </p>
{/if}

<p class="connection-status" tabindex="-1" bind:this={statusLine}>
  {status.text}
</p>

{#if factsFailed}
  <SetupDetailsFailed forge="GitHub" onretry={retry} />
{/if}

{#if unreadable}
  <!-- Coming back from GitHub with it, this is the failed sign-in's message. -->
  <p
    class={returnedUnreadable ? "problem" : undefined}
    role={returnedUnreadable ? "alert" : undefined}
    tabindex="-1"
    {@attach returnedUnreadable && ((el: HTMLElement) => el.focus())}
  >
    Your installations could not be read from GitHub just now.
  </p>
  <p>
    <ConnectionButton
      label="Check again"
      busyLabel="Checking…"
      busy={checking}
      keepFocus
      onclick={retry}
    />
  </p>
  <!-- Here before it has anything to say, so that what it says is announced. -->
  <p class="checked" role="status">
    {checked && !checking ? "Checked again. They still could not be read." : ""}
  </p>
{/if}

{#if !status.connected}
  {#if settings.githubOAuthConfigured}
    <GitHubSignIn
      label="Connect GitHub"
      busyLabel="Connecting…"
      returnTo="settings"
      onstart={() => {
        retried = true;
        failure = "";
      }}
      onfail={(message) => (failure = message)}
    />
  {:else}
    <p>This server has no GitHub App configured.</p>
  {/if}
{:else if install?.state === "installed"}
  <p>App installed on</p>
  <ul class="installs">
    {#each install.accounts as account (account)}
      <li>
        <strong>{account}</strong>
        <span class="badge">Connected</span>
      </li>
    {/each}
  </ul>
  <!-- Same tab, for both links to GitHub: the note that brings the person
       back lives in this one. -->
  {#if install.url}
    <p>
      <a
        class="install-link"
        href={install.url}
        rel="external"
        onclick={() => rememberInstall()}
      >
        Add or change repositories on GitHub
      </a>
    </p>
  {/if}
{:else if install && install.state !== "unavailable"}
  <p>
    {install.state === "waiting"
      ? "Waiting for an organization owner to approve the install."
      : "The app is not installed yet."}
  </p>
  {#if install.url}
    <p>
      <a
        class="install-link"
        href={install.url}
        rel="external"
        onclick={() => rememberInstall()}
      >
        Install the app
      </a>
    </p>
  {/if}
{/if}

{#if status.connected && settings.githubOAuthConfigured}
  <ConnectionActions>
    <GitHubSignIn
      variant="secondary"
      label="Sign in again"
      busyLabel="Signing in…"
      name="Sign in again to GitHub"
      returnTo="settings"
      onstart={() => {
        retried = true;
        failure = "";
      }}
      onfail={(message) => (failure = message)}
    />
  </ConnectionActions>
{/if}

<style>
  .checked:empty {
    margin: 0;
  }
  .installs {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
  }
  .installs li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
  }
  .badge {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--good);
    color: var(--good);
  }
  @media (width <= 760px) {
    .install-link {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
