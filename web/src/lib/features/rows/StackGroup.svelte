<!--
@component
A stack of pull requests in the list: a nested list with its members in order,
each indented by its depth (#861). The items are left empty for the rows, which
the rows feature puts in. It has no <style>: its look is global.
-->
<script lang="ts">
  import { itemKey } from "#lib/filters.js";
  import type { StackRow } from "./list-layout.js";

  type Member = Pick<StackRow<Parameters<typeof itemKey>[0]>, "item" | "depth">;

  let { members }: { members: Member[] } = $props();
</script>

<ul class="stack-group" aria-label="Stack of {members.length} pull requests">
  {#each members as member (itemKey(member.item))}
    <li class="stack-member" style:--stack-depth={member.depth}></li>
  {/each}
</ul>
