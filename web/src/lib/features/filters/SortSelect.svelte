<script lang="ts">
  // The sort select in the result bar. The page finds it by id, hides it over
  // one row and hides the Repository option below two repos (#4680).
  let { noun = "pull requests" }: { noun?: "pull requests" | "issues" } =
    $props();
</script>

<select
  class="group-select result-sort"
  id="pr-sort-select"
  aria-label="Sort {noun} by"
>
  <option value="">Sorted by Last activity</option>
  <option value="created">Sorted by Created</option>
  <option value="repo">Sorted by Repository</option>
</select>
