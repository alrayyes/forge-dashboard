<script lang="ts">
  import { fromAction } from "svelte/attachments";
  import { onMount, tick } from "svelte";
  import {
    createNoteRenderer,
    createPlainNotes,
    demoteHeadings,
    limitEntries,
    moreEntriesLabel,
    pickRendered,
  } from "#lib/changelog-notes.js";
  import { readableNotes, scopeChips } from "#lib/changelog-readable.js";
  import {
    readReleases,
    SignedOut,
    withOlder,
    type Release,
  } from "#lib/changelog-feed.js";
  import "#lib/changelog-card.css";
  import { highlightCode } from "#lib/highlight-dom.js";
  import { renderMarkdown } from "#lib/markdown.js";
  import {
    cachedKind,
    projectReferences,
    referenceTitle,
    type ProjectReferences,
  } from "#lib/changelog-references.js";
  import PullRequestDetailsDialog from "#lib/PullRequestDetailsDialog.svelte";
  import { detailsCache, detailsKey } from "#lib/details-cache.js";
  import { onReferenceClick } from "#lib/reference-links.js";
  import { catchItemLinks } from "#lib/in-app-links.js";
  import {
    askedBy,
    createAskLedger,
    markReferences,
    readReferenceStates,
    referenceStateKey,
    type ReferenceAsk,
    type ReferenceStateName,
  } from "#lib/reference-states.js";

  // The releases come from files the build writes (scripts/changelog-json.ts,
  // #813). This page makes no request to GitHub or anyone else.

  let status = $state("Loading…");
  let statusKind = $state<"" | "error">("");
  let releases = $state<Release[]>([]);
  let loaded = $state(false);
  // Every release in the history, of which `releases` may hold only the newest.
  let total = $state(0);
  let olderFailed = $state(false);

  // The newest releases show first and older ones on request: all of them in
  // one list was 3,490 elements and failed Lighthouse's DOM size audit
  // (#1135). Nothing is dropped, only revealed a page at a time.
  const PAGE_SIZE = 20;
  // How long the first cards wait for their notes to render before they show
  // as plain text instead.
  const RENDER_WAIT_MS = 1500;
  let visibleCount = $state(PAGE_SIZE);
  const visible = (list: Release[]) => list.slice(0, visibleCount);
  // One release can roll up hundreds of entries. A card shows the first
  // ENTRY_CAP and offers the rest, so no single release can blow the element
  // budget. The full notes render under their own key once asked for.
  const ENTRY_CAP = 100;
  let expanded = $state<Record<string, boolean>>({});
  // The button goes away once it has been used, so focus moves to the card's
  // notes instead of falling back to the page.
  async function showAll(version: string) {
    expanded[version] = true;
    await tick();
    document.getElementById(`notes-${version}`)?.focus();
  }
  const cards = $derived(
    visible(releases).map((r) => {
      const all = expanded[r.version] === true;
      const { text, hidden } = all
        ? { text: r.notes, hidden: 0 }
        : limitEntries(r.notes, ENTRY_CAP);
      return {
        ...r,
        key: all ? `${r.version}:all` : r.version,
        notes: text,
        hidden,
      };
    }),
  );
  const hiddenCount = $derived(Math.max(0, total - visibleCount));
  const readable = (list: Release[]) =>
    list.map((r) => ({ ...r, notes: readableNotes(r.notes) }));

  // The older releases are read on the first request for them (#8706).
  let readingOlder = $state(false);
  // A quick read passes without a flicker, so the button says so only later.
  let slowOlder = $state(false);
  async function showOlder() {
    const wanted = visibleCount + PAGE_SIZE;
    if (releases.length < Math.min(wanted, total)) {
      if (readingOlder) return;
      readingOlder = true;
      olderFailed = false;
      const slow = setTimeout(() => (slowOlder = true), 200);
      try {
        const older = await readReleases("/changelog-older.json");
        releases = withOlder(releases, readable(older.releases));
        total = releases.length;
      } catch (error) {
        olderFailed = !(error instanceof SignedOut);
        return;
      } finally {
        clearTimeout(slow);
        slowOlder = false;
        readingOlder = false;
      }
    }
    visibleCount = wanted;
  }

  // The notes are release-please's Markdown (a bold scope, links, lists),
  // rendered by the same safe renderer as the pull request dialog: raw HTML
  // stays text, only http(s) and mailto links are links, images are off. A
  // link labelled with a pull request number or a commit hash gets the mono
  // class. Each release is rendered once. The first page of cards waits for its
  // notes to render, up to RENDER_WAIT_MS, so the usual load shows rendered
  // cards from the first paint and nothing moves. If the renderer's chunk is
  // slow or never loads, the cards show the notes as plain text and swap later.
  let rendered = $state<Record<string, string>>({});
  // The project's own repository, read from the releases once they load. With
  // it a `#12` or an item address in a note carries what a click needs to open
  // the item's dialog (#3764); without it the links stay forge links.
  let project: ProjectReferences | null = null;
  const requestNotes = createNoteRenderer(
    (text) =>
      renderMarkdown(text, {
        monoReferences: true,
        ...(project
          ? {
              repoUrl: project.repoUrl,
              references: project,
            }
          : {}),
      }).then((html) => scopeChips(demoteHeadings(html))),
    (version, html) => {
      if (html !== null) rendered[version] = html;
    },
  );

  $effect(() => {
    void requestNotes(cards.map((c) => ({ version: c.key, notes: c.notes })));
  });
  // A render that failed is asked for again a few seconds later, for as long
  // as the page is open.
  $effect(() => () => requestNotes.stop());

  // A number whose item is closed or merged is struck through (#6151). One
  // request asks for every number on the cards drawn that no earlier request
  // asked for, so a long history is never a request for each number. An
  // answer that does not come leaves the numbers plain.
  const refStates = new Map<string, ReferenceStateName>();
  const refLedger = createAskLedger();
  const noteLinks = () => [
    ...document.querySelectorAll<HTMLAnchorElement>(
      ".release-notes a[data-ref-repo][data-ref-number]",
    ),
  ];
  async function askStates(forge: string, asks: ReferenceAsk[]) {
    if (asks.length === 0) return;
    const got = await readReferenceStates(asks);
    refLedger.record(asks, got);
    for (const [key, state] of got) refStates.set(key, state);
    markReferences(noteLinks(), forge, refStates);
  }

  $effect(() => {
    void rendered;
    void cards;
    const forge = project?.forge;
    if (!forge) return;
    void tick().then(async () => {
      markReferences(noteLinks(), forge, refStates);
      await askStates(forge, refLedger.take(askedBy(noteLinks(), forge)));
    });
  });

  // A number that got no answer, or `unknown`, is asked once more after two
  // minutes and when the tab becomes visible again (#7664).
  $effect(() => {
    const forge = project?.forge;
    if (!forge) return;
    const again = () => void askStates(forge, refLedger.retry());
    const onVisible = () => {
      if (document.visibilityState === "visible") again();
    };
    const timer = setTimeout(again, 120_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  });

  // A plain click or tap on a reference opens the item's read-only dialog at
  // once, and the dialog reads the forge itself, so it says when it cannot
  // (#6149). A modified or middle click follows the link to the forge.
  let dialog = $state<PullRequestDetailsDialog>();
  let anchorCount = 0;

  function openReference(event: MouseEvent) {
    onReferenceClick(
      event,
      (found, from) => {
        if (!project) return false;
        openItem(
          { forge: project.forge, repo: found.repo, number: found.number },
          found.url,
          from,
        );
        return true;
      },
      () => `release-ref-${++anchorCount}`,
    );
  }

  function openItem(
    ref: { forge: string; repo: string; number: number },
    url: string,
    from: string,
  ) {
    dialog?.open(
      {
        ...ref,
        subject: "issue",
        title: referenceTitle(
          cachedKind(
            detailsCache.get(detailsKey({ ...ref, subject: "issue" })),
          ),
          ref.number,
        ),
        url,
      },
      from,
    );
  }

  // Any other link to an item of the project's repository opens here (#7205).
  const projectRepo = () =>
    project
      ? [
          {
            forge: project.forge,
            fullName: new URL(project.repoUrl).pathname.slice(1),
            url: project.repoUrl,
          },
        ]
      : [];
  onMount(() =>
    catchItemLinks(projectRepo, ({ forge, repo, number, url }, from) =>
      openItem({ forge, repo, number }, url, from),
    ),
  );

  function isProject(forge: string, repo: string): boolean {
    return (
      forge === project?.forge &&
      !!project.repoUrl.toLowerCase().endsWith(`/${repo.toLowerCase()}`)
    );
  }

  // A reference in the pop-up's own text swaps it for that item (#7205). Only
  // this project's: anything else is followed to the forge.
  function followReference(
    ref: { forge: string; repo: string; number: number },
    triggerId: string,
  ): boolean {
    if (!project || !isProject(ref.forge, ref.repo)) return false;
    void dialog?.close().then(() =>
      dialog?.open(
        {
          forge: ref.forge,
          repo: ref.repo,
          number: ref.number,
          subject: "issue",
          title: referenceTitle(undefined, ref.number),
          url: `${project?.repoUrl}/issues/${ref.number}`,
        },
        triggerId,
      ),
    );
    return true;
  }

  // The plain-text fallback, stripped once per release.
  const plainNotes = createPlainNotes();

  // The changelog's dates are calendar days with no time, read as UTC so a
  // reader west of Greenwich doesn't see the day before.
  function formatDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
  }

  // Holds the first cards back until their notes have rendered, for at most
  // RENDER_WAIT_MS. A failed render ends the wait at once: waiting longer
  // would not help, and the cards show as plain text.
  async function waitForNotes(list: Release[]) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        requestNotes(
          visible(list).map((r) => ({
            version: r.version,
            notes: limitEntries(r.notes, ENTRY_CAP).text,
          })),
        ),
        new Promise((resolve) => {
          timer = setTimeout(resolve, RENDER_WAIT_MS);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  onMount(() => {
    let mounted = true;
    (async () => {
      let list: Release[];
      let count: number;
      let olderProjectRelease: string;
      try {
        const newest = await readReleases("/changelog.json");
        list = readable(newest.releases);
        count = newest.total;
        olderProjectRelease = newest.projectRelease ?? "";
      } catch {
        if (!mounted) return;
        status = "Could not load the changelog.";
        statusKind = "error";
        loaded = true;
        return;
      }
      project =
        [...list.map((r) => r.url), olderProjectRelease]
          .map(projectReferences)
          .find((p) => p !== null) ?? null;
      // The JSON loaded. If the wait fails, the cards still show.
      await waitForNotes(list).catch(() => {});
      if (!mounted) return;
      status = "";
      releases = list;
      total = count;
      loaded = true;
    })();
    return () => {
      mounted = false;
    };
  });
</script>

<svelte:head>
  <title>Release history — Forge Board</title>
  <meta
    name="description"
    content="Every Forge Board release, newest first, with what changed in each."
  />
  <style>
    .changelog-wrap {
      max-width: 720px;
      margin: 0 auto;
      padding: 28px 0 64px;
    }
    .changelog-header {
      margin-bottom: 22px;
    }
    .changelog-header h1 {
      font-size: 1.1875rem;
      margin: 0;
    }
    .status {
      font-size: 0.78125rem;
      min-height: 1.4em;
      margin: 0 0 16px;
    }
    .status.error {
      color: var(--critical);
    }
    .release-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .more-releases {
      display: block;
      margin: 18px auto 0;
      min-height: 44px;
      padding: 0 16px;
      font-family: inherit;
      font-size: 0.8125rem;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      cursor: pointer;
    }
    .older-failed {
      text-align: center;
      margin: 10px 0 0;
    }
    .more-releases:hover {
      background: var(--surface-2, var(--surface));
    }
    .more-releases:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .empty-state {
      font-size: 0.8125rem;
      color: var(--ink-3);
      padding: 8px 0;
    }
  </style>
</svelte:head>

<div class="changelog-wrap">
  <div class="changelog-header">
    <h1>Release history</h1>
  </div>

  <p
    class={`status${statusKind ? ` ${statusKind}` : ""}`}
    id="status"
    role="status"
    aria-live="polite"
  >
    {status}
  </p>

  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <ul class="release-list" id="release-list" onclick={openReference}>
    {#each cards as r (r.version)}
      <li class="release">
        <div class="release-head">
          <h2>
            {#if r.url}<a
                class="mono"
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                v{r.version}<span class="sr-only">
                  (opens on the forge in a new tab)
                </span>
              </a>{:else}<span class="mono">v{r.version}</span>{/if}
          </h2>
          <time class="release-date" datetime={r.date}>
            {formatDate(r.date)}
          </time>
        </div>
        <div
          class="release-notes"
          id={`notes-${r.version}`}
          tabindex="-1"
          {@attach fromAction(highlightCode)}
        >
          {#if pickRendered(rendered, r.key, r.version) !== undefined}
            <!-- nosemgrep: svelte-at-html -- renderMarkdown() output only: markdown-it with raw HTML narrowed to an allow-list and rebuilt as tokens, the image rule off and non-http(s)/mailto links turned to text -->
            {@html pickRendered(rendered, r.key, r.version)}
          {:else}
            <p class="plain-notes">
              {plainNotes({ version: r.key, notes: r.notes })}
            </p>
          {/if}
          {#if r.hidden > 0}
            <button
              type="button"
              class="more-entries"
              onclick={() => showAll(r.version)}
            >
              {moreEntriesLabel(r.hidden)}
            </button>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
  {#if hiddenCount > 0}
    <button
      type="button"
      class="more-releases"
      id="more-releases"
      aria-busy={slowOlder}
      aria-disabled={readingOlder}
      onclick={showOlder}
    >
      {#if slowOlder}
        Loading older releases…
      {:else}
        Show {Math.min(PAGE_SIZE, hiddenCount)} older releases ({hiddenCount} more)
      {/if}
    </button>
  {/if}
  <p class="sr-only" role="status">
    {slowOlder ? "Loading older releases…" : ""}
  </p>
  {#if olderFailed}
    <p class="status error older-failed" role="alert">
      Could not load older releases.
    </p>
  {/if}
  <p
    class="empty-state"
    id="release-empty"
    hidden={!loaded || releases.length > 0}
  >
    No releases published yet.
  </p>
</div>

<PullRequestDetailsDialog
  bind:this={dialog}
  onReference={followReference}
  trackedRepo={(forge, repo) => isProject(forge, repo)}
/>
