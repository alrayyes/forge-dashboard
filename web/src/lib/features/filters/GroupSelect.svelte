<script lang="ts">
  import type { HTMLSelectAttributes } from "svelte/elements";

  // The grouping select on a list's search row. The page finds it by id,
  // disables the options that would not split the rows, and fills in its saved
  // value (#6171).
  let rest: Omit<HTMLSelectAttributes, "class" | "id" | "aria-label"> =
    $props();
</script>

<select
  {...rest}
  class="group-select"
  id="shared-group-select"
  aria-label="Group rows by"
>
  <option value="">Flat list</option>
  <option value="repo">Group by repository</option>
  <option value="forge">Group by forge</option>
  <!-- The Issues page's alone; `drawListControls` offers it. -->
  <option value="milestone" hidden disabled>Group by milestone</option>
</select>
