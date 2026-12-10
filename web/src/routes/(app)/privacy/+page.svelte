<script lang="ts">
  import LegalBackLink from "#lib/LegalBackLink.svelte";
</script>

<svelte:head>
  <title>Privacy — Forge Board</title>
  <meta
    name="description"
    content="How Forge Board handles sign-in, your forge credentials and webhook credentials."
  />
  <style>
    .legal-wrap {
      max-width: 720px;
      margin: 0 auto;
      padding: 28px 0 64px;
    }
    .legal-header {
      margin-bottom: 22px;
    }
    .legal-header h1 {
      font-size: 1.1875rem;
      margin: 0;
    }
    .legal-body {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 18px 22px 20px;
      font-size: 0.84375rem;
      color: var(--ink-2);
      line-height: 1.6;
    }
    .legal-body h2 {
      font-size: 0.875rem;
      color: var(--ink);
      margin: 18px 0 6px;
    }
    .legal-body h2:first-child {
      margin-top: 0;
    }
    .legal-body p {
      margin: 0 0 10px;
    }
    .legal-body ul {
      margin: 0 0 10px;
      padding-left: 20px;
    }
    .legal-body li {
      margin-bottom: 4px;
    }
    .legal-body a {
      color: var(--accent);
    }
  </style>
</svelte:head>

<div class="legal-wrap">
  <LegalBackLink />
  <div class="legal-header">
    <h1>Privacy</h1>
  </div>

  <div class="legal-body">
    <p>
      This describes what forge-dashboard's own code stores or sends anywhere,
      not the policy of a company running it for you — this repository has no
      hosted instance of its own to describe. If you're using someone else's
      instance, ask them for their own answer to this page's questions.
    </p>

    <h2>Signing in</h2>
    <p>
      Accounts use passkeys (WebAuthn): no password is ever stored or
      transmitted, by this app or to it. A successful sign-in sets one session
      cookie, marked <span class="mono">HttpOnly</span> and
      <span class="mono">SameSite=Lax</span>, and
      <span class="mono">Secure</span> when you reach the app over HTTPS. It's read
      by this app's own backend only, never sent to a third party.
    </p>
    <p>
      For each passkey the server keeps its public key and the name you give it;
      the private key stays on your device. An API token you create is kept only
      as a hash, with its name and when it was made, expires and was last used.
    </p>

    <h2>What your browser keeps</h2>
    <p>
      Besides the session cookie, cookies remember your theme and your filter
      and sort choices; the server keeps a copy of those too. Local storage
      remembers which auto-merges you've already been told about, and session
      storage holds the results of your actions and where to return after
      connecting a forge, until the tab closes.
    </p>

    <h2>Forge credentials</h2>
    <p>
      A GitHub or Forgejo token you save in Settings is encrypted at rest and
      used only to call that forge's own API on your behalf. When you press a
      button it can merge, update a branch, rebase or recreate a bot pull
      request, rerun or cancel a run, turn on auto-merge, close, reopen or
      comment. It's also used without a press: after a refresh the dashboard
      creates and edits its webhooks on repositories the token can administer,
      and auto-merge, auto-update and rebase bots, once you turn them on, carry
      on until you turn them off. The token is never sent anywhere except the
      forge it belongs to.
    </p>
    <p>
      If you sign in to a forge with OAuth, the tokens it grants are encrypted
      at rest. So are the client secret, private key and webhook secret of a
      GitHub App saved in the board.
    </p>

    <h2>Request log</h2>
    <p>
      The server logs the last 10,000 requests it made to your forges: time,
      forge, method, address (which can name a repository), result and rate
      limit.
    </p>

    <h2>Webhook credentials</h2>
    <p>
      The webhook token (identifies you in a webhook URL) and secret (verifies a
      delivery's signature) are stored, but not encrypted at rest, since neither
      is a third-party credential the way a forge token is — see
      <a
        href="https://github.com/alrayyes/forge-dashboard/blob/main/docs/webhooks.md"
        target="_blank"
        rel="noopener noreferrer"
      >
        docs/webhooks.md
      </a>
      for what they're for.
    </p>

    <h2>Third-party services</h2>
    <ul>
      <li>
        Your browser only talks to this dashboard. The fonts and images are
        served by this app itself, so a page makes no request to any other host.
      </li>
      <li>
        The server fetches avatars from Gravatar and Libravatar when a forge
        gives such an address or redirects to one. They receive the avatar hash
        in the address, and the server's IP address and
        <span class="mono">User-Agent</span>. The operator can turn this off.
      </li>
      <li>
        When GitHub can't be reached, the server reads GitHub's public status
        page, which sees the server's IP address and
        <span class="mono">User-Agent</span>.
      </li>
      <li>
        If the operator turns on OSV advisories (off by default), the server
        sends package names and versions from Forgejo lock files to
        <span class="mono">api.osv.dev</span>.
      </li>
      <li>No analytics, tracking, or telemetry of any kind.</li>
    </ul>

    <h2>What's not covered here</h2>
    <p>
      This page is about forge-dashboard's own code. It says nothing about
      GitHub's or Forgejo's own privacy practices for the data this app reads
      from them — that's between you and whichever forge you've connected.
    </p>
  </div>
</div>
