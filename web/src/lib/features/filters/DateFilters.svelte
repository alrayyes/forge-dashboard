<script lang="ts">
  // The Created and Updated filters in the filter bar and the phone Filters
  // sheet. The page finds them by id and hides them over one row, unless one is
  // set so it can be undone (#4680).
  const ranges = [
    ["60", "< 1 hour"],
    ["1440", "< 24 hours"],
    ["10080", "< 7 days"],
    ["43200", "< 30 days"],
  ];
</script>

{#each [["created", "Created"], ["updated", "Updated"]] as [name, label] (name)}
  <select
    class="col-filter"
    id="{name}-filter"
    data-col={name}
    aria-label="Filter by {name}"
  >
    <option value="">{label}</option>
    {#each ranges as [value, text] (value)}
      <option {value}>{text}</option>
    {/each}
  </select>
{/each}
