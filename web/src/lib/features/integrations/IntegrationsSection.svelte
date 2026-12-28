<script lang="ts">
  import { fromAction } from "svelte/attachments";
  import { onMount } from "svelte";
  import LoadingRows from "#lib/LoadingRows.svelte";
  import type { Schema } from "../../data/api.js";
  import { goToSignIn } from "../../data/sign-in.js";
  import { reserveButtons } from "../../reserve-buttons.js";
  import { formatDate } from "../../time.svelte.js";

  type ApiToken = Schema<"APIToken">;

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

  // ---- API tokens ----
  let apiTokens = $state<ApiToken[]>([]);
  let tokensLoaded = $state(false);
  let tokensFailed = $state(false);
  const readingTokens = $derived(!tokensLoaded && !tokensFailed);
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
        tokensLoaded = true;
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
      tokensFailed = true;
      tokenStatus = err.message || "Could not load API tokens.";
      tokenStatusKind = "error";
    });
  });
</script>

<div
  class="card"
  id="api-tokens"
  aria-busy={readingTokens ? "true" : undefined}
>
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
      <div class="token-input" {@attach fromAction(reserveButtons)}>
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
  {#if readingTokens}
    <LoadingRows message="Loading API tokens…" />
  {/if}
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
  <p
    class="empty-state"
    id="api-token-empty"
    hidden={!tokensLoaded || apiTokens.length > 0}
  >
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
      <div class="token-input" {@attach fromAction(reserveButtons)}>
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
