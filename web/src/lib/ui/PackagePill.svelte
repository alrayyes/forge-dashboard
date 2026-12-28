<!--
@component
The package pills beside a release tag: one per package type, naming the type
and linking to the package. A row's pills and a Releases row's are this one
component. The type is the only visible word, so the link's accessible name
carries the package's name and version (#8051).
-->
<script lang="ts">
  import type { PackagePills } from "../main-branch-packages.js";
  import {
    loadPackageMarks,
    packageMark,
  } from "./package-marks-loaded.svelte.js";

  let { packages }: { packages: PackagePills } = $props();

  loadPackageMarks();
</script>

<!-- The registry's logo, or the box when the type has none. Decoration only:
     the type stays as text beside it. -->
{#snippet mark(type: string)}
  {const path = $derived(packageMark(type))}
  {#if path === undefined}<svg
      viewBox="0 0 24 24"
      class="pkg-icon pkg-logo"
      aria-hidden="true"
      focusable="false"
    ></svg>{:else if path !== null}<svg
      viewBox="0 0 24 24"
      class="pkg-icon pkg-logo"
      data-mark={type}
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>{:else}<svg
      viewBox="0 0 16 16"
      class="pkg-icon"
      data-mark="box"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M8 1.8l5.5 3v6.4l-5.5 3-5.5-3V4.8zM2.5 4.8L8 7.8l5.5-3M8 7.8v6.4"
      />
    </svg>{/if}
{/snippet}

{#if packages.pills.length > 0}<span
    class="pkg-pills"
    data-testid="package-pills"
  >
    {#each packages.pills as pill (pill.type)}
      {#if pill.href}<a
          class="pkg-pill"
          href={pill.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={pill.label}
          data-testid="package-pill"
        >
          {@render mark(pill.type)}{pill.type}
        </a>{:else}<span class="pkg-pill" data-testid="package-pill">
          {@render mark(pill.type)}{pill.type}<span class="sr-only">
            {pill.label.slice(pill.type.length)}
          </span>
        </span>{/if}
    {/each}
    {#if packages.more > 0}<span class="pkg-more" data-testid="package-more">
        <span aria-hidden="true">+{packages.more}</span><span class="sr-only">
          and {packages.more} more package {packages.more === 1
            ? "type"
            : "types"}
        </span>
      </span>{/if}
  </span>{/if}

<style>
  .pkg-pills {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }
  /* 24px tall, with a 44px tap target on a phone that reaches past the box
     without moving the row. */
  .pkg-pill,
  .pkg-more {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    box-sizing: border-box;
    padding: 1px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--neutral-bg);
    color: var(--ink-2);
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
  }
  /* A boxed pill reads as one by its box: no underline (#8613). */
  a.pkg-pill {
    text-decoration: none;
  }
  .pkg-icon {
    width: 11px;
    height: 11px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* A logo is a filled shape in the pill's ink, like the forge marks. */
  .pkg-logo {
    width: 12px;
    height: 12px;
    fill: currentColor;
    stroke: none;
  }
  @media (width <= 760px) {
    a.pkg-pill::after {
      content: "";
      position: absolute;
      inset: -10px -2px;
    }
  }
</style>
