<script lang="ts">
  import ConnectionActions from "./ConnectionActions.svelte";
  import ConnectionButton from "./ConnectionButton.svelte";
  import { goneSentence } from "./replacement.js";
  import WarningNote from "./WarningNote.svelte";

  // What the card says about a replacement left unfinished.
  let {
    name,
    gone,
    busy = false,
    finishing = false,
    disabled = false,
    removeButton = $bindable(),
    onfinish,
    onremove,
    oncancel,
  }: {
    name: string;
    // The old app is no longer on GitHub.
    gone: boolean;
    busy?: boolean;
    finishing?: boolean;
    disabled?: boolean;
    removeButton?: HTMLButtonElement;
    onfinish: () => void;
    onremove: () => void;
    oncancel: () => void;
  } = $props();
</script>

<WarningNote title="Replacing {name} is not finished">
  {#if gone}
    <p>{goneSentence(name)}</p>
    <p>
      GitHub repositories are off the board until a new app is created and
      installed.
    </p>
  {:else}
    <p>
      {name} is still on GitHub and the board still uses it. To carry on, choose Delete
      and recreate app.
    </p>
  {/if}
  {#snippet actions()}
    <ConnectionActions>
      {#if gone}
        <ConnectionButton
          variant="primary"
          label="Finish replacing"
          busyLabel="Checking…"
          busy={finishing}
          keepFocus
          {disabled}
          onclick={onfinish}
        />
        <ConnectionButton
          label="Remove saved app"
          busyLabel="Remove saved app"
          disabled={disabled || finishing}
          bind:element={removeButton}
          onclick={onremove}
        />
      {:else}
        <ConnectionButton
          label="Cancel replacement"
          busyLabel="Cancelling…"
          {busy}
          keepFocus
          {disabled}
          onclick={oncancel}
        />
      {/if}
    </ConnectionActions>
  {/snippet}
</WarningNote>
