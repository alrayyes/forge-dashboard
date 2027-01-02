<script lang="ts">
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { lastClientError } from "#lib/data/client-error.js";
  import { lastFailedRequestId } from "#lib/data/failed-response.js";
  import { cleanRequestId } from "#lib/data/request-id.js";
  import { dashboardRead } from "#lib/data/dashboard-read.svelte.js";
  import { errorPageFailure } from "#lib/data/failure-facts.js";
  import Footer from "#lib/shell/Footer.svelte";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";

  // The dashboard's own error page (#1175, rules/error-pages.md): what
  // happened in plain words, one sentence that doesn't blame the visitor, a
  // way back, and a short list of the main sections. It shows nothing about
  // the server: no stack trace, path or host. The footer's version is the one
  // thing it shows, and the prerendered pages run no script, so the Go server
  // fills it into the footer slot at startup. Used by +error.svelte for errors
  // the router meets, and prerendered at /404 and /500 so the Go server has
  // finished pages to serve with the real status.
  let { status }: { status: number } = $props();

  // Copy needs script, which the prerendered pages don't run, so it only
  // appears once the page is live. The time is when it appeared (#6937).
  let shownAt = $state<Date>();
  onMount(() => {
    shownAt = new Date();
  });
  // The facts are named one by one, never the page's whole state: its path
  // without the query, and the failed read only if one failed.
  // The exception handleError caught for this page, when it is this status.
  const cause = $derived.by(() => {
    const last = lastClientError();
    return last && last.status === status
      ? { message: last.message, frame: last.frame }
      : undefined;
  });
  // The failed dashboard read's id, else the last 5xx answer the page got from
  // the API (#8174), so a screenshot can be matched to a log line. A page for a
  // 404 names neither.
  const requestId = $derived(
    cleanRequestId(
      dashboardRead.lastError !== null && dashboardRead.lastErrorRequestId
        ? dashboardRead.lastErrorRequestId
        : status >= 500
          ? lastFailedRequestId()
          : undefined,
    ),
  );
  const failure = $derived(
    shownAt &&
      errorPageFailure({
        cause,
        status,
        path: page.url.pathname,
        time: shownAt,
        call:
          dashboardRead.lastError !== null
            ? { status: dashboardRead.lastErrorStatus }
            : undefined,
        requestId,
      }),
  );

  const notFound = $derived(status === 404);
  const headline = $derived(
    notFound ? "Page not found" : "Something went wrong on our side",
  );
  const sentence = $derived(
    notFound
      ? "We couldn't find that page. The address may have changed or been mistyped."
      : "The dashboard hit an unexpected problem. Trying again often works. If it keeps happening, it's ours to fix.",
  );
</script>

<svelte:head>
  <title
    >{notFound ? "Page not found" : "Something went wrong"} — Forge Board</title
  >
  <style>
    .error-wrap {
      max-width: 720px;
      margin: 0 auto;
      padding: 28px 0 64px;
    }
    .error-brand {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      color: inherit;
      text-decoration: none;
      font-weight: 600;
      font-size: 1.1875rem;
      border-radius: 8px;
      margin-bottom: 28px;
    }
    .error-brand:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .error-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 28px 24px;
    }
    .error-status {
      display: inline-block;
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.78125rem;
      font-weight: 600;
      color: var(--ink-2);
      background: var(--neutral-bg);
      border-radius: 4px;
      padding: 2px 8px;
      margin: 0 0 14px;
    }
    .error-card h1 {
      font-size: 1.5rem;
      margin: 0 0 10px;
      letter-spacing: -0.01em;
    }
    .error-card .error-sentence {
      margin: 0 0 22px;
      font-size: 0.90625rem;
      color: var(--ink-2);
      line-height: 1.5;
    }
    .error-card .error-request-id {
      margin: -12px 0 22px;
      font-size: 0.8125rem;
      color: var(--ink-2);
    }
    .error-request-id code {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      overflow-wrap: anywhere;
    }
    .error-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 26px;
    }
    .error-primary,
    .error-secondary {
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      padding: 0 16px;
      border-radius: 8px;
      font-family: inherit;
      font-size: 0.875rem;
      font-weight: 500;
      text-decoration: none;
      cursor: pointer;
    }
    .error-primary {
      background: var(--accent);
      color: var(--accent-ink);
      border: 1px solid transparent;
    }
    .error-primary:hover {
      filter: brightness(1.05);
    }
    .error-secondary {
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--border-strong);
    }
    .error-primary:focus-visible,
    .error-secondary:focus-visible,
    .error-links a:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .error-links h2 {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-2);
      margin: 0 0 8px;
    }
    .error-links ul {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 8px 18px;
    }
    .error-links a {
      display: inline-block;
      padding: 6px 0;
      min-height: 24px;
      min-width: 44px;
      color: var(--accent);
      font-size: 0.875rem;
    }
  </style>
</svelte:head>

<div class="error-wrap">
  <a class="error-brand" href="/" aria-label="Forge Board home">
    <span class="brand-mark" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <circle cx="6" cy="6" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
        <circle cx="6" cy="18" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
        <circle cx="18" cy="12" r="2.4" stroke="#eef1f6" stroke-width="1.6" />
        <path d="M6 8.4V15.6" stroke="#eef1f6" stroke-width="1.6" />
        <path d="M8.2 7.2 15.8 10.8" stroke="#eef1f6" stroke-width="1.6" />
        <path d="M8.2 16.8 15.8 13.2" stroke="#eef1f6" stroke-width="1.6" />
      </svg>
    </span>
    Forge Board
  </a>

  <main class="error-card">
    <p class="error-status">Error {status}</p>
    <h1>{headline}</h1>
    <p class="error-sentence">{sentence}</p>
    {#if requestId}
      <p class="error-request-id">Request ID: <code>{requestId}</code></p>
    {/if}
    <div class="error-actions">
      <a class="error-primary" href="/">Back to Main branches</a>
      {#if !notFound}
        <!-- A link back to this same address ("?" is the page with an empty
             query, so it reloads it): it works without any script, which
             these pages don't run (see the routes' +page.ts). An empty href
             is flagged as invalid. -->
        <a class="error-secondary" href="?">Try again</a>
      {/if}
      {#if failure}
        <LoadFailureActions {failure} copyClass="error-secondary" />
      {/if}
    </div>
    <nav class="error-links" aria-label="Where to go next">
      <h2>Where to go next</h2>
      <ul>
        <li><a href="/pull-requests.html">Pull requests</a></li>
        <li><a href="/releases.html">Releases</a></li>
        <li><a href="/bots.html">Bots</a></li>
        <li><a href="/issues.html">Issues</a></li>
        <li><a href="/insights.html">Insights</a></li>
        <li><a href="/settings.html">Settings</a></li>
      </ul>
    </nav>
  </main>
</div>

<Footer />
