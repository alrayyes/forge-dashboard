<script lang="ts">
  // The Connections group of Settings: the two cards, the Save bar under them
  // and the check before another Forgejo instance is saved. The values and the
  // save are the ConnectionsForm's; the page lends it the first read and the
  // groups.
  import ConnectionsCards from "./ConnectionsCards.svelte";
  import type { ConnectionsForm } from "./connections-form.svelte.js";
  import SignInCheck from "./SignInCheck.svelte";

  let {
    form,
    settingsLoaded,
    unsavedGroups,
  }: {
    form: ConnectionsForm;
    // The first settings read has landed, so a Save would not overwrite them.
    settingsLoaded: boolean;
    // What a sign-in would discard, Behaviour's too.
    unsavedGroups: string[];
  } = $props();

  // On a phone the bar is held above the bottom nav, so Tab must scroll a
  // field in clear of it too: style.css adds its height to the page's scroll
  // padding while it is shown (WCAG 2.2 SC 2.4.11, #6206).
  let actionsHeight = $state(0);
  $effect(() => {
    if (!form.changed.length) return;
    const root = document.documentElement;
    root.style.setProperty("--save-bar-h", `${actionsHeight}px`);
    return () => root.style.removeProperty("--save-bar-h");
  });
</script>

<ConnectionsCards
  bind:githubToken={form.githubToken}
  bind:githubTokenShown={form.githubTokenShown}
  bind:githubUsername={form.githubUsername}
  bind:githubAppInstallationId={form.githubAppInstallationId}
  bind:forgejoUrl={form.forgejoUrl}
  bind:forgejoToken={form.forgejoToken}
  bind:forgejoTokenShown={form.forgejoTokenShown}
  bind:forgejoUsername={form.forgejoUsername}
  savedSettings={form.savedSettings}
  setupFacts={form.setupFacts}
  setupFactsFailed={form.setupFactsFailed}
  signInReturn={form.signInReturn}
  listedBefore={form.listedBefore}
  githubTokenSet={form.githubTokenSet}
  githubAppConfigured={form.githubAppConfigured}
  forgejoTokenSet={form.forgejoTokenSet}
  skippedAvatarHostList={form.skippedAvatarHostList}
  fieldErrors={form.fieldErrors}
  saving={form.saving}
  disconnecting={form.disconnecting}
  revokeFoundLater={form.revokeFoundLater}
  {unsavedGroups}
  typedForgejo={form.typedForgejo}
  onretry={() => form.loadSetupFacts()}
  onpending={(pending) => (form.typedForgejo = pending)}
  ondisconnecting={(forge) => (form.disconnecting = forge)}
  ondisconnected={(forge, result) => form.afterDisconnect(forge, result)}
/>
<div class="actions" bind:offsetHeight={actionsHeight}>
  {#if form.changed.length}
    <div class="save-bar" id="connections-save-bar">
      <p class="save-bar-text">
        Unsaved changes: {form.changed.join(", ")}
      </p>
      <button
        type="submit"
        class="btn btn-primary"
        id="save-connections-button"
        disabled={form.saving || !settingsLoaded}
      >
        Save
      </button>
      <button
        type="button"
        class="btn btn-secondary"
        id="discard-connections-button"
        disabled={form.saving}
        onclick={() => form.discard()}
      >
        Discard
      </button>
    </div>
  {/if}
  <p
    class={`status${form.statusKind ? ` ${form.statusKind}` : ""}`}
    id="connections-status"
    tabindex="-1"
    role="status"
    aria-live="polite"
  >
    {form.status}
  </p>
</div>
<SignInCheck
  bind:this={form.instanceCheck}
  forge="forgejo"
  warnings={form.instanceWarnings}
  continueLabel="Save and delete the choices"
  cancelName="Cancel saving"
/>
