<script lang="ts">
  import { onMount, tick } from "svelte";
  import LoadingRows from "#lib/ui/LoadingRows.svelte";
  import type { Schema } from "../../data/api.js";
  import { goToSignIn } from "../../data/sign-in.js";
  import { PASSKEY_REQUIRED, session } from "../../session-state.svelte.js";
  import { formatDate } from "../../time.svelte.js";
  import {
    creationCredentialToJSON,
    prepareCreationOptions,
  } from "./webauthn.js";

  type Passkey = Schema<"Credential">;

  // The owner's passkeys, on the Account page. It reads them itself and says
  // how many there are, since they count as ways in.
  let {
    onlyWayReason = "",
    oncount,
  }: {
    // Why the one passkey can't go, when it is the only way in.
    onlyWayReason?: string;
    oncount?: (count: number) => void;
  } = $props();

  let passkeys = $state<Passkey[]>([]);
  let passkeyLabel = $state("");
  let passkeyLabelError = $state("");
  let passkeyBusy = $state(false);
  let passkeyStatus = $state("");
  let passkeyStatusKind = $state<"" | "error" | "ok">("");
  let passkeysLoaded = $state(false);
  let passkeysFailed = $state(false);
  const reading = $derived(!passkeysLoaded && !passkeysFailed);
  // A forge session may only add the first passkey, so the button stays locked
  // until the list is known to be empty.
  const addPasskeyLocked = $derived(
    session.kind === "forge" && !(passkeysLoaded && passkeys.length === 0),
  );

  function loadPasskeys(): Promise<void> {
    return fetch("/api/v1/auth/credentials", {
      headers: { Accept: "application/json" },
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          return null;
        }
        return res.ok
          ? res.json()
          : Promise.reject(
              new Error(`could not load passkeys (${res.status})`),
            );
      })
      .then((got: Passkey[] | null) => {
        if (!got) return;
        passkeys = got;
        passkeysLoaded = true;
        session.hasPasskey = got.length > 0;
        oncount?.(got.length);
      });
  }

  async function submitAddPasskey(e: SubmitEvent) {
    e.preventDefault();
    if (addPasskeyLocked) return;
    const label = passkeyLabel.trim();
    if (!label) return;
    // Same rule as renaming. Counted in characters, so the field has no
    // maxlength (that counts UTF-16 units) and the refusal comes here, before
    // the browser asks for a passkey that would then be thrown away.
    if ([...label].length > PASSKEY_NAME_MAX) {
      passkeyLabelError = `The name can be at most ${PASSKEY_NAME_MAX} characters.`;
      return;
    }
    passkeyLabelError = "";
    if (!window.PublicKeyCredential) {
      passkeyStatus = "This browser does not support passkeys.";
      passkeyStatusKind = "error";
      return;
    }

    passkeyBusy = true;
    passkeyStatus = "Follow your browser or device prompt to create a passkey…";
    passkeyStatusKind = "";
    try {
      const beginRes = await fetch("/api/v1/auth/credentials/begin", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (beginRes.status === 401) {
        goToSignIn();
        return;
      }
      if (!beginRes.ok) {
        const body: Partial<Schema<"Error">> = await beginRes
          .json()
          .catch(() => ({}));
        throw new Error(body.error || "could not start passkey registration");
      }
      const options = await beginRes.json();
      const publicKey = prepareCreationOptions(options);
      const credential = (await navigator.credentials.create({
        publicKey,
      })) as PublicKeyCredential;
      const credentialJSON = creationCredentialToJSON(credential);

      const finishRes = await fetch(
        `/api/v1/auth/credentials/finish?label=${encodeURIComponent(label)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(credentialJSON),
        },
      );
      if (!finishRes.ok) {
        const body: Partial<Schema<"Error">> = await finishRes
          .json()
          .catch(() => ({}));
        if (finishRes.status === 400 && body.field === "label" && body.error) {
          passkeyLabelError = body.error;
          passkeyStatus = "";
          passkeyStatusKind = "";
          return;
        }
        throw new Error(body.error || "passkey registration failed");
      }

      passkeyLabel = "";
      passkeyStatus = `Added "${label}".`;
      passkeyStatusKind = "ok";
      await loadPasskeys();
    } catch (err) {
      passkeyStatus = (err as Error).message || "Could not add passkey.";
      passkeyStatusKind = "error";
    } finally {
      passkeyBusy = false;
    }
  }

  // Renaming happens in place in the list: one row at a time is in edit mode.
  const PASSKEY_NAME_MAX = 64;
  let renamingId = $state("");
  let renameDraft = $state("");
  let renameError = $state("");
  let renameBusy = $state(false);

  // What a row calls a passkey: its name, or when it was added if it never
  // had one.
  function passkeyName(key: Passkey): string {
    return key.label.trim() || `Passkey added ${formatDate(key.createdAt)}`;
  }

  // Focus goes back to the row's Rename button, which is a new element once
  // the editor closes.
  async function focusRenameButton(id: string) {
    await tick();
    document
      .querySelector<HTMLElement>(
        `[data-rename-passkey-id="${CSS.escape(id)}"]`,
      )
      ?.focus();
  }

  function startRename(key: Passkey) {
    renamingId = key.id;
    renameDraft = key.label.trim();
    renameError = "";
    passkeyStatus = "";
    passkeyStatusKind = "";
    void tick().then(() =>
      document
        .querySelector<HTMLInputElement>(
          `[data-rename-input-id="${CSS.escape(key.id)}"]`,
        )
        ?.select(),
    );
  }

  function cancelRename() {
    const id = renamingId;
    renamingId = "";
    renameError = "";
    void focusRenameButton(id);
  }

  async function submitRename(e: SubmitEvent) {
    e.preventDefault();
    const id = renamingId;
    const name = renameDraft.trim();
    if (!name) {
      renameError = "Give the passkey a name.";
      return;
    }
    // Counted in characters, so the field has no maxlength (that counts
    // UTF-16 units and would cut 64 emoji short).
    if ([...name].length > PASSKEY_NAME_MAX) {
      renameError = `The name can be at most ${PASSKEY_NAME_MAX} characters.`;
      return;
    }
    renameBusy = true;
    renameError = "";
    try {
      const res = await fetch(
        `/api/v1/auth/credentials/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            label: name,
          } satisfies Schema<"RenameCredentialRequest">),
        },
      );
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) {
        const body: Partial<Schema<"Error">> = await res
          .json()
          .catch(() => ({}));
        throw new Error(
          res.status === 404
            ? "That passkey no longer exists."
            : body.error || "Could not rename the passkey.",
        );
      }
      const saved: Passkey = await res.json();
      passkeys = passkeys.map((k) => (k.id === saved.id ? saved : k));
      renamingId = "";
      passkeyStatus = `Renamed to "${saved.label}".`;
      passkeyStatusKind = "ok";
      void focusRenameButton(id);
    } catch (err) {
      renameError = (err as Error).message || "Could not rename the passkey.";
    } finally {
      renameBusy = false;
    }
  }

  // The last passkey stays while a forge session is using the page (it has to
  // be signed in with it first), or while it is the only way back in.
  const forgeLocked = $derived(
    session.kind === "forge" && passkeys.length === 1,
  );
  const removeLockedReason = $derived.by(() => {
    if (forgeLocked)
      return session.signedInWith
        ? `You signed in with ${session.signedInWith}. To remove your last passkey, sign in with it first.`
        : "To remove your last passkey, sign in with it first.";
    return passkeys.length === 1 ? onlyWayReason : "";
  });
  const removePasskeyLocked = $derived(removeLockedReason !== "");
  // With none, how the owner gets in is worth saying.
  const emptyText = $derived(
    session.kind === "forge" && session.signedInWith
      ? `No passkeys. You sign in with ${session.signedInWith}.`
      : "No passkeys yet.",
  );

  async function removePasskey(id: string) {
    if (removePasskeyLocked) return;
    passkeyStatus = "Removing…";
    passkeyStatusKind = "";
    try {
      const res = await fetch(
        `/api/v1/auth/credentials/${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          headers: { Accept: "application/json" },
        },
      );
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) {
        const body: Partial<Schema<"Error">> = await res
          .json()
          .catch(() => ({}));
        throw new Error(body.error || "could not remove passkey");
      }
      passkeyStatus = "Removed.";
      passkeyStatusKind = "ok";
      await loadPasskeys();
    } catch (err) {
      passkeyStatus = (err as Error).message || "Could not remove passkey.";
      passkeyStatusKind = "error";
    }
  }

  onMount(() => {
    loadPasskeys().catch((err) => {
      passkeysFailed = true;
      passkeyStatus = err.message || "Could not load passkeys.";
      passkeyStatusKind = "error";
    });
  });
</script>

<div class="card" id="passkeys" aria-busy={reading ? "true" : undefined}>
  <h2>Passkeys</h2>
  <p class="hint">
    Every passkey that can sign in to this account &mdash; add one per device
    (e.g. a laptop and a security key) so losing access to any single one
    doesn't lock you out. Passkeys are optional while a linked account can sign
    you in.
  </p>
  <form id="passkey-form" class="entry-form" onsubmit={submitAddPasskey}>
    <label for="passkey-label" class="sr-only">
      Name for the new passkey
    </label>
    <input
      id="passkey-label"
      type="text"
      autocomplete="off"
      placeholder="name, e.g. MacBook"
      required
      aria-invalid={passkeyLabelError ? "true" : undefined}
      aria-describedby={passkeyLabelError ? "passkey-label-error" : undefined}
      bind:value={passkeyLabel}
      oninput={() => (passkeyLabelError = "")}
    />
    <button
      type="submit"
      class="btn btn-primary"
      disabled={passkeyBusy}
      aria-disabled={addPasskeyLocked ? "true" : undefined}
      aria-describedby={addPasskeyLocked ? "passkey-add-locked" : undefined}
    >
      {passkeyBusy ? "Waiting for your passkey…" : "Add passkey"}
    </button>
  </form>
  {#if addPasskeyLocked}
    <p class="hint" id="passkey-add-locked">{PASSKEY_REQUIRED}</p>
  {/if}
  {#if passkeyLabelError}
    <p class="status error" id="passkey-label-error" role="alert">
      {passkeyLabelError}
    </p>
  {/if}
  {#if reading}
    <LoadingRows message="Loading passkeys…" />
  {/if}
  <ul class="entry-list" id="passkey-list">
    {#each passkeys as key (key.id)}
      <li>
        {#if renamingId === key.id}
          <form class="rename-form" onsubmit={submitRename}>
            <label for="rename-{key.id}">
              New name for {passkeyName(key)}
            </label>
            <div class="rename-row">
              <input
                id="rename-{key.id}"
                type="text"
                autocomplete="off"
                data-rename-input-id={key.id}
                aria-invalid={renameError ? "true" : undefined}
                aria-describedby={renameError
                  ? `rename-error-${key.id}`
                  : undefined}
                bind:value={renameDraft}
                oninput={() => (renameError = "")}
                onkeydown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelRename();
                  }
                }}
              />
              <button type="submit" class="btn-small" disabled={renameBusy}>
                Save
              </button>
              <button type="button" class="btn-small" onclick={cancelRename}>
                Cancel
              </button>
            </div>
            <p class="status error" id="rename-error-{key.id}" role="alert">
              {renameError}
            </p>
          </form>
        {:else}
          <span>
            {passkeyName(key)}<br />
            <span class="api-token-meta">
              Created <time datetime={key.createdAt}>
                {formatDate(key.createdAt)}
              </time>
            </span>
          </span>
          <span class="entry-actions">
            <button
              class="btn-small"
              type="button"
              data-rename-passkey-id={key.id}
              aria-label="Rename {passkeyName(key)}"
              onclick={() => startRename(key)}
            >
              Rename
            </button>
            <button
              class="btn-remove"
              type="button"
              data-passkey-id={key.id}
              aria-disabled={removePasskeyLocked ? "true" : undefined}
              aria-describedby={removePasskeyLocked
                ? "passkey-remove-locked"
                : undefined}
              onclick={() => removePasskey(key.id)}
            >
              Remove
            </button>
          </span>
        {/if}
      </li>
    {/each}
  </ul>
  {#if removePasskeyLocked}
    <p class="locked-reason" id="passkey-remove-locked">{removeLockedReason}</p>
  {/if}
  <p
    class="empty-state"
    id="passkey-empty"
    hidden={!passkeysLoaded || passkeys.length > 0}
  >
    {emptyText}
  </p>
  <p
    class={`status${passkeyStatusKind ? ` ${passkeyStatusKind}` : ""}`}
    id="passkey-status"
    role="status"
    aria-live="polite"
  >
    {passkeyStatus}
  </p>
</div>

<style>
  .entry-actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }
  .rename-form {
    flex: 1;
  }
  .rename-form label {
    display: block;
    font-size: 0.78125rem;
    color: var(--ink-2);
    margin-bottom: 4px;
  }
  .rename-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .rename-row input {
    flex: 1;
    min-width: 140px;
    font-family: inherit;
    font-size: 0.84375rem;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid var(--control-border);
    background: var(--surface-sunken);
    color: var(--ink);
  }
</style>
