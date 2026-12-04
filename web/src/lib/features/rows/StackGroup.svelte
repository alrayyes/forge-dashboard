<!--
@component
A stack of pull requests in the list: a nested list with its members in order,
each indented by its depth (#861), with each member's row in its item. A small
visible "Stack of N" label opens the group (#5737). The list's own name says the
same with the bottom pull request, so the label is hidden from a screen reader
and nothing is read twice. It has no <style>: its look is global.
-->
<script lang="ts" module>
  import type { itemKey } from "#lib/filters.js";
  import type { StackRow } from "./list-layout.js";

  type Member = Pick<StackRow<Parameters<typeof itemKey>[0]>, "item" | "depth">;
</script>

<script lang="ts" generics="M extends Member">
  import type { Snippet } from "svelte";
  import { itemKey as keyOf } from "#lib/filters.js";

  let { members, row }: { members: M[]; row: Snippet<[M]> } = $props();
</script>

<ul
  class="stack-group"
  aria-label="Stack of {members.length} pull requests, from #{members[0]?.item
    .number}"
>
  <li class="stack-label" aria-hidden="true">Stack of {members.length}</li>
  {#each members as member (keyOf(member.item))}
    <li class="stack-member" style:--stack-depth={member.depth}>
      {@render row(member)}
    </li>
  {/each}
</ul>
