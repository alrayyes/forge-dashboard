<!--
@component
A stack of pull requests in the list: one group with a header row saying what
the stack is (size, repository, base branch, one CI state for all of it) and
its members as an ordered list of steps, bottom first, each member's row in its
item (#5879). The step number is drawn by the row itself. It has no <style>:
its look is global.
-->
<script lang="ts" module>
  import type { StackHeaderMember } from "./stack-header.js";

  /** Which step of its stack a row is. */
  export type StackStep = { n: number; of: number };
</script>

<script lang="ts" generics="M extends StackHeaderMember">
  import type { Snippet } from "svelte";
  import { itemKey } from "#lib/filters.js";
  import InfoButton from "#lib/InfoButton.svelte";
  import CiPill from "#lib/ui/CiPill.svelte";
  import { stackHeader, stepOf } from "./stack-header.js";

  let { members, row }: { members: M[]; row: Snippet<[M, StackStep]> } =
    $props();

  const id = $props.id();
  const header = $derived(stackHeader(members));
</script>

<!-- No whitespace inside the summary's facts but what the sentence says. -->
<div class="stack-group" role="group" aria-labelledby={id}>
  <div class="stack-head">
    <p class="stack-summary" {id}>
      <span class="stack-size">Stack of {header.size}</span>
      <span class="stack-facts">
        <b>{header.repo}</b>{#if header.base}{" · base "}<b>
            {header.base}
          </b>{/if} · {header.open} open{#if header.merged}{` · ${header.merged.merged} of ${header.merged.total} merged`}{/if}{#if header.hidden}{` · ${header.hidden} hidden by filters`}{/if}
      </span>
    </p>
    <CiPill model={header.ci} />
    <InfoButton label="About this stack" align="end">
      These pull requests build on each other. Each one's branch starts from the
      one above it, so they merge in order: step 1 first, then 2, then 3. Only
      the next step can be merged. Once it lands, the one below moves onto
      {header.base ?? "the base branch"} and becomes the next step.
    </InfoButton>
  </div>
  <ol
    class="stack-steps"
    aria-label="Stack of {header.size} pull requests, from #{members[0]?.item
      .number}"
  >
    {#each members as member, i (itemKey(member.item))}
      <li class="stack-member">
        {@render row(member, stepOf(member, i, members.length))}
      </li>
    {/each}
  </ol>
</div>
