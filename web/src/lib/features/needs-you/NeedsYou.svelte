<!--
@component
What needs the person now, one line each, above the default branches. It draws
nothing where there is nothing to say.
-->
<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import type { SecretAlert } from "./secret-alerts.js";

  // `ago` words an age the way the rows below do.
  let { alerts, ago }: { alerts: SecretAlert[]; ago: (iso: string) => string } =
    $props();

  const phone = new MediaQuery("max-width: 760px");
  const kept = $derived(phone.current ? 2 : 3);
  let all = $state(false);
  const shown = $derived(all ? alerts : alerts.slice(0, kept));
  const more = $derived(alerts.length - kept);

  const WORKS = {
    active: "It still works.",
    inactive: "It no longer works.",
    unknown: "We couldn't check if it still works.",
  };
</script>

{#if alerts.length > 0}
  <section class="needs-you" aria-labelledby="needs-you-heading">
    <h2 id="needs-you-heading">
      Needs you <span class="needs-you-count">{alerts.length}</span>
    </h2>
    <ul>
      {#each shown as alert (`${alert.fullName}#${alert.number}`)}
        <li>
          <span class="needs-you-icon" aria-hidden="true">
            <svg viewBox="0 0 16 16" focusable="false">
              <circle cx="5" cy="8" r="3" />
              <path d="M8 8h6.5M12 8v3M14.5 8v2" />
            </svg>
          </span>
          <p>
            <strong>Leaked secret in {alert.fullName}.</strong>
            {alert.secretType}. {WORKS[alert.validity]} Revoke it where it was issued,
            then close the alert.
            <span class="needs-you-age">{ago(alert.createdAt)}</span>
          </p>
          <a href={alert.url} target="_blank" rel="noopener noreferrer">
            Show
            <span class="sr-only">the leaked secret in {alert.fullName}</span>
          </a>
        </li>
      {/each}
    </ul>
    {#if more > 0}
      <button type="button" aria-expanded={all} onclick={() => (all = !all)}>
        {all ? "Show fewer" : `Show ${more} more`}
      </button>
    {/if}
  </section>
{/if}

<style>
  .needs-you {
    background: var(--surface);
    border: 1px solid var(--critical);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    margin-bottom: 14px;
  }
  h2 {
    margin: 0;
    padding: 12px 18px;
    border-bottom: 1px solid var(--border);
    font-size: 0.875rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-2);
  }
  .needs-you-count,
  .needs-you-age {
    color: var(--ink-2);
    font-weight: 400;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 18px;
  }
  li + li {
    border-top: 1px solid var(--border);
  }
  .needs-you-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--critical);
    color: var(--ci-ink-on-fill);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5px;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  p {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .needs-you-age {
    margin-inline-start: 6px;
    white-space: nowrap;
  }
  a,
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-height: 32px;
    padding: 0 14px;
    border: 1px solid var(--control-border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  button {
    margin: 0 18px 12px;
  }
  @media (max-width: 760px) {
    h2 {
      padding: 12px;
    }
    li {
      gap: 10px;
      padding: 12px;
    }
    a,
    button {
      min-width: 44px;
      min-height: 44px;
    }
    button {
      margin: 0 12px 12px;
    }
  }
</style>
