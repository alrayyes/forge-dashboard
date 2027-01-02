<script module lang="ts">
  import { defineMeta } from "@storybook/sveltekit";
  import { expect, waitFor } from "storybook/test";
  import { renderMarkdown } from "#lib/ui/markdown.js";
  import DetailsMarkdown from "./DetailsMarkdown.svelte";

  const { Story } = defineMeta({
    title: "DetailsMarkdown",
    component: DetailsMarkdown,
  });

  // One block per language (#6841). `<`, `&` and quotes are in them on purpose:
  // the text must come out as written.
  const BLOCKS: Record<string, string> = {
    go: 'package main\n\nfunc main() {\n\tfmt.Println("a < b && c")\n}',
    ts: "export function f<T>(x: T): number {\n  return 1; // one\n}",
    js: "const a = () => `x${1}`;",
    json: '{"name": "x", "list": [1, true, null]}',
    yaml: "# comment\nname: ci\non:\n  push:\n    branches: [main]",
    sh: 'echo "$HOME" | grep -v x # comment',
    diff: "--- a/main.go\n+++ b/main.go\n@@ -1 +1 @@\n-old\n+new",
    python: 'def f(x):\n    return f"{x}"  # comment',
    rust: "fn main() {\n    let x: u32 = 1; // one\n}",
    sql: "SELECT id FROM t WHERE name = 'x' AND n > 1;",
    html: '<div class="a">x &amp; y</div>',
    css: "a:hover { color: red; } /* c */",
    svelte: '<script lang="ts">let a = 1;<\/script>\n<p>{a}</p>',
    dockerfile: 'FROM alpine\nRUN echo "hi" # comment',
    markdown: "# Title\n\n- **bold** and `code`",
  };

  const SOURCE = Object.entries(BLOCKS)
    .map(([lang, code]) => `**${lang}**\n\n\`\`\`${lang}\n${code}\n\`\`\``)
    .concat(["no language\n\n```\nplain < text\n```"])
    .join("\n\n");

  function theme(value: "light" | "dark") {
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    root.setAttribute("data-theme", value);
    return () => {
      if (before === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", before);
    };
  }

  // Every language with a grammar coloured, the text as written, and the plain
  // block left plain.
  async function expectColoured(canvas: HTMLElement) {
    const blocks = [...canvas.querySelectorAll("pre > code")];
    await expect(blocks.length).toBe(Object.keys(BLOCKS).length + 1);
    await waitFor(
      () => {
        for (const code of blocks.slice(0, -1)) {
          expect(code.querySelector('[class^="tok-"]')).not.toBeNull();
        }
      },
      { timeout: 15000 },
    );
    for (const [i, code] of Object.values(BLOCKS).entries()) {
      await expect(blocks[i].textContent).toBe(`${code}\n`);
    }
    await expect(blocks[blocks.length - 1].querySelector("span")).toBeNull();
  }
</script>

<Story
  name="One block per language, light"
  beforeEach={() => theme("light")}
  loaders={[async () => ({ html: await renderMarkdown(SOURCE) })]}
  play={async ({ canvasElement }) => expectColoured(canvasElement)}
>
  {#snippet template(_args, { loaded })}
    <DetailsMarkdown html={loaded.html} />
  {/snippet}
</Story>

<Story
  name="One block per language, dark"
  beforeEach={() => theme("dark")}
  loaders={[async () => ({ html: await renderMarkdown(SOURCE) })]}
  play={async ({ canvasElement }) => expectColoured(canvasElement)}
>
  {#snippet template(_args, { loaded })}
    <DetailsMarkdown html={loaded.html} />
  {/snippet}
</Story>
