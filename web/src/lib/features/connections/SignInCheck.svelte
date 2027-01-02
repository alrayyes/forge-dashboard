<script lang="ts">
  import { tick } from "svelte";
  import { CONFIRM_GUARD_MS } from "#lib/data/confirm-arm.js";
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import { FORGE_NAMES, type Forge } from "./state.js";

  // Asked before a sign-in or an install takes the person off Settings: what
  // would be lost, then Continue or Cancel.
  let {
    forge,
    warnings,
    blocked = false,
    continueLabel,
    cancelName,
  }: {
    forge: Forge;
    // What leaving now would lose, from signInWarnings. None means no asking.
    warnings: string[];
    // The page is writing, so nothing may start.
    blocked?: boolean;
    // For something other than leaving Settings, such as a Save.
    continueLabel?: string;
    cancelName?: string;
  } = $props();

  const name = $derived(FORGE_NAMES[forge]);

  let answer = $state.raw<((go: boolean) => void) | null>(null);
  let from: HTMLElement | null = null;
  let armedAt = 0;
  let proceed = $state<HTMLButtonElement>();
  let scope = $state<HTMLElement>();

  function settle(go: boolean) {
    answer?.(go);
    answer = null;
  }

  // Resolves true when it may go ahead, at once if there is nothing to say.
  // Focus returns to `trigger` on Cancel.
  export async function ask(
    trigger = document.activeElement as HTMLElement | null,
  ): Promise<boolean> {
    settle(false);
    if (warnings.length === 0) return true;
    from = trigger;
    armedAt = Date.now();
    const asked = new Promise<boolean>((resolve) => (answer = resolve));
    await tick();
    proceed?.focus();
    return asked;
  }

  // A Save or a disconnect started instead, or there is nothing left to lose.
  $effect(() => {
    if (answer && (blocked || warnings.length === 0)) settle(false);
  });

  async function cancel() {
    settle(false);
    await tick();
    from?.focus();
  }

  function confirm() {
    // The second half of a double click on what asked.
    if (Date.now() - armedAt < CONFIRM_GUARD_MS) return;
    settle(true);
  }
</script>

<!-- Escape closes the question it is pressed in, not every open one. -->
<svelte:window
  onkeydown={(e) => {
    if (e.key !== "Escape" || !answer) return;
    if (scope?.contains(e.target as Node)) cancel();
  }}
/>

{#if answer}
  <div bind:this={scope}>
    <div class="warnings" id={`leave-${forge}-text`}>
      {#each warnings as paragraph (paragraph)}
        <p>{paragraph}</p>
      {/each}
    </div>
    <ConnectionActions stacked>
      <ConnectionButton
        variant="warning"
        label={continueLabel ?? `Continue to ${name}`}
        busyLabel={continueLabel ?? `Continue to ${name}`}
        describedby={`leave-${forge}-text`}
        bind:element={proceed}
        onclick={confirm}
      />
      <ConnectionButton
        label="Cancel"
        busyLabel="Cancel"
        name={cancelName ?? `Cancel leaving for ${name}`}
        onclick={cancel}
      />
    </ConnectionActions>
  </div>
{/if}

<style>
  .warnings {
    margin-top: 12px;
    overflow-wrap: anywhere;
  }
</style>
