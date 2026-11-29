<script lang="ts">
  // How to create the OAuth app a Forgejo sign-in needs, with the values to
  // copy into it.
  let {
    appsUrl,
    redirectUri,
    scopes,
    hint,
  }: {
    // "" until the instance address is a usable one.
    appsUrl: string;
    redirectUri: string;
    scopes: string[];
    // What stands where the link will, until there is one.
    hint: string;
  } = $props();

  let copied = $state<"" | "yes" | "failed">("");
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy() {
    try {
      await navigator.clipboard.writeText(redirectUri);
      copied = "yes";
    } catch {
      copied = "failed";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (copied = ""), 4000);
  }
</script>

<p>In Forgejo, open Settings, Applications and create an OAuth2 application.</p>
{#if appsUrl}
  <p>
    <a
      class="apps-link"
      href={appsUrl}
      target="_blank"
      rel="external noopener noreferrer"
    >
      Create the app on your Forgejo (opens in a new tab)
    </a>
  </p>
{:else}
  <p class="hint">{hint}</p>
{/if}
<ul>
  <li>
    Redirect URI:
    <span class="copy-box">
      <code>{redirectUri}</code>
      <button type="button" class="btn btn-secondary btn-small" onclick={copy}>
        Copy redirect URI
      </button>
    </span>
    <span class="copied" role="status">
      {#if copied === "yes"}Copied{:else if copied === "failed"}Could not copy.
        Select the address and copy it by hand.{/if}
    </span>
  </li>
  <li>Leave Confidential client unticked.</li>
  <li>
    Permissions requested:
    <code>{scopes.join(" ")}</code>
  </li>
  <li>
    If Forgejo says the redirect does not match, the address above has to be
    copied exactly, with no trailing slash added or dropped.
  </li>
</ul>

<style>
  .copy-box {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    padding: 6px 8px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--surface-sunken);
  }
  .copy-box code {
    background: none;
    padding: 0;
    overflow-wrap: anywhere;
  }
  .copied {
    margin-left: 8px;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--good);
  }
  @media (width <= 760px) {
    .apps-link {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
