<script lang="ts">
  // An editable combobox that picks one name from a list (the W3C APG "list
  // autocomplete with manual selection" pattern, #7570). Typing only narrows
  // the list: `value` changes when a listed name is chosen, so a partial name
  // is never handed on. Leaving the box puts the chosen name back.
  let {
    labelledby,
    id,
    options,
    value,
    inline = false,
    onchange,
  }: {
    labelledby: string;
    id: string;
    options: string[];
    value: string;
    // In the flow of its container (a phone's sheet) instead of floating.
    inline?: boolean;
    onchange: (value: string) => void;
  } = $props();

  let text = $state("");
  let typed = $state(false);
  let open = $state(false);
  let active = $state(-1);
  let input = $state<HTMLInputElement>();

  const shown = $derived(typed ? text : value);
  const needle = $derived(typed ? text.trim().toLowerCase() : "");
  const matches = $derived(
    options.filter((o) => !needle || o.toLowerCase().includes(needle)),
  );
  // A `#number` is not a repository, so it narrows to nothing.

  function choose(name: string) {
    typed = false;
    open = false;
    active = -1;
    if (name !== value) onchange(name);
  }

  function settle() {
    typed = false;
    open = false;
    active = -1;
  }

  function move(key: string) {
    if (!open) {
      open = true;
      active = key === "ArrowDown" ? 0 : matches.length - 1;
      return;
    }
    const n = matches.length;
    if (n === 0) return;
    active = key === "ArrowDown" ? (active + 1) % n : (active - 1 + n) % n;
  }

  // Enter picks the highlighted name, or the one the text spells out whole.
  function pick(): boolean {
    const name =
      open && matches[active]
        ? matches[active]
        : typed
          ? options.find((o) => o.toLowerCase() === text.trim().toLowerCase())
          : undefined;
    if (name) choose(name);
    return name !== undefined;
  }

  function onkeydown(e: KeyboardEvent) {
    const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
    if (arrow) move(e.key);
    else if (e.key === "Enter" && !pick()) return;
    else if (e.key === "Escape" && open) settle();
    else return;
    e.preventDefault();
  }
</script>

<div class="repo-combobox" class:inline>
  <div class="field">
    <input
      bind:this={input}
      {id}
      type="text"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      placeholder="Any repository"
      aria-labelledby={labelledby}
      aria-autocomplete="list"
      aria-expanded={open && matches.length > 0}
      aria-controls="{id}-list"
      aria-activedescendant={open && active >= 0
        ? `${id}-opt-${active}`
        : undefined}
      value={shown}
      oninput={(e) => {
        text = e.currentTarget.value;
        typed = true;
        open = true;
        active = -1;
      }}
      onfocus={() => {
        open = true;
      }}
      onclick={() => {
        open = true;
      }}
      onblur={settle}
      {onkeydown}
    />
    {#if value && !typed}
      <button
        type="button"
        class="clear"
        aria-label="Clear Target"
        onmousedown={(e) => e.preventDefault()}
        onclick={() => {
          choose("");
          input?.focus();
        }}
      >
        <svg
          viewBox="0 0 16 16"
          width="12"
          height="12"
          aria-hidden="true"
          focusable="false"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
        >
          <path d="m4 4 8 8M12 4l-8 8" />
        </svg>
      </button>
    {/if}
  </div>
  <!-- With no match the list is empty and hidden, since a listbox with no
       option trips axe's aria-required-children; the message sits beside it. -->
  <ul
    id="{id}-list"
    role="listbox"
    aria-labelledby={labelledby}
    hidden={!open || matches.length === 0}
  >
    {#each matches as name, i (name)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id="{id}-opt-{i}"
        role="option"
        aria-selected={active >= 0 ? i === active : name === value}
        class:active={i === active}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => choose(name)}
      >
        {name}
      </li>
    {/each}
  </ul>
  <p class="none" class:quiet={!open || matches.length > 0} role="status">
    {open && matches.length === 0 ? "No repository matches" : ""}
  </p>
</div>

<style>
  .repo-combobox {
    position: relative;
    flex: 1 1 18rem;
    max-width: 28rem;
    min-width: 0;
  }
  .field {
    position: relative;
  }
  input {
    box-sizing: border-box;
    width: 100%;
    min-height: var(--tap, 44px);
    padding: 0 2.5rem 0 14px;
    font: inherit;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong, var(--border));
    border-radius: 999px;
  }
  .clear {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    display: grid;
    place-items: center;
    width: var(--tap, 44px);
    padding: 0;
    color: var(--ink-2);
    background: none;
    border: 0;
    cursor: pointer;
  }
  ul {
    z-index: 5;
    position: absolute;
    inset-inline: 0;
    margin: 4px 0 0;
    padding: 4px;
    max-height: 14rem;
    overflow-y: auto;
    list-style: none;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 6px 18px rgb(0 0 0 / 14%);
  }
  ul[hidden] {
    display: none;
  }
  .inline ul {
    position: static;
    box-shadow: none;
  }
  li {
    display: flex;
    align-items: center;
    min-height: var(--tap, 44px);
    padding: 0 10px;
    border-radius: 6px;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  li[aria-selected="true"] {
    font-weight: 600;
  }
  li.active,
  li:hover {
    background: var(--accent-tint);
  }
  .none {
    z-index: 5;
    position: absolute;
    inset-inline: 0;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    min-height: var(--tap, 44px);
    margin: 4px 0 0;
    padding: 4px 14px;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 6px 18px rgb(0 0 0 / 14%);
  }
  .none.quiet {
    position: absolute;
    width: 1px;
    height: 1px;
    min-height: 0;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    border: 0;
    box-shadow: none;
  }
  .inline .none {
    position: static;
    box-shadow: none;
  }
</style>
