<script lang="ts">
  import { type MissingPermission, permissionInfo } from "./github-app.js";

  // One row per permission: its name as GitHub's settings page writes it, what
  // it is for, and the level to set. Only a required one takes a colour.
  let {
    items,
    required = false,
  }: { items: MissingPermission[]; required?: boolean } = $props();
</script>

<ul class="rows">
  {#each items as item (`${item.name}:${item.need}`)}
    {const info = $derived(permissionInfo(item.name, item.need))}
    <li>
      <span class="what">
        <strong>{info.label}</strong>
        {#if info.gives}<span class="gives">{info.gives}</span>{/if}
      </span>
      <span class={["level", { required }]}>Needs {item.need}</span>
    </li>
  {/each}
</ul>

<style>
  /* The second class outranks the list indent of the note around the rows. */
  ul.rows:is(.rows) {
    list-style: none;
    margin: 8px 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 0;
    border-top: 1px solid var(--border-strong);
  }
  .what {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-wrap: anywhere;
  }
  strong {
    color: var(--ink);
  }
  .gives {
    color: var(--ink-2);
  }
  .level {
    flex: none;
    font-size: 0.75rem;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--control-border);
    color: var(--ink-2);
  }
  .level.required {
    border-color: var(--warning);
    color: var(--warning);
  }
</style>
