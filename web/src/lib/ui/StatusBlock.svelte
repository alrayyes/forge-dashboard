<!--
@component
What is inside a pull request's status block, on a row and in the details
dialog: an icon and, in words, what the pull request is waiting on or blocked
by (#1375), with what to do next. The box around it, with its classes, is the
caller's: a row's status cell, or the board for the dialog. The slot under the
words is empty here; the button that clears the warning, which the board
builds, goes into it (#1943). It is all drawn once, from plain values.
-->
<script lang="ts">
  interface Props {
    /** What a locked button is described by: the words, never the button. */
    id: string;
    message: string;
    next?: string | null;
    /** The server names an action, so room is kept for its button. */
    fix: boolean;
  }

  let { id, message, next, fix }: Props = $props();
</script>

<!-- No whitespace between the nodes: the board reads the block's text.
     Prettier would add some, and each ignore covers one node. -->
<!-- prettier-ignore -->
<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg><!-- prettier-ignore
--><span class="status-area-text" {id}
  ><span class="status-area-message">{message}</span
  >{#if next}<span class="status-area-next">{next}</span>{/if}{#if fix}<span
      class="status-area-fix"></span>{/if}</span
>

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
  :global(.status-area-message):where(*) {
    color: var(--ink);
    font-weight: 500;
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
