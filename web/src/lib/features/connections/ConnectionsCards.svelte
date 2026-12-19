<script lang="ts">
  // The two Connections cards: GitHub and Forgejo, each with its sign-in area
  // and the token and username fields beneath. The section owns the values, the
  // save and the refusals, so this draws them and reports what the person
  // does. The Save bar below the cards is ConnectionsSection's.
  import type { Schema } from "#lib/data/api.js";
  import { skippedAvatarLead } from "#lib/avatar-skipped.js";
  import Disclosure from "#lib/Disclosure.svelte";
  import { reserveButtons } from "#lib/reserve-buttons.js";
  import { awaitsApproval } from "#lib/setup.js";
  import type { Disconnected } from "./disconnect.js";
  import ForgejoConnection from "./ForgejoConnection.svelte";
  import GitHubConnection from "./GitHubConnection.svelte";
  import type { SignInReturn } from "./return.js";
  import type { Forge } from "./state.js";

  let {
    githubToken = $bindable(),
    githubTokenShown = $bindable(),
    githubUsername = $bindable(),
    githubAppInstallationId = $bindable(),
    forgejoUrl = $bindable(),
    forgejoToken = $bindable(),
    forgejoTokenShown = $bindable(),
    forgejoUsername = $bindable(),
    savedSettings,
    setupFacts,
    setupFactsFailed,
    signInReturn,
    listedBefore,
    githubTokenSet,
    githubAppConfigured,
    forgejoTokenSet,
    skippedAvatarHostList,
    fieldErrors,
    saving,
    disconnecting,
    revokeFoundLater,
    unsavedGroups,
    typedForgejo,
    onretry,
    onpending,
    ondisconnecting,
    ondisconnected,
  }: {
    githubToken: string;
    githubTokenShown: boolean;
    githubUsername: string;
    githubAppInstallationId: string;
    forgejoUrl: string;
    forgejoToken: string;
    forgejoTokenShown: boolean;
    forgejoUsername: string;
    savedSettings: Schema<"SettingsResponse"> | null;
    setupFacts: Schema<"SetupResponse"> | null;
    setupFactsFailed: boolean;
    signInReturn: SignInReturn;
    listedBefore: readonly number[] | null;
    githubTokenSet: boolean;
    githubAppConfigured: boolean;
    forgejoTokenSet: boolean;
    skippedAvatarHostList: string[];
    // The server's refusal of a field, keyed by the field's name.
    fieldErrors: Record<string, string>;
    saving: boolean;
    // The forge whose disconnect is under way, if one is.
    disconnecting: Forge | null;
    revokeFoundLater: boolean;
    unsavedGroups: string[];
    // Something is typed in the Forgejo sign-in fields.
    typedForgejo: boolean;
    onretry: () => void | Promise<void>;
    onpending: (pending: boolean) => void;
    ondisconnecting: (forge: Forge | null) => void;
    ondisconnected: (
      forge: Forge,
      result: Disconnected,
    ) => void | Promise<void>;
  } = $props();

  // The installation ID opens when one is saved, when sign-in with GitHub
  // isn't set up, or when the server refused it. Later settings never close
  // what a person opened (#7358).
  let idOpen = $state(false);
  $effect(() => {
    if (
      (savedSettings && !savedSettings.githubOAuthConfigured) ||
      savedSettings?.githubAppInstallationId ||
      fieldErrors.githubAppInstallationId
    )
      idOpen = true;
  });
  // The install step list is showing, so a saved token is not in use (#7358).
  let installSteps = $state(false);

  function describedBy(field: string, base: string): string {
    return fieldErrors[field] ? `${base}-hint ${base}-error` : `${base}-hint`;
  }

  // Mirrors settings.js's updateForgejoTokenLink — no window access, so
  // safe as a plain $derived that also runs during adapter-static's
  // prerender pass (it just yields "" there, same as an empty field).
  const forgejoTokenLink = $derived.by(() => {
    const raw = forgejoUrl.trim();
    if (!raw) return "";
    let base = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    base = base.replace(/\/+$/, "");
    return `${base}/user/settings/applications`;
  });
</script>

<div class="card">
  <h2>GitHub</h2>
  {#if savedSettings}
    <div class="connection">
      <GitHubConnection
        onsteps={(showing) => (installSteps = showing)}
        settings={savedSettings}
        facts={setupFacts}
        factsFailed={setupFactsFailed}
        {onretry}
        installRequested={setupFacts
          ? awaitsApproval(
              signInReturn.installRequested,
              listedBefore,
              setupFacts.github,
            )
          : false}
        installationsUnreadable={signInReturn.installationsUnreadable}
        error={signInReturn.forge === "github" ? signInReturn.message : ""}
        blocked={saving || disconnecting === "forgejo"}
        unconfirmed={revokeFoundLater}
        unsaved={unsavedGroups}
        {typedForgejo}
        onbusy={(busy) => ondisconnecting(busy ? "github" : null)}
        ondisconnected={(result) => ondisconnected("github", result)}
      />
    </div>
  {/if}
  <h3 class="token-heading">Or use a personal access token</h3>
  {#if installSteps && githubTokenSet}
    <p class="token-note">
      A token is saved, but it isn't in use while you're signed in with GitHub.
    </p>
  {/if}
  <p class="hint">
    A token sees every repo it can push to, private included. The Save button
    below covers these fields, not the app.
  </p>
  <div class="field">
    <label for="github-token">
      Personal access token <span
        class="configured"
        id="github-token-badge"
        hidden={!githubTokenSet}
      >
        Configured
      </span>
    </label>
    <div class="token-input" use:reserveButtons>
      <input
        id="github-token"
        name="githubToken"
        type={githubTokenShown ? "text" : "password"}
        autocomplete="off"
        placeholder={githubTokenSet ? "Unchanged" : "ghp_…"}
        aria-invalid={fieldErrors.githubToken ? "true" : undefined}
        aria-describedby={githubTokenSet
          ? `github-token-saved ${describedBy("githubToken", "github-token")}`
          : describedBy("githubToken", "github-token")}
        bind:value={githubToken}
      />
      <button
        type="button"
        class="token-toggle"
        data-target="github-token"
        aria-pressed={githubTokenShown}
        aria-label={githubTokenShown
          ? "Hide personal access token"
          : "Show personal access token"}
        onclick={() => (githubTokenShown = !githubTokenShown)}
      >
        {githubTokenShown ? "Hide" : "Show"}
      </button>
    </div>
    {#if githubTokenSet}
      <p class="field-hint" id="github-token-saved">
        Token saved. Leave blank to keep it.
      </p>
    {/if}
    <p
      class="pattern-error"
      id="github-token-error"
      hidden={!fieldErrors.githubToken}
    >
      {fieldErrors.githubToken}
    </p>
    <Disclosure id="github-token-hint" label="What does this token need?">
      <p>
        Needs read-only access to your repos, their issues, pull requests, and
        commit status, plus read/write access to each repo's webhooks — to show
        whether one's already pointed at this dashboard, and to create or fix
        one up on its own.
        <a
          href="https://github.com/settings/tokens/new?scopes=repo&amp;description=forge-dashboard"
          target="_blank"
          rel="noopener noreferrer"
        >
          Create a token with that scope already set &rarr;
        </a>
      </p>
      <p>
        Classic token: the <code>repo</code> scope (or just
        <code>public_repo</code> if every repo you track is public) covers
        repository access. To show advisories on the Branches page, the token
        needs <code>security_events</code>, which
        <code>repo</code> already includes. For public repos only,
        <code>public_repo</code> is enough. Without it advisories are left out; nothing
        else breaks.
      </p>
      <p>Fine-grained token, grant all of:</p>
      <ul>
        <li>
          Metadata — Read-only (mandatory on every fine-grained token
          regardless)
        </li>
        <li>
          Issues — Read and write (write is what closing an issue or commenting
          on one from its dialog needs; read-only still lists them)
        </li>
        <li>Pull requests — Read-only</li>
        <li>Commit statuses — Read-only</li>
        <li>Checks — Read-only</li>
        <li>Webhooks — Read and write</li>
        <li>
          Dependabot alerts — Read-only (optional: without it the Branches page
          shows no advisories)
        </li>
      </ul>
      <p>
        And make sure the repo is actually in this token's own repository list
        (or that it's set to "All repositories"), separately from those
        permissions — a repo left out fails with "Resource not accessible by
        personal access token" even though every permission above is granted
        correctly. Easy to hit for a repo created after the token, or a token
        deliberately scoped to a subset of repos.
      </p>
    </Disclosure>
  </div>
  <div class="field" hidden={!githubAppConfigured}>
    <Disclosure
      id="github-app-installation-id-panel"
      label="Advanced: installation ID"
      plain
      bind:open={idOpen}
    >
      <label for="github-app-installation-id">
        GitHub App installation ID (optional)
      </label>
      <input
        id="github-app-installation-id"
        name="githubAppInstallationId"
        type="text"
        inputmode="numeric"
        autocomplete="off"
        placeholder="e.g. 12345678"
        aria-invalid={fieldErrors.githubAppInstallationId ? "true" : undefined}
        aria-describedby={describedBy(
          "githubAppInstallationId",
          "github-app-installation-id",
        )}
        bind:value={githubAppInstallationId}
        disabled={!githubAppConfigured}
      />
      <p
        class="pattern-error"
        id="github-app-installation-id-error"
        hidden={!fieldErrors.githubAppInstallationId}
      >
        {fieldErrors.githubAppInstallationId}
      </p>
      <p class="field-hint" id="github-app-installation-id-hint">
        {#if githubAppConfigured}
          Only needed when GitHub sign-in isn't set up on this server. Signing
          in finds your installations by itself, and an ID here is used only
          when none were found.
        {/if}
      </p>
    </Disclosure>
  </div>
  <div class="field">
    <label for="github-username">
      Username (used only when no token is set)
    </label>
    <input
      id="github-username"
      name="githubUsername"
      type="text"
      autocomplete="off"
      placeholder="your-username"
      aria-invalid={fieldErrors.githubUsername ? "true" : undefined}
      aria-describedby={describedBy("githubUsername", "github-username")}
      bind:value={githubUsername}
    />
    <p
      class="pattern-error"
      id="github-username-error"
      hidden={!fieldErrors.githubUsername}
    >
      {fieldErrors.githubUsername}
    </p>
    <p class="field-hint" id="github-username-hint">
      Shows that account's public repos, unauthenticated — no credential
      involved.
    </p>
  </div>
</div>

<div class="card">
  <h2>Forgejo</h2>
  {#if savedSettings}
    <div class="connection">
      <ForgejoConnection
        settings={savedSettings}
        facts={setupFacts}
        factsFailed={setupFactsFailed}
        {onretry}
        error={signInReturn.forge === "forgejo" ? signInReturn.message : ""}
        blocked={saving || disconnecting === "github"}
        unsaved={unsavedGroups}
        {onpending}
        onbusy={(busy) => ondisconnecting(busy ? "forgejo" : null)}
        ondisconnected={(result) => ondisconnected("forgejo", result)}
      />
    </div>
  {/if}
  <p class="hint">
    Same trade-off as GitHub: a token sees private repos, a username alone sees
    public ones only.
  </p>
  <div class="field">
    <label for="forgejo-url">Instance URL</label>
    <input
      id="forgejo-url"
      name="forgejoUrl"
      type="text"
      autocomplete="off"
      placeholder="https://git.example.com"
      aria-invalid={fieldErrors.forgejoUrl ? "true" : undefined}
      aria-describedby={skippedAvatarHostList.length
        ? `${describedBy("forgejoUrl", "forgejo-url")} forgejo-avatar-skipped`
        : describedBy("forgejoUrl", "forgejo-url")}
      bind:value={forgejoUrl}
      readonly={savedSettings?.forgejoOAuthConnected}
    />
    <p
      class="pattern-error"
      id="forgejo-url-error"
      hidden={!fieldErrors.forgejoUrl}
    >
      {fieldErrors.forgejoUrl}
    </p>
    <p class="field-hint" id="forgejo-url-hint">
      {#if savedSettings?.forgejoOAuthConnected}
        Disconnect to use a different instance.
      {:else}
        Required if you set a token or username below — otherwise Forgejo is
        skipped entirely, with nothing to tell it which instance to use.
      {/if}
    </p>
  </div>
  <div class="field">
    <label for="forgejo-token">
      API token <span
        class="configured"
        id="forgejo-token-badge"
        hidden={!forgejoTokenSet}
      >
        Configured
      </span>
    </label>
    <div class="token-input" use:reserveButtons>
      <input
        id="forgejo-token"
        name="forgejoToken"
        type={forgejoTokenShown ? "text" : "password"}
        autocomplete="off"
        placeholder={forgejoTokenSet ? "Unchanged" : "Paste a token"}
        aria-invalid={fieldErrors.forgejoToken ? "true" : undefined}
        aria-describedby={forgejoTokenSet
          ? `forgejo-token-saved ${describedBy("forgejoToken", "forgejo-token")}`
          : describedBy("forgejoToken", "forgejo-token")}
        bind:value={forgejoToken}
      />
      <button
        type="button"
        class="token-toggle"
        data-target="forgejo-token"
        aria-pressed={forgejoTokenShown}
        aria-label={forgejoTokenShown ? "Hide API token" : "Show API token"}
        onclick={() => (forgejoTokenShown = !forgejoTokenShown)}
      >
        {forgejoTokenShown ? "Hide" : "Show"}
      </button>
    </div>
    {#if forgejoTokenSet}
      <p class="field-hint" id="forgejo-token-saved">
        Token saved. Leave blank to keep it.
      </p>
    {/if}
    <p
      class="pattern-error"
      id="forgejo-token-error"
      hidden={!fieldErrors.forgejoToken}
    >
      {fieldErrors.forgejoToken}
    </p>
    <Disclosure id="forgejo-token-hint" label="What does this token need?">
      <p>
        Needs your repos and their issues/pull requests, plus each repo's
        webhooks — to show whether one's already pointed at this dashboard, and
        to create or fix one up on its own.
        {#if forgejoTokenLink}
          <a
            id="forgejo-token-link"
            href={forgejoTokenLink}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open your instance's token settings &rarr;
          </a>
        {:else}
          <a id="forgejo-token-link" target="_blank" rel="noopener noreferrer">
            Open your instance's token settings &rarr;
          </a>
          <span id="forgejo-token-link-disabled-hint">
            (fill in the instance URL above first)
          </span>
        {/if}
      </p>
      <p>Select all of:</p>
      <ul>
        <li>
          <code>write:repository</code> — Forgejo's webhook API has no separate
          read-only scope, so even just checking coverage needs write, not just
          <code>read:repository</code>
        </li>
        <li>
          <code>write:issue</code> — closing an issue or commenting on one from
          its dialog needs write; <code>read:issue</code> still lists them
        </li>
        <li>
          <code>read:user</code> — easy to miss since it isn't obviously related
          to repos, but <code>GET /user/repos</code> (how repository discovery works)
          refuses a token without it
        </li>
      </ul>
    </Disclosure>
  </div>
  <div class="field">
    <label for="forgejo-username">
      Username (used only when no token is set)
    </label>
    <input
      id="forgejo-username"
      name="forgejoUsername"
      type="text"
      autocomplete="off"
      aria-invalid={fieldErrors.forgejoUsername ? "true" : undefined}
      aria-describedby={fieldErrors.forgejoUsername
        ? "forgejo-username-error"
        : undefined}
      placeholder="your-username"
      bind:value={forgejoUsername}
    />
    <p
      class="pattern-error"
      id="forgejo-username-error"
      hidden={!fieldErrors.forgejoUsername}
    >
      {fieldErrors.forgejoUsername}
    </p>
  </div>
  {#if skippedAvatarHostList.length}
    <p class="avatar-skipped" id="forgejo-avatar-skipped">
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5M12 8h.01" />
      </svg>
      <span>
        {skippedAvatarLead(skippedAvatarHostList)}
        {#each skippedAvatarHostList as host, i (host)}<code>
            {host}
          </code>{i < skippedAvatarHostList.length - 1 ? ", " : ""}{/each}.
        Initials are shown instead.
      </span>
    </p>
  {/if}
</div>

<style>
  .token-note {
    margin: 0 0 8px;
    padding: 4px 0 4px 12px;
    border-left: 3px solid var(--control-border);
    color: var(--ink-2);
    font-size: 0.8125rem;
  }
</style>
