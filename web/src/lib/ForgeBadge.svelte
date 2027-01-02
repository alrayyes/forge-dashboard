<!--
@component
The forge badge of a row or a bulk action's list line. It has no <style> and stays that way: its look is global,
shared with other pages, and a style in the component that draws it would add a
scoping class to it.
-->
<script lang="ts">
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { forgeToneClassOf, forgeLabelOf } from "#lib/data/forges.js";

  let { forge }: { forge: string } = $props();
</script>

<span class="forge-badge {forgeToneClassOf(forge)}">
  <ForgeMark {forge} size={12} alone>
    <span class="dot"></span>
  </ForgeMark>{forgeLabelOf(forge)}
</span>
