<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { Schema } from "../../data/api.js";
  import { goToSignIn } from "../../data/sign-in.js";
  import { reserveButtons } from "../../reserve-buttons.js";
  import { PASSKEY_REQUIRED, session } from "../../session-state.svelte.js";
  import { formatDate } from "../../time.svelte.js";
  import {
    creationCredentialToJSON,
    prepareCreationOptions,
  } from "./webauthn.js";

  type ApiToken = Schema<"APIToken">;
  type Passkey = Schema<"Credential">;

  function escapeHTML(s: string): string {
    return s;
  }

  function copyToClipboard(
    value: string,
    onResult: (message: string, kind: "ok" | "error") => void,
    copied = "Copied.",
    failed = "Could not copy — select and copy the URL by hand.",
  ) {
    navigator.clipboard
      .writeText(value)
      .then(() => onResult(copied, "ok"))
      .catch(() => onResult(failed, "error"));
  }

  // ---- passkeys ----
  let passkeys = $state<Passkey[]>([]);
  let passkeyLabel = $state("");
  let passkeyLabelError = $state("");
  let passkeyBusy = $state(false);
  let passkeyStatus = $state("");
  let passkeyStatusKind = $state<"" | "error" | "ok">("");
  let passkeysLoaded = $state(false);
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

  // A forge session may not take away the last passkey: it has to be signed in
  // with it first.
  const removePasskeyLocked = $derived(
    session.kind === "forge" && passkeys.length === 1,
  );
  const removeLockedReason = $derived(
    session.signedInWith
      ? `You signed in with ${session.signedInWith}. To remove your last passkey, sign in with it first.`
      : "To remove your last passkey, sign in with it first.",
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

  // ---- API tokens ----
  let apiTokens = $state<ApiToken[]>([]);
  let tokenLabel = $state("");
  let tokenRevealValue = $state("");
  let tokenRevealVisible = $state(false);
  let tokenStatus = $state("");
  let tokenStatusKind = $state<"" | "error" | "ok">("");

  // Mandatory, no "never expires" option (#356) — 30 days pre-selected,
  // matching the fine-grained token UI this account's users are
  // already used to. "custom" reveals a plain date input, capped by its
  // own min/max below rather than letting the picker offer a date the
  // backend would just reject.
  const TOKEN_EXPIRY_PRESET_DAYS = ["7", "30", "60", "90"] as const;
  let tokenExpiryPreset = $state<
    (typeof TOKEN_EXPIRY_PRESET_DAYS)[number] | "custom"
  >("30");
  let tokenExpiryCustomDate = $state("");

  function dateOnly(d: Date): string {
    return d.toISOString().slice(0, 10);
  }
  // Tomorrow, not today: expiresAt must be strictly in the future, and a
  // custom date resolves to the end of that day below — picking "today"
  // would round-trip to a moment already in the past by the time the
  // request reaches the server.
  const tokenExpiryMinDate = dateOnly(
    new Date(Date.now() + 24 * 60 * 60 * 1000),
  );
  const tokenExpiryMaxDate = dateOnly(
    new Date(Date.now() + 366 * 24 * 60 * 60 * 1000),
  );

  // null when a custom date is required but not chosen yet — the
  // caller's own signal to refuse submitting rather than sending an
  // empty/invalid expiresAt the backend would 400 on anyway.
  function computeTokenExpiresAt(): string | null {
    if (tokenExpiryPreset === "custom") {
      if (!tokenExpiryCustomDate) return null;
      return new Date(`${tokenExpiryCustomDate}T23:59:59`).toISOString();
    }
    const days = Number(tokenExpiryPreset);
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }

  function loadTokens(): Promise<void> {
    return fetch("/api/v1/tokens", { headers: { Accept: "application/json" } })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          return null;
        }
        return res.ok
          ? res.json()
          : Promise.reject(
              new Error(`could not load api tokens (${res.status})`),
            );
      })
      .then((tokens: ApiToken[] | null) => {
        if (!tokens) return;
        apiTokens = tokens;
      });
  }

  async function submitGenerateToken(e: SubmitEvent) {
    e.preventDefault();
    const label = tokenLabel.trim();
    if (!label) return;
    const expiresAt = computeTokenExpiresAt();
    if (!expiresAt) {
      tokenStatus = "Pick a custom expiration date.";
      tokenStatusKind = "error";
      return;
    }

    tokenStatus = "Generating…";
    tokenStatusKind = "";
    try {
      const res = await fetch("/api/v1/tokens", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          label,
          expiresAt,
        } satisfies Schema<"APITokenCreateRequest">),
      });
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) {
        const data: Partial<Schema<"Error">> = await res.json();
        throw new Error(data.error || "could not generate token");
      }
      const created: Schema<"APITokenCreateResponse"> = await res.json();
      tokenLabel = "";
      tokenRevealValue = created.token;
      tokenRevealVisible = true;
      tokenStatus = `Generated "${created.label}".`;
      tokenStatusKind = "ok";
      await loadTokens();
    } catch (err) {
      tokenStatus = (err as Error).message || "Could not generate token.";
      tokenStatusKind = "error";
    }
  }

  async function revokeToken(id: string) {
    tokenStatus = "Revoking…";
    tokenStatusKind = "";
    try {
      const res = await fetch(`/api/v1/tokens/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) throw new Error("could not revoke token");
      tokenStatus = "Revoked.";
      tokenStatusKind = "ok";
      await loadTokens();
    } catch (err) {
      tokenStatus = (err as Error).message || "Could not revoke token.";
      tokenStatusKind = "error";
    }
  }

  // The MCP endpoint lives on the origin the page is open on, so staging and
  // production each show their own. Set after mount: there is no window while
  // the page is prerendered.
  // Until then, and in the prerendered page, a placeholder host stands in.
  let mcpUrl = $state("https://<your-dashboard-host>/api/v1/mcp");
  let mcpCopyStatus = $state("");
  let mcpCopyStatusKind = $state<"" | "error" | "ok">("");

  function copyMcpUrl() {
    copyToClipboard(mcpUrl, (message, kind) => {
      mcpCopyStatus = message;
      mcpCopyStatusKind = kind;
    });
  }

  function copyTokenReveal(value: string) {
    copyToClipboard(value, (message, kind) => {
      tokenStatus = message;
      tokenStatusKind = kind;
    });
  }

  // One source for the permanent example and the one-time copy. Double quotes
  // and a single line read the same in bash, zsh, fish and PowerShell.
  function claudeCommand(token: string): string {
    return `claude mcp add -s user --transport http forge-dashboard ${mcpUrl} --header "Authorization: Bearer ${token}"`;
  }

  // Built at click time, so the token is kept nowhere but the box itself.
  function copyClaudeCommand() {
    copyToClipboard(
      claudeCommand(tokenRevealValue),
      (message, kind) => {
        tokenStatus = message;
        tokenStatusKind = kind;
      },
      "Copied command.",
      "Could not copy — copy the token and add it to the command below by hand.",
    );
  }

  onMount(() => {
    mcpUrl = `${window.location.origin}/api/v1/mcp`;
    loadTokens().catch((err) => {
      tokenStatus = err.message || "Could not load API tokens.";
      tokenStatusKind = "error";
    });

    loadPasskeys().catch((err) => {
      passkeyStatus = err.message || "Could not load passkeys.";
      passkeyStatusKind = "error";
    });
  });
</script>

<div class="card" id="passkeys">
  <h2>Passkeys</h2>
  <p class="hint">
    Every passkey that can sign in to this account &mdash; add one per device
    (e.g. a laptop and a security key) so losing access to any single one
    doesn't lock you out.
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
    <p class="hint" id="passkey-remove-locked">{removeLockedReason}</p>
  {/if}
  <p class="empty-state" id="passkey-empty" hidden={passkeys.length > 0}>
    No passkeys yet.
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

<div class="card" id="api-tokens">
  <h2>API tokens</h2>
  <p class="hint">
    A Bearer credential a script can use instead of a browser's passkey session
    &mdash; <code>Authorization: Bearer &lt;token&gt;</code> against any endpoint
    this dashboard itself calls.
  </p>
  <form id="token-form" class="entry-form" onsubmit={submitGenerateToken}>
    <label for="token-label" class="sr-only"> Label for the new token </label>
    <input
      id="token-label"
      type="text"
      autocomplete="off"
      placeholder="label, e.g. laptop"
      required
      bind:value={tokenLabel}
    />
    <label for="token-expiry-preset" class="sr-only">Expiration</label>
    <select id="token-expiry-preset" bind:value={tokenExpiryPreset}>
      {#each TOKEN_EXPIRY_PRESET_DAYS as days (days)}
        <option value={days}>{days} days</option>
      {/each}
      <option value="custom">Custom date&hellip;</option>
    </select>
    {#if tokenExpiryPreset === "custom"}
      <label for="token-expiry-custom-date" class="sr-only">
        Custom expiration date
      </label>
      <input
        id="token-expiry-custom-date"
        type="date"
        required
        min={tokenExpiryMinDate}
        max={tokenExpiryMaxDate}
        bind:value={tokenExpiryCustomDate}
      />
    {/if}
    <button type="submit" class="btn btn-primary">Generate</button>
  </form>
  <div class="field" id="token-reveal-field" hidden={!tokenRevealVisible}>
    <label for="token-reveal-value"> New token &mdash; copy it now </label>
    <div class="token-reveal-row">
      <div class="token-input" use:reserveButtons>
        <input
          id="token-reveal-value"
          type="text"
          readonly
          value={tokenRevealValue}
        />
        <button
          type="button"
          class="token-copy-button"
          data-copy-target="token-reveal-value"
          onclick={() => copyTokenReveal(tokenRevealValue)}
        >
          Copy token
        </button>
      </div>
      <button
        type="button"
        class="token-command-button"
        onclick={copyClaudeCommand}
      >
        Copy command with token
      </button>
    </div>
    <p class="field-hint">
      Shown once. It won't be shown again &mdash; losing it means generating a
      new one.
    </p>
    <p class="field-hint">
      The command will stay in your shell history, and you can revoke the token
      here if it leaks.
    </p>
  </div>
  <ul class="entry-list" id="api-token-list">
    {#each apiTokens as tok (tok.id)}
      <li>
        <span>
          {escapeHTML(tok.label)}<br />
          <span class="api-token-meta">
            Created <time datetime={tok.createdAt}>
              {formatDate(tok.createdAt)}
            </time>
            &middot; Expires
            <time datetime={tok.expiresAt}>
              {formatDate(tok.expiresAt)}
            </time>
            &middot; Last used {#if tok.lastUsedAt}<time
                datetime={tok.lastUsedAt}
              >
                {formatDate(tok.lastUsedAt)}
              </time>{:else}never used{/if}
          </span>
        </span>
        <button
          class="btn-remove"
          type="button"
          data-token-id={tok.id}
          onclick={() => revokeToken(tok.id)}
        >
          Revoke
        </button>
      </li>
    {/each}
  </ul>
  <p class="empty-state" id="api-token-empty" hidden={apiTokens.length > 0}>
    No API tokens yet.
  </p>
  <fieldset class="mcp-help">
    <legend>Use with an AI client</legend>
    <p>
      The MCP endpoint lets an AI client read your pull requests with an API
      token. Generate a token above, then add this address to your client.
    </p>
    <div class="field">
      <label for="mcp-url">MCP endpoint address</label>
      <div class="token-input" use:reserveButtons>
        <input id="mcp-url" type="text" readonly value={mcpUrl} />
        <button type="button" class="token-copy-button" onclick={copyMcpUrl}>
          Copy MCP URL
        </button>
      </div>
      <p
        class={`status${mcpCopyStatusKind ? ` ${mcpCopyStatusKind}` : ""}`}
        id="mcp-copy-status"
        role="status"
        aria-live="polite"
      >
        {mcpCopyStatus}
      </p>
    </div>
    <p>
      The client sends the token as a header on every request:
      <code>Authorization: Bearer &lt;token&gt;</code>. Paste your own token
      where the steps say <code>&lt;token&gt;</code>. It is never shown here.
    </p>
    <ul>
      <li>
        Claude Code: run
        <pre>{claudeCommand("<token>")}</pre>
      </li>
      <li>
        Claude (claude.ai and Claude Desktop): open Customize, then Connectors,
        then Add custom connector. Paste the address, choose "No sign in" and
        put the header under "Request headers". Free plans allow one custom
        connector. On Team and Enterprise plans only an Owner can add one, under
        Organization settings, then Connectors.
      </li>
    </ul>
    <p>
      Steps for other clients and the list of tools are in the
      <a href="/help/connect-an-ai-client"> accounts docs </a>.
    </p>
  </fieldset>
  <p
    class={`status${tokenStatusKind ? ` ${tokenStatusKind}` : ""}`}
    id="token-status"
    role="status"
    aria-live="polite"
  >
    {tokenStatus}
  </p>
</div>

<style>
  .entry-form {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 14px;
  }
  .entry-form input {
    flex: 1;
    min-width: 140px;
    font-family: inherit;
    font-size: 0.84375rem;
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid var(--control-border);
    background: var(--surface-sunken);
    color: var(--ink);
  }
  /* #token-form's own expiry preset -- not part of the label/date
     input's flex:1 group above, or it'd grow to match their width on
     a wide viewport for no reason; a fixed intrinsic width instead,
     same as any other <select> elsewhere in this file. */
  #token-form select {
    font-family: inherit;
    font-size: 0.84375rem;
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid var(--control-border);
    background: var(--surface-sunken);
    color: var(--ink);
  }
  .entry-form input[aria-invalid="true"] {
    border-color: var(--critical);
  }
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
  /* The command button sits beside the field, and under it on a phone. */
  .token-reveal-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .token-reveal-row .token-input {
    flex: 1 1 18rem;
    min-width: 0;
  }
  .token-copy-button {
    position: absolute;
    right: 5px;
    top: 50%;
    transform: translateY(-50%);
  }
  .token-copy-button,
  .token-command-button {
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    padding: 5px 9px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--surface);
    color: var(--ink-2);
    cursor: pointer;
  }
  @media (width <= 760px) {
    .token-command-button {
      min-height: var(--tap);
    }
  }
  .token-copy-button:hover,
  .token-command-button:hover {
    color: var(--ink);
  }
  .token-copy-button:focus-visible,
  .token-command-button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .api-token-meta {
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  .mcp-help {
    margin: 16px 0 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .mcp-help legend {
    padding: 0;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink);
    margin-bottom: 4px;
  }
  /* :where() keeps these at (0, 1, 1), so the copy status paragraph in here
     still takes .status.error's and .status.ok's colours. */
  :where(.mcp-help) p,
  :where(.mcp-help) li {
    font-size: 0.8125rem;
    color: var(--ink-3);
    line-height: 1.5;
  }
  .mcp-help ul {
    margin: 0 0 12px;
    padding-left: 20px;
  }
  .mcp-help pre {
    margin: 4px 0 12px;
    padding: 8px 10px;
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.75rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--ink);
    background: var(--surface-sunken);
    border: 1px solid var(--control-border);
    border-radius: 6px;
  }
</style>
