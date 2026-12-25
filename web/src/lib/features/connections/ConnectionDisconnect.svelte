<script lang="ts">
  import { type Snippet, tick } from "svelte";
  import { CONFIRM_GUARD_MS } from "#lib/confirm-arm.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import { disconnect, type Disconnected } from "./disconnect.js";
  import {
    disconnectConfirmation,
    FORGE_NAMES,
    type Forge,
    hasSaved,
    type Confirming,
  } from "./state.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import {
    PASSKEY_REQUIRED,
    readHasPasskey,
    session,
  } from "#lib/session-state.svelte.js";

  // A card's row of actions: what the card offers, then Disconnect and its
  // confirmation. Only the saved-data facts decide whether there is one.
  let {
    forge,
    settings,
    connected,
    children,
    error = $bindable(""),
    blocked = false,
    onlyWay,
    onbusy,
    ondisconnected,
  }: {
    forge: Forge;
    settings: Confirming;
    connected: boolean;
    children?: Snippet;
    // Why the last disconnect did not happen.
    error?: string;
    // The page is writing: a Save, or the other forge's disconnect.
    blocked?: boolean;
    // The id of the words saying this is the only way in, when it is (#8449).
    onlyWay?: string;
    onbusy?: (busy: boolean) => void;
    ondisconnected?: (result: Disconnected) => void | Promise<void>;
  } = $props();

  const name = $derived(FORGE_NAMES[forge]);
  const saved = $derived(hasSaved(forge, settings));

  let confirming = $state(false);
  let busy = $state(false);
  let armedAt = 0;
  let confirmButton = $state<HTMLButtonElement>();
  let disconnectButton = $state<HTMLButtonElement>();
  let scope = $state<HTMLElement>();

  // A forge session may disconnect only while no passkey is registered, so it
  // is locked until that is known.
  const locked = $derived(
    session.kind === "forge" && session.hasPasskey !== false,
  );
  const why = $derived(
    [locked ? `disconnect-${forge}-locked` : undefined, onlyWay]
      .filter(Boolean)
      .join(" "),
  );
  $effect(() => {
    if (saved && session.kind === "forge" && session.hasPasskey === null) {
      void readHasPasskey();
    }
  });

  async function open() {
    error = "";
    confirming = true;
    armedAt = Date.now();
    await tick();
    confirmButton?.focus();
  }

  async function cancel() {
    confirming = false;
    await tick();
    disconnectButton?.focus();
  }

  async function confirm() {
    // The second half of a double click on Disconnect.
    if (Date.now() - armedAt < CONFIRM_GUARD_MS) return;
    busy = true;
    onbusy?.(true);
    const result = await disconnect(forge, settings);
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    busy = false;
    confirming = false;
    onbusy?.(false);
    if (result.kind === "failed") {
      error = result.message;
      // A passkey added elsewhere may be why, so ask again.
      if (session.kind === "forge") void readHasPasskey();
    }
    await ondisconnected?.(result);
  }
</script>

<!-- Escape closes the confirmation it is pressed in, not every open one. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key !== "Escape" || !confirming || busy) return;
    if (scope?.contains(e.target as Node)) cancel();
  }}
/>

{#if !saved}
  {@render children?.()}
{:else}
  <div class="scope" bind:this={scope}>
    {#if confirming}
      <div class="confirmation" id={`disconnect-${forge}-text`}>
        {#each disconnectConfirmation(forge, settings) as paragraph (paragraph)}
          <p>{paragraph}</p>
        {/each}
      </div>
    {/if}
    <ConnectionActions stacked={confirming || !connected}>
      {#if children}
        <span class="others" inert={busy}>{@render children()}</span>
      {/if}
      {#if confirming}
        <ConnectionButton
          variant="warning"
          label="Confirm disconnect"
          busyLabel="Disconnecting…"
          name={`Confirm disconnect from ${name}`}
          describedby={`disconnect-${forge}-text`}
          {busy}
          keepFocus
          disabled={blocked && !busy}
          bind:element={confirmButton}
          onclick={confirm}
        />
        <ConnectionButton
          label="Cancel"
          busyLabel="Cancel"
          name={`Cancel disconnect from ${name}`}
          disabled={busy}
          onclick={cancel}
        />
      {:else}
        <ConnectionButton
          label="Disconnect"
          busyLabel="Disconnect"
          name={`Disconnect from ${name}`}
          disabled={blocked}
          locked={why !== ""}
          describedby={why || undefined}
          bind:element={disconnectButton}
          onclick={open}
        />
      {/if}
    </ConnectionActions>
    {#if locked && !confirming}
      <p class="hint" id={`disconnect-${forge}-locked`}>{PASSKEY_REQUIRED}</p>
    {/if}
  </div>
{/if}

<!-- With nothing left saved, it did happen after all. -->
{#if error && saved}
  <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
    {error}
  </p>
{/if}

<style>
  .confirmation {
    margin-top: 12px;
  }
  .scope,
  .others {
    display: contents;
  }
</style>
