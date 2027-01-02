<!--
@component
One issue named in the dialog's body: its state, #number and title, as a link
the dialog opens in place. The data-ref attributes are what the dialog's click
handler already reads from a #12 in Markdown, so no new wiring is needed.
-->
<script lang="ts">
  import type { Schema } from "#lib/data/api.js";
  import { blockedByLabel } from "#lib/data/blocked-by.js";
  import { issueRef } from "./sub-issues.js";

  let {
    link,
    forge,
    repo,
    crossedOut = false,
    showBlocked = false,
  }: {
    link: Schema<"IssueLink">;
    forge: string;
    /** The repository of the issue the dialog shows. */
    repo: string;
    crossedOut?: boolean;
    /** A second line saying what blocks it. */
    showBlocked?: boolean;
  } = $props();

  const done = $derived(link.state !== "open");
</script>

<a
  class="link-row"
  href="/issues.html?issue={forge}/{link.repo}/{link.number}"
  data-ref-repo={link.repo}
  data-ref-number={link.number}
>
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    {#if done}
      <circle cx="8" cy="8" r="6.5" fill="currentColor" />
      <path
        d="M5 8.2l2 2 4-4.4"
        fill="none"
        stroke="var(--surface)"
        stroke-width="1.6"
      />
    {:else}
      <circle
        cx="8"
        cy="8"
        r="6.5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
      />
    {/if}
  </svg>
  <span class="text">
    <span class={["line", { crossed: crossedOut }]}>
      <span class="ref">{issueRef(link, repo)}</span>
      <span class="title">{link.title}</span>
    </span>
    {#if showBlocked && link.blockedBy}
      <span class="blocked">{blockedByLabel(link.blockedBy, repo)}</span>
    {/if}
  </span>
  <span class="sr-only">{done ? ", done" : ", open"}</span>
</a>

<style>
  .link-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-height: var(--tap);
    box-sizing: border-box;
    padding: 10px 8px;
    color: var(--ink);
    text-decoration: none;
    border-radius: var(--radius);
  }
  .link-row:hover {
    background: var(--surface-sunken);
  }
  svg {
    flex: none;
    margin-top: 2px;
    color: var(--good);
  }
  .link-row:not(:has(.crossed)) svg {
    color: var(--ink-2);
  }
  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .line {
    overflow-wrap: anywhere;
  }
  .crossed {
    text-decoration: line-through;
    color: var(--ink-2);
  }
  .ref {
    color: var(--ink-2);
    margin-right: 6px;
  }
  .blocked {
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
