<script lang="ts">
  // The two Connections cards: GitHub and Forgejo, each with its connection
  // and the fields beneath. The section owns the values, the
  // save and the refusals, so this draws them and reports what the person
  // does. The Save bar below the cards is ConnectionsSection's.
  import type { Schema } from "#lib/data/api.js";
  import { dashboardRead } from "#lib/data/dashboard-read.svelte.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import LoadingRows from "#lib/ui/LoadingRows.svelte";
  import { skippedAvatarLead } from "./avatar-skipped.js";
  import { awaitsApproval } from "./setup.js";
  import ForgejoConnection from "./ForgejoConnection.svelte";
  import GitHubConnection from "./GitHubConnection.svelte";
  import type { SignInReturn } from "./return.js";

  let {
    forgejoUrl = $bindable(),
    savedSettings,
    readFailed = false,
    setupFacts,
    setupFactsFailed,
    signInReturn,
    listedBefore,
    skippedAvatarHostList,
    fieldErrors,
    saving,
    appBusy,
    unsavedGroups,
    typedForgejo,
    onretry,
    onpending,
    onappbusy,
  }: {
    forgejoUrl: string;
    savedSettings: Schema<"SettingsResponse"> | null;
    // The settings could not be read, so nothing is on its way.
    readFailed?: boolean;
    setupFacts: Schema<"SetupResponse"> | null;
    setupFactsFailed: boolean;
    signInReturn: SignInReturn;
    listedBefore: readonly number[] | null;
    skippedAvatarHostList: string[];
    // The server's refusal of a field, keyed by the field's name.
    fieldErrors: Record<string, string>;
    saving: boolean;
    // The GitHub App is being saved or removed.
    appBusy: boolean;
    unsavedGroups: string[];
    // Something is typed in the Forgejo sign-in fields.
    typedForgejo: boolean;
    onretry: () => void | Promise<void>;
    onpending: (pending: boolean) => void;
    onappbusy: (busy: boolean) => void;
  } = $props();

  const reading = $derived(!savedSettings && !readFailed);

  function describedBy(field: string, base: string): string {
    return fieldErrors[field] ? `${base}-hint ${base}-error` : `${base}-hint`;
  }
</script>

<div class="card" aria-busy={reading ? "true" : undefined}>
  <!-- The marks are learnt from the dashboard read, which can land late. -->
  <h2>
    {#if dashboardRead.data}<ForgeMark forge="github" />{/if}GitHub
  </h2>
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
        blocked={saving}
        unsaved={unsavedGroups}
        {typedForgejo}
        onbusy={onappbusy}
      />
    </div>
  {:else if reading}
    <LoadingRows message="Loading the GitHub connection…" />
  {/if}
</div>

<div class="card" aria-busy={reading ? "true" : undefined}>
  <h2>
    {#if dashboardRead.data}<ForgeMark forge="forgejo" />{/if}Forgejo
  </h2>
  {#if savedSettings}
    <div class="connection">
      <ForgejoConnection
        settings={savedSettings}
        facts={setupFacts}
        factsFailed={setupFactsFailed}
        {onretry}
        error={signInReturn.forge === "forgejo" ? signInReturn.message : ""}
        blocked={saving || appBusy}
        unsaved={unsavedGroups}
        {onpending}
      />
    </div>
  {:else if reading}
    <LoadingRows message="Loading the Forgejo connection…" />
  {/if}
  <!-- The address lives in the "Connected to" line while connected; the value
       stays in the form state, so Save sends it unchanged. -->
  {#if !savedSettings?.forgejoOAuthConnected}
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
      />
      <p
        class="pattern-error"
        id="forgejo-url-error"
        hidden={!fieldErrors.forgejoUrl}
      >
        {fieldErrors.forgejoUrl}
      </p>
      <p class="field-hint" id="forgejo-url-hint">
        The address of your Forgejo instance.
      </p>
    </div>
  {/if}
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
