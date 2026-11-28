<!--
@component
A row's forge badge. It has no <style> and stays that way: its look is global,
shared with other pages, and a style in the component that draws it would add a
scoping class to it.
-->
<script lang="ts">
  import { forgeClassOf, forgeLabelOf } from "#lib/forges.js";

  let { forge }: { forge: string } = $props();
</script>

<span class="forge-badge {forgeClassOf(forge)}">
  <span class="dot"></span>{forgeLabelOf(forge)}
</span>
