<script lang="ts">
  import type { Snippet } from "svelte";
  import { startSignIn } from "./start.js";

  // The address, Client ID and button of a Forgejo sign-in. The setup page
  // has it as a form of its own. Settings is already one form around Save,
  // so there it is not a form: Enter in a field starts the sign-in instead,
  // and nothing in it is required or can hold up Save.
  let {
    idPrefix = "forgejo",
    instanceUrl = $bindable(""),
    clientId = $bindable(""),
    asForm = false,
    returnTo,
    serverClient = false,
    label,
    busyLabel,
    onstart,
    actions,
    blocked = false,
    confirm,
  }: {
    idPrefix?: string;
    instanceUrl?: string;
    clientId?: string;
    asForm?: boolean;
    returnTo?: "settings";
    // The server has a Forgejo client of its own, so none need be named.
    serverClient?: boolean;
    label: string;
    busyLabel: string;
    onstart?: () => void;
    // Puts the button in a row with others.
    actions?: Snippet<[Snippet]>;
    // Nothing may start now, not even by Enter in a field.
    blocked?: boolean;
    // Asked first; false starts nothing.
    confirm?: () => Promise<boolean>;
  } = $props();

  let problem = $state("");
  let starting = $state(false);

  const problemId = $derived(`${idPrefix}-problem`);

  async function authorize() {
    if (starting || blocked) return;
    if (confirm && !(await confirm())) return;
    starting = true;
    problem = "";
    onstart?.();
    const client = clientId.trim();
    const failed = await startSignIn("forgejo", {
      instanceUrl: instanceUrl.trim(),
      ...(client ? { clientId: client } : {}),
      ...(returnTo ? { returnTo } : {}),
    });
    if (!failed) return;
    problem =
      failed.error ?? "That did not work. Check the address and the Client ID.";
    starting = false;
  }

  function onsubmit(e: SubmitEvent) {
    e.preventDefault();
    authorize();
  }

  function onkeydown(e: KeyboardEvent) {
    if (asForm || e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    authorize();
  }

  // Back from the forge may restore this page as it was left, still busy.
  function onpageshow(e: PageTransitionEvent) {
    if (e.persisted) starting = false;
  }
</script>

<svelte:window {onpageshow} />

{#snippet fields()}
  <div class="field">
    <label for={`${idPrefix}-url`}>Instance address</label>
    <input
      id={`${idPrefix}-url`}
      type={asForm ? "url" : "text"}
      inputmode="url"
      autocomplete="url"
      placeholder="https://git.example.com"
      bind:value={instanceUrl}
      required={asForm}
      {onkeydown}
    />
  </div>
  <div class="field">
    <label for={`${idPrefix}-client`}>
      {serverClient ? "Client ID (optional)" : "Client ID"}
    </label>
    <input
      id={`${idPrefix}-client`}
      type="text"
      autocomplete="off"
      spellcheck="false"
      bind:value={clientId}
      required={asForm && !serverClient}
      aria-invalid={problem ? "true" : undefined}
      aria-describedby={problem ? problemId : undefined}
      {onkeydown}
    />
  </div>
  {#if problem}
    <p
      class="problem"
      id={problemId}
      role="alert"
      tabindex="-1"
      {@attach (el) => el.focus()}
    >
      {problem}
    </p>
  {/if}
  {#if actions}
    {@render actions(button)}
  {:else}
    {@render button()}
  {/if}
{/snippet}

{#snippet button()}
  <button
    type={asForm ? "submit" : "button"}
    class="btn btn-primary"
    aria-busy={starting}
    disabled={starting || blocked}
    onclick={asForm
      ? undefined
      : (e) => {
          // WebKit leaves a clicked button unfocused, and Cancel hands focus
          // back to whatever had it.
          e.currentTarget.focus();
          authorize();
        }}
  >
    {starting ? busyLabel : label}
  </button>
{/snippet}

{#if asForm}
  <form {onsubmit} aria-busy={starting}>
    {@render fields()}
  </form>
{:else}
  <div class="signin">
    {@render fields()}
  </div>
{/if}
