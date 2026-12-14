<script lang="ts">
  let { title }: { title: string } = $props();
</script>

<nav class="crumbs" aria-label="Breadcrumb">
  <a href="/help">Help</a>
  <span aria-hidden="true">/</span>
  <span aria-current="page">{title}</span>
</nav>

<style>
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    margin-bottom: 4px;
    color: var(--ink);
  }
  a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    color: var(--ink);
    text-decoration: underline;
  }
</style>
