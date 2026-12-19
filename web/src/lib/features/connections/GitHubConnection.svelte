<script lang="ts">
  import { allowLeaving } from "#lib/settings-leave.js";
  import { tick } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { suspendedLabel } from "#lib/setup.js";
  import ConnectionButton from "./ConnectionButton.svelte";
  import ConnectionDisconnect from "./ConnectionDisconnect.svelte";
  import ConnectionSignInToggle from "./ConnectionSignInToggle.svelte";
  import GitHubAppCard from "./GitHubAppCard.svelte";
  import type { Disconnected } from "./disconnect.js";
  import type { CardView } from "./github-app.js";
  import GitHubSignIn from "./GitHubSignIn.svelte";
  import InstallSteps from "./InstallSteps.svelte";
  import PrimaryLink from "./PrimaryLink.svelte";
  import { rememberInstall } from "./return.js";
  import RevokeWarning from "./RevokeWarning.svelte";
  import SetupDetailsFailed from "./SetupDetailsFailed.svelte";
  import SignInCheck from "./SignInCheck.svelte";
  import WarningNote from "./WarningNote.svelte";
  import {
    githubInstall,
    githubStatus,
    hasSaved,
    type SavedConnection,
    signInWarnings,
  } from "./state.js";

  // The sign-in part of Settings → Connections → GitHub.
  let {
    settings,
    facts,
    factsFailed = false,
    onretry,
    installRequested = false,
    installationsUnreadable = false,
    error = "",
    blocked = false,
    unconfirmed = false,
    unsaved = [],
    typedForgejo = false,
    onbusy,
    onapp,
    onsteps,
    ondisconnected,
  }: {
    settings: SavedConnection &
      Pick<
        Schema<"SettingsResponse">,
        "githubOAuthConfigured" | "githubLogin" | "githubSignInEnabled"
      >;
    // GET /api/v1/setup, null until it is read.
    facts: Schema<"SetupResponse"> | null;
    factsFailed?: boolean;
    // Reads the setup details again.
    onretry?: () => void | Promise<void>;
    // An install is still waiting on an organization owner.
    installRequested?: boolean;
    // The sign-in or install came back unable to read the installations.
    installationsUnreadable?: boolean;
    // Why the sign-in this page came back from failed.
    error?: string;
    // The page is writing, so no disconnect or sign-in may start.
    blocked?: boolean;
    // The page learned of a revocation nobody confirmed.
    unconfirmed?: boolean;
    // The Settings groups holding changes that are not saved.
    unsaved?: string[];
    // Something is typed in the Forgejo sign-in fields, which leaving loses.
    typedForgejo?: boolean;
    // A disconnect is under way, and then what came of it.
    onbusy?: (busy: boolean) => void;
    // Passed to the app card: the app in effect, as it changes.
    onapp?: (view: CardView) => void;
    // Whether the install step list is showing, as it changes.
    onsteps?: (showing: boolean) => void;
    ondisconnected?: (result: Disconnected) => void | Promise<void>;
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

  let check = $state<SignInCheck>();
  const warnings = $derived(
    signInWarnings("GitHub", unsaved, undefined, typedForgejo),
  );
  const mayLeave = async () => (await check?.ask()) ?? true;

  async function followInstall(e: MouseEvent) {
    // With a modifier the link opens elsewhere, and this page stays.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
      rememberInstall();
      return;
    }
    if (!blocked && warnings.length === 0) {
      rememberInstall();
      return;
    }
    e.preventDefault();
    if (blocked) return;
    const link = e.currentTarget as HTMLAnchorElement;
    if (!(await check?.ask(link))) return;
    rememberInstall();
    allowLeaving();
    window.location.href = link.href;
  }

  let disconnecting = $state(false);
  function busyDisconnecting(busy: boolean) {
    disconnecting = busy;
    onbusy?.(busy);
  }

  let disconnectError = $state("");
  let revokeUnconfirmed = $state(false);

  function startingSignIn() {
    retried = true;
    failure = "";
    disconnectError = "";
    revokeUnconfirmed = false;
  }

  // The button that disconnected is gone with the connection.
  async function disconnected(result: Disconnected) {
    if (result.kind === "removed") {
      retried = true;
      failure = "";
      revokeUnconfirmed = result.revokeUnconfirmed;
    }
    await ondisconnected?.(result);
    if (result.kind !== "removed") return;
    await tick();
    statusLine?.focus();
  }

  const status = $derived(githubStatus(settings, facts?.github.account ?? ""));
  const install = $derived(
    status.connected && facts
      ? githubInstall(facts.github, installRequested)
      : null,
  );
  // Waits for the setup details: a listing that has a saved installation by
  // now leaves nothing to say.
  const returnedUnreadable = $derived(
    installationsUnreadable &&
      !checked &&
      facts !== null &&
      (facts.github.installationsUnavailable ||
        !facts.github.installations.some((i) => i.saved)),
  );
  const unreadable = $derived(
    !factsFailed && (returnedUnreadable || install?.state === "unavailable"),
  );
  // A saved installation ID is used when sign-in finds none, so no step is
  // missing then. A token isn't used while signed in.
  const showSteps = $derived(
    (install?.state === "not-installed" || install?.state === "waiting") &&
      !factsFailed &&
      !unreadable &&
      settings.githubOAuthConfigured &&
      settings.githubAppInstallationId === 0,
  );
  $effect(() => onsteps?.(showSteps));

  // Not signed in yet: sign-in is the next step, unless a token or an
  // installation ID already stands in for it.
  const showSignInSteps = $derived(
    !status.connected &&
      settings.githubOAuthConfigured &&
      !settings.githubTokenSet &&
      settings.githubAppInstallationId === 0,
  );
</script>

<!-- The app the board signs in through, above the person's own sign-in. -->
<GitHubAppCard
  blocked={blocked || disconnecting}
  onbusy={busyDisconnecting}
  {onapp}
/>

<!-- There while there is something to disconnect, so it is listening. -->
{#if unconfirmed || revokeUnconfirmed || hasSaved("github", settings)}
  <RevokeWarning show={unconfirmed || revokeUnconfirmed} />
{/if}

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

{#if status.connected}
  <ConnectionSignInToggle
    forge="github"
    enabled={settings.githubSignInEnabled}
    blocked={blocked || disconnecting}
  />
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

<!-- Same tab, for every link to GitHub: the note that brings the person
     back lives in this one. -->
{#snippet githubAnchor(url: string, label: string)}
  <a class="install-link" href={url} rel="external" onclick={followInstall}>
    {label}
  </a>
{/snippet}
{#snippet githubLink(url: string, label: string)}
  {#if url}
    <p>{@render githubAnchor(url, label)}</p>
  {/if}
{/snippet}

{#if !status.connected}
  {#if showSignInSteps}
    <InstallSteps stage="sign-in" />
  {/if}
  {#if !settings.githubOAuthConfigured}
    <p>
      Sign-in with GitHub is not set up on this server. It needs
      <code>GITHUB_APP_CLIENT_ID</code> and
      <code>GITHUB_APP_CLIENT_SECRET</code>.
    </p>
  {/if}
{:else if install}
  {@const unavailable = install.state === "unavailable"}
  {#if showSteps}
    <InstallSteps
      waiting={install.state === "waiting"}
      url={install.url}
      onfollow={followInstall}
    />
  {/if}
  {#if installRequested}
    <p>
      Waiting for an organization owner to approve the install. After they
      approve it, press Check again.
    </p>
    <!-- When GitHub can't be asked, the button for that is already here. -->
    {#if !unreadable}
      <p>
        <ConnectionButton
          label="Check again"
          busyLabel="Checking…"
          busy={checking}
          keepFocus
          onclick={retry}
        />
      </p>
      <p class="checked" role="status">
        {checked && !checking && !factsFailed
          ? "Checked again. Still waiting for approval."
          : ""}
      </p>
    {/if}
  {/if}
  {#snippet suspendedRows()}
    {#each install.suspended as { id, account } (id)}
      <li>
        <strong>{account}</strong>
        <span class="badge suspended">{suspendedLabel(unavailable)}</span>
      </li>
    {/each}
  {/snippet}
  {#snippet suspendedNote(names: boolean)}
    <WarningNote>
      {#if names}
        <strong>
          Suspended on {install.suspended.map((s) => s.account).join(", ")}.
        </strong>
      {/if}
      The board does not read a suspended installation. Unsuspend it on GitHub, then
      reload this page.
    </WarningNote>
  {/snippet}
  <!-- One suspended beside working ones joins their list, as in the ticket. -->
  {#if install.suspended.length > 0 && install.state !== "installed"}
    {#if !unavailable}
      <p>App suspended on</p>
    {/if}
    <ul class="installs">
      {@render suspendedRows()}
    </ul>
    {@render suspendedNote(false)}
  {/if}
  {#if install.state === "installed"}
    <p>App installed on</p>
    <ul class="installs">
      {#each install.accounts as { id, account } (id)}
        <li>
          <strong>{account}</strong>
          <!-- With no login known the line above already says just that. -->
          {#if status.text !== "Connected"}
            <span class="badge">Connected</span>
          {/if}
        </li>
      {/each}
      {@render suspendedRows()}
    </ul>
    {#if install.suspended.length > 0}
      {@render suspendedNote(true)}
    {/if}
    {#if install.url && install.suspended.length > 0}
      <p>
        {@render githubAnchor(
          install.url,
          "Add or change repositories on GitHub",
        )}
        <span aria-hidden="true">·</span>
        {@render githubAnchor(install.url, "Manage the app on GitHub")}
      </p>
    {:else}
      {@render githubLink(install.url, "Add or change repositories on GitHub")}
    {/if}
  {:else if install.state === "suspended"}
    {#if install.url}
      <PrimaryLink href={install.url} onfollow={followInstall}>
        Manage the app on GitHub
      </PrimaryLink>
    {/if}
  {:else if !unavailable && !showSteps}
    {#if install.state === "not-installed"}
      <p>The app is not installed yet.</p>
    {/if}
    {@render githubLink(install.url, "Install the app")}
  {/if}
{/if}

<ConnectionDisconnect
  forge="github"
  {settings}
  connected={status.connected}
  bind:error={disconnectError}
  {blocked}
  onbusy={busyDisconnecting}
  ondisconnected={disconnected}
>
  {#if settings.githubOAuthConfigured}
    <GitHubSignIn
      variant={status.connected ? "secondary" : "primary"}
      label={status.connected ? "Sign in again" : "Connect GitHub"}
      busyLabel={status.connected ? "Signing in…" : "Connecting…"}
      name={status.connected ? "Sign in again to GitHub" : undefined}
      returnTo="settings"
      blocked={blocked || disconnecting}
      confirm={mayLeave}
      onstart={startingSignIn}
      onfail={(message) => (failure = message)}
    />
  {/if}
</ConnectionDisconnect>

<SignInCheck
  bind:this={check}
  forge="github"
  {warnings}
  blocked={blocked || disconnecting}
/>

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
  .badge.suspended {
    border-color: var(--critical);
    color: var(--critical);
  }
  @media (width <= 760px) {
    .install-link {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
