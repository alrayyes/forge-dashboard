<!--
@component
A stacked row's lines (#861): its place in the stack as a chip and the members
on demand, so nothing hides behind hover. The dependency is said once, in the
Merge note of the action column (#7636). They are drawn inside the row's
.stack-info block, which moves whole between the title cell and the band under
the row.
-->
<script lang="ts">
  import { numberMarks, textMarks } from "#lib/search-marks.js";
  import Marked from "#lib/ui/Marked.svelte";

  interface Props {
    item: {
      number: number;
      stack: { position: number; size: number };
      stackedOn?: { number: number } | null;
      stackChildren?: number[];
    };
    listId: string;
    /** The stack's open pull requests, bottom first. */
    members: { number: number; title: string }[];
    /** The title search, whose matches are marked here (#8469). */
    term?: string;
  }

  let { item, listId, members, term = "" }: Props = $props();

  const lines = $derived(
    members.map((member) => ({
      number: member.number,
      title: member.title,
      numberRanges: numberMarks(member.number, term),
      titleRanges: textMarks(member.title, term),
    })),
  );
  const matches = (line: (typeof lines)[number]) =>
    line.numberRanges.length > 0 || line.titleRanges.length > 0;

  // A redraw of the row says a new item, and the members are closed again,
  // unless a search matched one of the others and the row itself shows nothing
  // of it: a match is never hidden.
  let open = $derived.by(() => {
    const own = lines.find((line) => line.number === item.number);
    return !(own && matches(own)) && lines.some(matches);
  });

  const thisOne = " (this one)";
  // The {#if listId} around the list is always true. Without it the formatter
  // puts a space before the list, which becomes text in the block.
  // The members are unkeyed: one pull request can be listed twice, which a
  // keyed each refuses.
</script>

<button
  class="stack-chip"
  type="button"
  aria-expanded={open}
  aria-controls={listId}
  onclick={() => (open = !open)}
>
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5" />
  </svg><span class="stack-pos">
    Stack {item.stack.position} of {item.stack.size}
  </span>
</button>{#if listId}<ul class="stack-members" id={listId} hidden={!open}>
    {#each lines as member}<li
        class={member.number === item.number ? "this" : undefined}
      >
        <span class="num">
          #<Marked text={String(member.number)} ranges={member.numberRanges} />
        </span>
        <Marked
          text={member.title}
          ranges={member.titleRanges}
        />{#if member.number === item.number}<span class="stack-this">
            {thisOne}
          </span>{/if}
      </li>{/each}
  </ul>{/if}

<style>
  /* :global(...):where(*), as in AuthorAndTimes.svelte. The
     .stack-info block and the band under a row are styled in /style.css. */
  :global(.stack-chip):where(*) {
    /* Above .title::after's stretched-link overlay. */
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    padding: 0 8px;
    font-family: inherit;
    font-size: 0.71875rem;
    color: var(--ink);
    background: var(--surface-sunken);
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    cursor: pointer;
  }

  :global(.stack-members):where(*) {
    position: relative;
    z-index: 1;
    flex-basis: 100%;
    margin: 2px 0 0;
    padding-left: 18px;
    color: var(--ink);
  }

  :global(.stack-members .this):where(*) {
    font-weight: 600;
  }

  :global(.stack-this):where(*) {
    color: var(--ink-2);
    font-weight: 400;
  }
</style>
