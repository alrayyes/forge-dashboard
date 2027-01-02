<script lang="ts">
  import { onMount } from "svelte";
  import { page } from "$app/state";
  import { setAppVersion } from "#lib/data/app-version.js";
  import type { Schema } from "#lib/data/api.js";
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import { currentFooterLink, FOOTER_PAGES } from "#lib/shell/footer-links.js";

  // The footer every page shares. The version fetch has three outcomes: it
  // hasn't resolved yet (show nothing), the server is a "dev" build (a plain
  // label, no link), or a released version (a v-prefixed link to the
  // changelog, #786). The links are the same and in the same order on every
  // page; the current page's link keeps its place and carries
  // aria-current="page" instead of vanishing (#1679).
  type VersionState =
    | { kind: "unresolved" }
    | { kind: "dev" }
    | { kind: "released"; version: string };

  let versionState = $state<VersionState>({ kind: "unresolved" });

  // Which footer link is the page you're on: marked aria-current="page",
  // never dropped (#1679).
  const hrefs = Object.fromEntries(FOOTER_PAGES.map((p) => [p.key, p.href]));
  const current = $derived(currentFooterLink(page.url.pathname));

  onMount(() => {
    fetch("/api/version", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Schema<"Version"> | null) => {
        if (!data?.version) return;
        setAppVersion(data.version);
        versionState =
          data.version === "dev"
            ? { kind: "dev" }
            : { kind: "released", version: data.version };
      })
      .catch(() => {
        /* a transient failure here isn't worth showing anything for */
      });
  });
</script>

<footer>
  <a
    href="https://github.com/alrayyes/forge-dashboard"
    target="_blank"
    rel="noopener noreferrer"
    class="github-link"
  >
    <!-- Simple Icons' GitHub mark (CC0), vendored; the label names the link. --><svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
      />
    </svg>GitHub{" "}<span class="sr-only">
      {"(opens in a new tab)"}
    </span><ExternalLinkIcon />
  </a>
  <span id="footer-version">
    {#if versionState.kind === "dev"}&#183;&nbsp;dev build{:else if versionState.kind === "released"}&#183;&nbsp;<a
        class="mono"
        href={hrefs.changelog}
        aria-current={current === "changelog" ? "page" : undefined}
      >
        v{versionState.version}
      </a>{/if}
  </span>{" "}<span class="footer-pair">
    &#183;&nbsp;<a
      href={hrefs.help}
      aria-current={current === "help" ? "page" : undefined}
    >
      Help
    </a>
  </span>{" "}<span class="footer-pair">
    &#183;&nbsp;<a
      href={hrefs.disclaimer}
      aria-current={current === "disclaimer" ? "page" : undefined}
    >
      Disclaimer
    </a>
  </span>{" "}<span class="footer-pair">
    &#183;&nbsp;<a
      href={hrefs.privacy}
      aria-current={current === "privacy" ? "page" : undefined}
    >
      Privacy
    </a>
  </span>
</footer>

<style>
  .github-link {
    display: inline-flex;
    align-items: center;
    gap: 0.25em;
    vertical-align: middle;
  }
  /* The row's own gap already spaces the new-tab mark. */
  .github-link :global(.external-icon) {
    margin-left: 0;
  }
</style>
