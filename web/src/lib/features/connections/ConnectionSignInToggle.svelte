<script lang="ts">
  import { goToSignIn } from "#lib/data/sign-in.js";
  import { setSignIn } from "./sign-in-opt-in.js";
  import { FORGE_NAMES, type Forge } from "./state.js";

  // The opt-in to sign in to the dashboard with a connected account. It saves
  // on its own, apart from the form it sits in.
  let {
    forge,
    enabled = false,
    blocked = false,
    lockedBy,
    onsaved,
  }: {
    forge: Forge;
    // What the server holds.
    enabled?: boolean;
    // The page is writing: a Save, or a disconnect.
    blocked?: boolean;
    // The id of the words saying why it can't be changed, when it can't.
    lockedBy?: string;
    // What the server holds after a change.
    onsaved?: (enabled: boolean) => void;
  } = $props();

  const name = $derived(FORGE_NAMES[forge]);

  // Follows the server until the person presses it.
  let checked = $derived(enabled);
  let busy = $state(false);
  let saved = $state("");
  let error = $state("");

  async function change(wanted: boolean) {
    const before = checked;
    checked = wanted;
    busy = true;
    saved = "";
    error = "";
    const result = await setSignIn(forge, wanted);
    if (result.kind === "signed-out") {
      goToSignIn();
      return;
    }
    busy = false;
    if (result.kind === "saved") {
      saved = "Saved.";
      onsaved?.(wanted);
      return;
    }
    checked = result.enabled ?? before;
    onsaved?.(checked);
    error = result.message;
  }
</script>

<div class="opt-in">
  <label>
    <!-- Not `disabled`, which would drop focus while it saves. -->
    <input
      type="checkbox"
      {checked}
      aria-describedby={[`${forge}-sign-in-hint`, lockedBy]
        .filter(Boolean)
        .join(" ")}
      aria-disabled={busy || blocked || lockedBy ? "true" : undefined}
      onclick={(e) => {
        if (busy || blocked || lockedBy) e.preventDefault();
      }}
      onkeydown={(e) => {
        // Enter here would save the whole Connections form.
        if (e.key === "Enter") e.preventDefault();
      }}
      onchange={(e) => change(e.currentTarget.checked)}
    />
    Allow signing in to the dashboard with this {name} account
  </label>
  <p class="hint" id={`${forge}-sign-in-hint`}>
    Anyone who can sign in to that {name} account can then open this dashboard.
  </p>
  <!-- Here before it has anything to say, so that what it says is announced. -->
  <p class="saved" role="status">{saved}</p>
  {#if error}
    <p class="problem" role="alert">{error}</p>
  {/if}
</div>

<style>
  .opt-in {
    margin: 12px 0;
  }
  label {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  input {
    flex: none;
    margin-top: 0.25em;
  }
  input[aria-disabled="true"] {
    opacity: 0.6;
  }
  .hint {
    margin: 4px 0 0;
  }
  .saved:empty {
    margin: 0;
  }
  @media (width <= 760px) {
    label {
      min-height: var(--tap);
      align-items: center;
    }
    input {
      margin-top: 0;
    }
  }
</style>
