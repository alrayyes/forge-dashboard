<script lang="ts">
  import type { Schema } from "#lib/data/api.js";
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
    onretry?: () => void;
    installRequested?: boolean;
    // Why the sign-in this page came back from failed.
    error?: string;
  } = $props();

  let retried = $state(false);
  let failure = $state("");
  const problem = $derived(failure || (retried ? "" : error));

  const status = $derived(githubStatus(settings, facts?.github.account ?? ""));
  const install = $derived(
    status.connected && facts
      ? githubInstall(facts.github, installRequested)
      : null,
  );
</script>

{#if problem}
  <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
    {problem}
  </p>
{/if}

<p class="connection-status">{status.text}</p>

{#if factsFailed}
  <SetupDetailsFailed {onretry} />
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
  {#if install.url}
    <p>
      <a
        class="install-link"
        href={install.url}
        target="_blank"
        rel="external noopener noreferrer"
      >
        Add or change repositories on GitHub (opens in a new tab)
      </a>
    </p>
  {/if}
{:else if install?.state === "unavailable"}
  <p>Your installations could not be read from GitHub just now.</p>
{:else if install}
  <p>
    {install.state === "waiting"
      ? "Waiting for an organization owner to approve the install."
      : "The app is not installed yet."}
  </p>
  {#if install.url}
    <!-- Same tab: the note that brings the person back lives in this one. -->
    <a
      class="btn btn-secondary"
      href={install.url}
      rel="external"
      onclick={() => rememberInstall()}
    >
      Install the app
    </a>
  {/if}
{/if}

<style>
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
