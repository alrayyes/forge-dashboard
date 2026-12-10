<script lang="ts">
  import LegalBackLink from "#lib/LegalBackLink.svelte";
</script>

<svelte:head>
  <title>Disclaimer — Forge Board</title>
  <meta
    name="description"
    content="What Forge Board is, that it comes with no warranty, and the third-party services it relies on."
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
    .legal-body a {
      color: var(--accent);
    }
  </style>
</svelte:head>

<div class="legal-wrap">
  <LegalBackLink />
  <div class="legal-header">
    <h1>Disclaimer</h1>
  </div>

  <div class="legal-body">
    <h2>No warranty</h2>
    <p>
      forge-dashboard is free software, licensed under the
      <a
        href="https://github.com/alrayyes/forge-dashboard/blob/main/LICENSE"
        target="_blank"
        rel="noopener noreferrer"
      >
        AGPL-3.0
      </a>. Like every GPL-family licence, it's provided as-is, with no warranty
      of any kind — no guarantee it's fit for a particular purpose, or that it's
      free of bugs. Read the licence for the exact terms; this page doesn't
      restate or reinterpret them.
    </p>

    <h2>What this is</h2>
    <p>
      A dashboard over repositories you already have access to on GitHub and/or
      a Forgejo instance. When you press a button it can merge, update a branch,
      rebase or recreate a bot pull request, rerun or cancel a run, turn on
      auto-merge, close, reopen or comment. It also acts on its own: after a
      refresh it creates and edits its webhooks on repositories your token can
      administer. Auto-merge, auto-update and rebase bots, once you turn them
      on, carry on until you turn them off. Running your own instance means
      you're the one responsible for the credentials you give it and the host
      you run it on.
    </p>

    <h2>Third-party services</h2>
    <p>
      This app's own pages make no third-party request: the fonts, scripts and
      styles all come from the app itself. See the
      <a href="/privacy.html">Privacy</a> page for what does or doesn't leave this
      app's own backend.
    </p>
  </div>
</div>
