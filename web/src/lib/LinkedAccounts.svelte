<script lang="ts">
  import { tick } from "svelte";
  import { avatarSrc, noteImageFailed } from "#lib/avatar.js";
  import type { Schema } from "#lib/data/api.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { setupErrorMessage } from "#lib/setup.js";
  import {
    ConnectionActions,
    ConnectionButton,
    ConnectionDisconnect,
    ConnectionSignInToggle,
    type Disconnected,
    FORGE_NAMES,
    type Forge,
    ForgejoNotifications,
    GitHubSignIn,
    onlyWayReason,
    RevokeWarning,
    type SignInReturn,
    startSignIn,
    WarningNote,
    type WayIn,
  } from "./features/connections/index.js";

  type Settings = Schema<"SettingsResponse">;

  // The linked accounts on the Account page: what each forge's link is for,
  // whether it may sign in, and Disconnect. Connecting an instance or the App
  // is Settings' job.
  let {
    settings,
    onlyWay = null,
    signInReturn = null,
    onsettings,
  }: {
    settings: Settings;
    // The one way back into the board, when there is only one.
    onlyWay?: WayIn | null;
    // What a sign-in or a link came back with.
    signInReturn?: SignInReturn | null;
    // What the server holds after a change.
    onsettings: (settings: Settings) => void;
  } = $props();

  const host = (url: string | undefined) => {
    try {
      return url ? new URL(url).host : "";
    } catch {
      return url ?? "";
    }
  };

  // What the settings say about one forge's link.
  function linkOf(forge: Forge) {
    if (forge === "github")
      return {
        linked: settings.githubOAuthConnected,
        needsSignIn: settings.githubOAuthNeedsSignIn,
        login: settings.githubLogin,
        on: "",
        avatarUrl: settings.githubAvatarUrl,
        signIn: settings.githubSignInEnabled,
      };
    return {
      linked: settings.forgejoOAuthConnected,
      needsSignIn: settings.forgejoOAuthNeedsSignIn,
      login: settings.forgejoLogin,
      on: host(settings.forgejoUrl),
      avatarUrl: settings.forgejoAvatarUrl,
      signIn: settings.forgejoSignInEnabled,
    };
  }

  function badgeOf(linked: boolean, rejected: boolean) {
    if (rejected) return { badge: "Sign-in rejected", tone: "warn" };
    return linked
      ? { badge: "Linked", tone: "good" }
      : { badge: "Not linked", tone: "none" };
  }

  const accounts = $derived(
    (["github", "forgejo"] as const).map((forge) => {
      const link = linkOf(forge);
      const linked = Boolean(link.linked);
      const rejected = linked && Boolean(link.needsSignIn);
      const login = link.login || "";
      return {
        forge,
        name: FORGE_NAMES[forge],
        linked,
        rejected,
        who: login && link.on ? `${login} on ${link.on}` : login,
        avatar: linked ? avatarSrc(forge, link.avatarUrl) : null,
        signIn: Boolean(link.signIn),
        ...badgeOf(linked, rejected),
      };
    }),
  );

  // Linked, but the board has nothing to read through either forge.
  const nothingToRead = $derived(
    settings.githubOAuthConnected &&
      !settings.githubAppInstalled &&
      !settings.forgejoOAuthConnected,
  );

  // Linked and working, so notifications are either offered or already on.
  const forgejoWorks = $derived(
    settings.forgejoOAuthConnected && !settings.forgejoOAuthNeedsSignIn,
  );
  const offered = $derived(forgejoWorks && !settings.forgejoNotifications);

  // Signing in before the old access was revoked changes nothing, and here
  // the steps to name are on the card.
  const returned = $derived(
    offered && signInReturn?.message === setupErrorMessage("grant_exists")
      ? "Forgejo still has the board’s old access, so nothing changed. Do step 1 first, then sign in again."
      : signInReturn?.message,
  );

  let failedAvatar = $state("");
  let problem = $state<Partial<Record<Forge, string>>>({});
  let disconnectError = $state<Partial<Record<Forge, string>>>({});
  let revokeUnconfirmed = $state(false);
  let busy = $state(false);
  let again = $state<Forge | null>(null);
  const rows = $state<Partial<Record<Forge, HTMLElement>>>({});

  async function signInAgain(forge: Forge, turnOnNotifications?: true) {
    again = forge;
    problem[forge] = "";
    const failed = await startSignIn(
      forge,
      forge === "github"
        ? { returnTo: "account" }
        : {
            instanceUrl: settings.forgejoUrl ?? "",
            returnTo: "account",
            turnOnNotifications,
          },
    );
    if (!failed) return;
    again = null;
    problem[forge] =
      failed.error ?? `${FORGE_NAMES[forge]} could not be reached. Try again.`;
  }

  async function disconnected(forge: Forge, result: Disconnected) {
    if (result.kind === "removed" && result.revokeUnconfirmed)
      revokeUnconfirmed = true;
    if (result.settings) onsettings(result.settings as Settings);
    if (result.kind !== "removed") return;
    // The button that was pressed is gone, so focus goes to its account.
    await tick();
    rows[forge]?.focus();
  }

  function signInChanged(forge: Forge, enabled: boolean) {
    onsettings(
      forge === "github"
        ? { ...settings, githubSignInEnabled: enabled }
        : { ...settings, forgejoSignInEnabled: enabled },
    );
  }
</script>

<!-- Back from a forge may restore this page as it was left, still busy. -->
<svelte:window
  onpageshow={(e) => {
    if (e.persisted) again = null;
  }}
/>

<div class="card" id="linked-accounts">
  <h2>Linked accounts</h2>
  <p class="hint">
    A linked account says who you are on that forge, so the board can act as you
    there. Signing in to the board with it is optional, and off until you allow
    it.
  </p>
  <RevokeWarning show={revokeUnconfirmed} />
  {#each accounts as account (account.forge)}
    {const forge = $derived(account.forge)}
    <section
      class="account"
      data-forge={forge}
      aria-labelledby={`account-${forge}`}
      tabindex="-1"
      bind:this={rows[forge]}
    >
      <div class="head">
        <h3 id={`account-${forge}`}>
          <ForgeMark {forge} size={16} />{account.name}
        </h3>
        {#if account.who}
          <span class="who">
            {#if account.avatar && account.avatar !== failedAvatar}
              <img
                src={account.avatar}
                alt=""
                width="20"
                height="20"
                onerror={() => {
                  noteImageFailed(account.avatar ?? "");
                  failedAvatar = account.avatar ?? "";
                }}
              />
            {/if}
            {account.who}
          </span>
        {/if}
        <span class={["badge", account.tone]}>{account.badge}</span>
      </div>

      {#if signInReturn?.message && signInReturn.forge === forge}
        <p class="problem" role="alert">{returned}</p>
      {/if}

      {#if forge === "github"}
        {#if account.linked || settings.githubOAuthConfigured}
          <p>
            Lets the board post Rebase and Recreate on Dependabot pull requests
            as you, because Dependabot ignores a GitHub App.
          </p>
        {/if}
      {:else if account.linked}
        <p>
          Forgejo has no App: this account is also how the board reads your
          Forgejo repositories. Disconnecting it stops the board reading
          Forgejo.
          {#if forgejoWorks && settings.forgejoNotifications}
            The board also shows your unread mentions, assignments and review
            requests under Needs you.
          {/if}
        </p>
      {:else}
        <p>
          Forgejo has no App: this account is also how the board reads your
          Forgejo repositories.
        </p>
      {/if}

      {#if account.rejected}
        <WarningNote title={`${account.name} rejected the saved sign-in`}>
          <p>
            It was revoked, expired or your access was removed, so the board
            can't act as you on {account.name} until you sign in again.
            {#if forge === "forgejo"}
              It can't read your Forgejo repositories meanwhile.
            {/if}
          </p>
          {#snippet actions()}
            <ConnectionActions stacked>
              <ConnectionButton
                label="Sign in again"
                busyLabel="Signing in…"
                busy={again === forge}
                onclick={() => signInAgain(forge)}
              />
            </ConnectionActions>
          {/snippet}
        </WarningNote>
      {/if}

      {#if forge === "github" && nothingToRead}
        <WarningNote title="The board has nothing to read yet">
          <p>
            Your account is linked, but the GitHub App isn't installed on any
            account, so the board can't see your repositories.
          </p>
          {#snippet actions()}
            <p>
              <a class="btn btn-secondary" href="/settings.html#connections">
                Install the App in Settings
              </a>
            </p>
          {/snippet}
        </WarningNote>
      {/if}

      {#if forge === "forgejo" && offered}
        <ForgejoNotifications
          instanceUrl={settings.forgejoUrl ?? ""}
          busy={again === forge}
          onsignin={() => signInAgain(forge, true)}
        />
      {/if}

      {#if account.linked}
        <ConnectionSignInToggle
          {forge}
          enabled={account.signIn}
          blocked={busy}
          lockedBy={onlyWay === forge ? `${forge}-only-way` : undefined}
          onsaved={(enabled) => signInChanged(forge, enabled)}
        />
        {#if onlyWay === forge}
          <p class="locked-reason" id={`${forge}-only-way`}>
            {onlyWayReason(forge)}
          </p>
        {/if}
        <ConnectionDisconnect
          {forge}
          {settings}
          blocked={busy}
          onlyWay={onlyWay === forge ? `${forge}-only-way` : undefined}
          bind:error={
            () => disconnectError[forge] ?? "",
            (message) => (disconnectError[forge] = message)
          }
          onbusy={(now) => (busy = now)}
          ondisconnected={(result) => disconnected(forge, result)}
        />
      {:else if forge === "github"}
        {#if settings.githubOAuthConfigured}
          <p>
            The GitHub App is set up{settings.githubAppInstalled
              ? ", and the board reads your repositories through it"
              : ""}. Linking takes you to GitHub and back here.
          </p>
          <div class="link">
            <GitHubSignIn
              label="Link GitHub"
              busyLabel="Linking…"
              returnTo="account"
              onstart={() => (problem.github = "")}
              onfail={(message) => (problem.github = message)}
            />
          </div>
        {:else}
          <p>
            Set up the GitHub App in
            <a href="/settings.html#connections">Settings, Connections</a> first,
            then connect here.
          </p>
        {/if}
      {:else}
        <p>
          Connect your Forgejo instance in
          <a href="/settings.html#connections">Settings, Connections</a>. The
          account you sign in with then shows here.
        </p>
      {/if}

      {#if problem[forge]}
        <p class="problem" role="alert">{problem[forge]}</p>
      {/if}
    </section>
  {/each}
</div>

<style>
  .account {
    border-top: 1px solid var(--border);
    padding: 14px 0 4px;
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  h3 {
    display: flex;
    align-items: center;
    margin: 0;
    font-size: 0.875rem;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--ink-2);
  }
  .who img {
    border-radius: 50%;
  }
  .badge {
    margin-inline-start: auto;
    padding: 2px 9px;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    font-size: 0.75rem;
    white-space: nowrap;
    color: var(--ink-2);
  }
  .badge.good {
    border-color: var(--good);
    background: var(--good-bg);
    color: var(--good);
  }
  .badge.warn {
    border-color: var(--warning);
    background: var(--warning-bg);
    color: var(--warning);
  }
  .account p {
    margin: 8px 0 0;
    color: var(--ink-2);
  }
  .account a:not(.btn) {
    color: var(--accent);
    text-decoration: underline;
  }
  .account .problem {
    color: var(--critical);
  }
  .account .locked-reason {
    color: var(--ink);
    margin: 0;
  }
  .account :global(.warning-note) {
    margin: 12px 0 0;
  }
  .account :global(.warning-note p) {
    color: var(--ink);
  }
  .link {
    margin-top: 12px;
  }
  @media (width <= 760px) {
    .link :global(.btn) {
      width: 100%;
      justify-content: center;
    }
  }
</style>
