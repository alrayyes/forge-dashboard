<script lang="ts">
  import GroupSelect from "./GroupSelect.svelte";
  import SearchActions from "#lib/ui/SearchActions.svelte";
  import SortSelect from "#lib/ui/SortSelect.svelte";
  import TitleSearch from "./TitleSearch.svelte";

  // A list's search row: the title search, Sort and Group, then the two filter
  // buttons (#5896). The page finds each by id, so both selects start hidden
  // until it fills them.
  let {
    view,
    noun,
  }: {
    view?: "pulls" | "issues" | "releases" | "bots";
    noun: "issues" | "pull requests";
  } = $props();
</script>

<div class="filter-bar-top">
  <TitleSearch {view} />
  <div class="board-sorting">
    <SortSelect {noun} hidden />
    <GroupSelect hidden />
  </div>
  <SearchActions clear={{ disabled: true }} />
</div>
