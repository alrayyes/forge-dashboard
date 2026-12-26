<script lang="ts">
  import { ListPager } from "#lib/features/rows/index.js";
  import type { ComponentProps } from "svelte";

  // A list's pages and page size. The board finds these by id and writes to
  // them, so the prefix is its list's.
  let {
    prefix,
    pager,
  }: { prefix: "pr" | "issue"; pager: ComponentProps<typeof ListPager> } =
    $props();
</script>

<div class="pagination" id="{prefix}-pagination" hidden>
  <div class="pagination-pages" id="{prefix}-pagination-pages">
    <ListPager {...pager} />
  </div>
  <span
    class="sr-only"
    id="{prefix}-pagination-live"
    role="status"
    aria-live="polite"
  ></span>
  <label class="pagination-size">
    Per page
    <select id="{prefix}-page-size" aria-label="Results per page">
      <option value="10">10</option>
      <option value="25" selected>25</option>
      <option value="50">50</option>
      <option value="100">100</option>
    </select>
  </label>
</div>
