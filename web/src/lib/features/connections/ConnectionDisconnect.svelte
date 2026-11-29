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
    type SavedConnection,
  } from "./state.js";

  // A card's row of actions: what the card offers, then Disconnect and its
  // confirmation. Only the saved-data facts decide whether there is one.
  let {
    forge,
    settings,
    connected,
    children,
    error = $bindable(""),
    onbusy,
    ondisconnected,
  }: {
    forge: Forge;
    settings: SavedConnection;
    connected: boolean;
    children?: Snippet;
    // Why the last disconnect did not happen.
    error?: string;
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
      window.location.href = "/login.html";
      return;
    }
    busy = false;
    confirming = false;
    onbusy?.(false);
    if (result.kind === "failed") error = result.message;
    await ondisconnected?.(result);
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape" && confirming && !busy) cancel();
  }}
/>

{#if !saved}
  {@render children?.()}
{:else}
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
        bind:element={disconnectButton}
        onclick={open}
      />
    {/if}
  </ConnectionActions>
{/if}

{#if error}
  <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
    {error}
  </p>
{/if}

<style>
  .confirmation {
    margin-top: 12px;
  }
  .others {
    display: contents;
  }
</style>
