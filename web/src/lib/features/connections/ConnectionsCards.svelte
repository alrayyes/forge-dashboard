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
    forgejoUrl = $bindable(),
    forgejoUsername = $bindable(),
    savedSettings,
    setupFacts,
    setupFactsFailed,
    signInReturn,
    listedBefore,
    githubTokenSet,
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
    forgejoUrl: string;
    forgejoUsername: string;
    savedSettings: Schema<"SettingsResponse"> | null;
    setupFacts: Schema<"SetupResponse"> | null;
    setupFactsFailed: boolean;
    signInReturn: SignInReturn;
    listedBefore: readonly number[] | null;
    githubTokenSet: boolean;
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

  function describedBy(field: string, base: string): string {
    return fieldErrors[field] ? `${base}-hint ${base}-error` : `${base}-hint`;
  }
</script>

<div class="card">
  <h2>GitHub</h2>
  {#if savedSettings}
    <div class="connection">
      <GitHubConnection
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
  <h3 class="token-heading">Token for Dependabot commands</h3>
  <p class="hint">
    Optional, for a GitHub App: Dependabot ignores the App, so comments are
    posted with this token, or as your signed-in account without one. Nothing is
    read with it. The Save button below covers these fields, not the app.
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
        Permission to comment on pull requests, held by someone who can push to
        the repository, because Dependabot ignores everyone else.
        <a
          href="https://github.com/settings/tokens/new?scopes=repo&amp;description=forge-dashboard"
          target="_blank"
          rel="noopener noreferrer"
        >
          Create a token with that scope already set &rarr;
        </a>
      </p>
      <p>
        Classic token: the <code>repo</code> scope, or <code>public_repo</code>
        if every repository you track is public. Fine-grained token: grant Pull requests
        and Issues, Read and write, and include the repositories in its repository
        list.
      </p>
    </Disclosure>
  </div>
  <div class="field">
    <label for="github-username">
      Username (used only when no account or App is connected)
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
    Signing in sees your private repos. A username alone sees public ones only.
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
        Required if you set a username below — otherwise Forgejo is skipped
        entirely, with nothing to tell it which instance to use.
      {/if}
    </p>
  </div>
  <div class="field">
    <label for="forgejo-username">
      Username (used only when no account is connected)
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
