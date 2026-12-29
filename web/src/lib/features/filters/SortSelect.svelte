<script lang="ts">
  import type { HTMLSelectAttributes } from "svelte/elements";

  // The sort select of a result bar. The list pages find theirs by id and
  // disable the Repository option below two repos (#6171). Main
  // branches passes its own options, value and change handler (#6162).
  type Props = Omit<HTMLSelectAttributes, "class" | "aria-label"> & {
    noun?:
      | "pull requests"
      | "issues"
      | "branches"
      | "milestones"
      | "releases"
      | "scheduled runs"
      | "environments";
    options?: readonly { value: string; label: string }[];
  };

  let {
    noun = "pull requests",
    options = [
      { value: "", label: "Sorted by Last activity" },
      { value: "created", label: "Sorted by Created" },
      { value: "repo", label: "Sorted by Repository" },
    ],
    id = "pr-sort-select",
    ...rest
  }: Props = $props();
</script>

<select
  {...rest}
  class="group-select result-sort"
  {id}
  aria-label="Sort {noun} by"
>
  {#each options as option (option.value)}
    <option value={option.value}>{option.label}</option>
  {/each}
</select>
