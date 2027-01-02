<!--
@component
What is inside a pull request's status block, on a row and in the details
dialog: an icon and, in words, what the pull request is waiting on or blocked
by (#1375), with what to do next. The box around it, with its classes, is the
caller's: a row's status cell, or the board for the dialog. The slot under the
words holds the button that clears the warning (#1943): the caller's, or one the
board builds and puts there. The rest is drawn once, from plain values.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HelpLink } from "#lib/help/merge-help-link.js";

  import type { NoticeLevel } from "#lib/data/row-notice.js";

  interface Props {
    /** What a locked button is described by: the words, never the button. */
    id: string;
    message: string;
    next?: string | null;
    /** A box the server worded (#8934); none keeps the info icon alone. */
    level?: NoticeLevel | null;
    /** A second fact of a stopped row, on a line of its own. */
    second?: string | null;
    /** What Cancel is described by: the stop's own title and line. */
    stopId?: string;
    /** The server names an action, so room is kept for its button. */
    fix: boolean;
    /** The button, where the caller draws it. */
    button?: Snippet;
    /** The Help heading for this reason. Outside the words `id` names, so a
     * locked button isn't described by a link. */
    help?: HelpLink | null;
  }

  let { id, message, next, level, second, stopId, fix, button, help }: Props =
    $props();

  // Read out ahead of the title, since the icon and colour say it otherwise.
  const PREFIX = { info: "", warning: "Warning: ", error: "Error: " };
  const prefix = $derived(level ? PREFIX[level] : "");
  const SHAPES = {
    info: ["M12 16v-4M12 8h.01"],
    warning: ["M12 9v4M12 17h.01"],
    error: ["m15 9-6 6M9 9l6 6"],
  };
  const shape = $derived(level ?? "info");
  const TRIANGLE =
    "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z";
</script>

<!-- No whitespace between the nodes: the board reads the block's text.
     Prettier would add some, and each ignore covers one node. -->
{#snippet words()}<span class="status-area-message">
    {#if prefix}<span class="sr-only">{prefix}</span>{/if}{message}
  </span>{#if next}<span class="status-area-next">{next}</span>{/if}{/snippet}
<!-- prettier-ignore -->
<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-level={level ?? undefined}>{#if shape === "warning"}<path d={TRIANGLE} />{:else}<circle cx="12" cy="12" r="10" />{/if}<path d={SHAPES[shape][0]} /></svg><!-- prettier-ignore
--><span class="status-area-text" {id}
  >{#if stopId}<span class="status-area-fact" id={stopId}>{@render words()}</span
    >{:else}{@render words()}{/if}{#if second}<span class="status-area-second"
      >{second}</span
    >{/if}{#if fix}{#if button}<span
        class="status-area-fix">{@render button()}</span>{:else}<span
        class="status-area-fix"></span>{/if}{/if}</span
>{#if help}<a class="status-area-help" href={help.href}>{help.label}</a>{/if}

<style>
  /* The look of what is inside. The box, which the dialog's plain closed and
     failure lines share, and where it sits stay in the global stylesheet,
     where a later rule of the same specificity has to win over it. */

  /* No :where() to scope by: an icon in the board's button is dressed too. */
  :global(.status-area svg) {
    flex: none;
    margin-top: 2px;
  }
  :global(.status-area-text):where(*) {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  /* The levels (#8934): shape and colour both, so neither alone carries it. */
  :global(.status-area:has(> svg[data-level="warning"])) {
    background: var(--warning-bg);
  }
  :global(.status-area > svg[data-level="warning"]) {
    color: var(--warning);
  }
  :global(.status-area:has(> svg[data-level="error"])) {
    background: var(--critical-bg);
  }
  :global(.status-area > svg[data-level="error"]) {
    color: var(--critical);
  }
  :global(.status-area-fact):where(*) {
    display: flex;
    flex-direction: column;
  }
  :global(.status-area-message):where(*) {
    color: var(--ink);
    font-weight: 500;
  }
  /* A Help link is as long as the reason it names (#8732): it takes the next
     line before it squeezes the words, and wraps there if it has to. */
  :global(.status-area:has(> .status-area-help)) {
    flex-wrap: wrap;
  }
  :global(.status-area:has(> .status-area-help) > .status-area-text) {
    flex: 1 1 16ch;
  }
  :global(.status-area-help):where(*) {
    flex: 0 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
    margin-left: auto;
    color: var(--link, inherit);
    text-decoration: underline;
  }
  /* The action that clears the warning, under its words (#1943). The slot
     holds the button's height whether or not the button is there. */
  :global(.status-area-fix):where(*) {
    display: flex;
    align-items: center;
    min-height: 30px;
    margin-top: 4px;
  }
</style>
