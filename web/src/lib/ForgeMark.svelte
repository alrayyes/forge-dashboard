<script lang="ts">
  import type { Snippet } from "svelte";
  import { forgeBrandMarkOf } from "./data/forges";

  // The forge's logo beside a button's label, chosen by the slug the forge
  // says it has, never by its name (#5698). The drawings are Simple Icons'
  // paths, vendored. The Forgejo logo is by Caesar Schinas, CC BY-SA 4.0; see
  // THIRD-PARTY-NOTICES.md. A forge with no mark, or a slug without a drawing here, shows
  // nothing, so the button reads as it did. The label names the link, so the
  // mark is decoration (#5198).
  const MARKS: Record<string, string> = {
    github:
      "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
    forgejo:
      "M16.7773 0c1.6018 0 2.9004 1.2986 2.9004 2.9005s-1.2986 2.9004-2.9004 2.9004c-1.0854 0-2.0315-.596-2.5288-1.4787H12.91c-2.3322 0-4.2272 1.8718-4.2649 4.195l-.0007 2.1175a7.0759 7.0759 0 0 1 4.148-1.4205l.1176-.001 1.3385.0002c.4973-.8827 1.4434-1.4788 2.5288-1.4788 1.6018 0 2.9004 1.2986 2.9004 2.9005s-1.2986 2.9004-2.9004 2.9004c-1.0854 0-2.0315-.596-2.5288-1.4787H12.91c-2.3322 0-4.2272 1.8718-4.2649 4.195l-.0007 2.319c.8827.4973 1.4788 1.4434 1.4788 2.5287 0 1.602-1.2986 2.9005-2.9005 2.9005-1.6018 0-2.9004-1.2986-2.9004-2.9005 0-1.0853.596-2.0314 1.4788-2.5287l-.0002-9.9831c0-3.887 3.1195-7.0453 6.9915-7.108l.1176-.001h1.3385C14.7458.5962 15.692 0 16.7773 0ZM7.2227 19.9052c-.6596 0-1.1943.5347-1.1943 1.1943s.5347 1.1943 1.1943 1.1943 1.1944-.5347 1.1944-1.1943-.5348-1.1943-1.1944-1.1943Zm9.5546-10.4644c-.6596 0-1.1944.5347-1.1944 1.1943s.5348 1.1943 1.1944 1.1943c.6596 0 1.1943-.5347 1.1943-1.1943s-.5347-1.1943-1.1943-1.1943Zm0-7.7346c-.6596 0-1.1944.5347-1.1944 1.1943s.5348 1.1943 1.1944 1.1943c.6596 0 1.1943-.5347 1.1943-1.1943s-.5347-1.1943-1.1943-1.1943Z",
  };

  // `alone` is for an icon-only button, where the mark is the whole content
  // and needs no gap. `children` is what shows when the forge has no mark.
  let {
    forge,
    size = 14,
    alone = false,
    label,
    children,
  }: {
    forge: string | undefined;
    size?: number;
    alone?: boolean;
    /** Hidden text naming the forge, drawn only with the mark: the fallback names itself. */
    label?: string;
    children?: Snippet;
  } = $props();

  const slug = $derived(forgeBrandMarkOf(forge));
  const path = $derived(
    slug !== null && Object.hasOwn(MARKS, slug) ? MARKS[slug] : null,
  );
</script>

{#if path !== null}
  <svg
    class={["forge-mark", { alone }]}
    data-mark={slug}
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="currentColor"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>{#if label}<span class="sr-only">{label}</span>{/if}
{:else}
  {@render children?.()}
{/if}

<style>
  .forge-mark {
    flex: none;
    vertical-align: -0.125em;
    margin-inline-end: 6px;
  }
  .forge-mark.alone {
    margin-inline-end: 0;
  }
</style>
