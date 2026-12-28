import { readdirSync, readFileSync } from 'node:fs';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { transform } from 'lightningcss';
import { defineConfig, type Plugin } from 'vite';
import { docsIndex } from './src/lib/help/docs.ts';
import { USER_DOCS } from './src/lib/help/docs-list.ts';
import { searchRecords } from './src/lib/help/search.ts';

// style.css is the app's one global stylesheet, linked from app.html at a
// fixed URL ahead of every page's own <style> (ten pages inject theirs from
// <svelte:head> and count on loading second). Importing it from a layout
// would hash and minify it but move it after those blocks, so this emits it
// minified at the same URL instead (#1135).
function minifiedStyleCss(): Plugin {
  return {
    name: 'minified-style-css',
    apply: 'build',
    generateBundle() {
      if (this.environment.name !== 'client') return;
      const path = new URL('./src/style.css', import.meta.url);
      const { code } = transform({
        filename: 'style.css',
        code: readFileSync(path),
        minify: true,
      });
      this.emitFile({
        type: 'asset',
        fileName: 'style.css',
        source: code,
      });
    },
  };
}

// Help's docs, read from docs/ at build time, so the page fetches nothing from
// a code host. Only the listed files are read: nothing else under docs/ can
// reach the build. Each doc is a module of its own, so a page downloads only
// the one it shows (#6852).
function helpDocs(): Plugin {
  const all = 'virtual:help-docs';
  const one = 'virtual:help-doc/';
  // The search records of every listed doc, made here from the same docs list,
  // so a doc added to it is searchable with nothing else changed (#6855).
  const search = 'virtual:help-search';
  return {
    name: 'help-docs',
    resolveId: (id) =>
      id === all || id === search || id.startsWith(one) ? `\0${id}` : null,
    async load(resolved) {
      if (resolved === `\0${search}`) {
        const sources = Object.fromEntries(
          USER_DOCS.map(({ slug }) => {
            const file = new URL(`../docs/${slug}.md`, import.meta.url);
            this.addWatchFile(file.pathname);
            return [slug, readFileSync(file, 'utf8')];
          }),
        );
        const records = searchRecords(await docsIndex(sources));
        return `export default ${JSON.stringify(records)};`;
      }
      if (resolved === `\0${all}`) {
        const entries = USER_DOCS.map(
          ({ slug }) =>
            `${JSON.stringify(slug)}: () => import('${one}${slug}')`,
        );
        return `export default {${entries.join(',')}};`;
      }
      const slug = USER_DOCS.find(
        (d) => resolved === `\0${one}${d.slug}`,
      )?.slug;
      if (!slug) return null;
      const file = new URL(`../docs/${slug}.md`, import.meta.url);
      this.addWatchFile(file.pathname);
      return `export default ${JSON.stringify(readFileSync(file, 'utf8'))};`;
    },
  };
}

// The repository's LICENSE, read at build time, so the licence page shows the
// text that ships with this build and fetches nothing (#6659).
function licenceText(): Plugin {
  const id = 'virtual:licence';
  return {
    name: 'licence-text',
    resolveId: (name) => (name === id ? `\0${id}` : null),
    load(resolved) {
      if (resolved !== `\0${id}`) return null;
      const file = new URL('../LICENSE', import.meta.url);
      let text: string;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        this.error(
          `licence page: cannot read ${file.pathname}. Copy LICENSE into the build (see the Dockerfile web-build stage).`,
        );
      }
      this.addWatchFile(file.pathname);
      return `export default ${JSON.stringify(text)};`;
    },
  };
}

// The pictures Help's docs show, docs/pictures/*.webp, at /help/pictures/ in
// the build, so they ship inside the binary and load from 'self'. Only .webp
// files are read: nothing else in that folder can reach the build.
function helpPictures(): Plugin {
  return {
    name: 'help-pictures',
    apply: 'build',
    generateBundle() {
      if (this.environment.name !== 'client') return;
      const dir = new URL('../docs/pictures/', import.meta.url);
      for (const name of readdirSync(dir).filter((f) => f.endsWith('.webp'))) {
        this.emitFile({
          type: 'asset',
          fileName: `help/pictures/${name}`,
          source: readFileSync(new URL(name, dir)),
        });
      }
    },
  };
}

// Whether a module is, or statically imports, a component with its own styles.
// A shared chunk holding one takes its CSS with it (a group takes its modules'
// dependencies) to pages that never draw it, where it can block the first paint
// (#1069).
function bringsStyles(
  id: string,
  importsOf: (module: string) => readonly string[],
): boolean {
  const queue = [id];
  const seen = new Set(queue);
  // A for...of over an array reaches what the loop itself appends.
  for (const module of queue) {
    if (module.endsWith('.css')) return true;
    for (const next of importsOf(module)) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return false;
}

export default defineConfig({
  build: {
    // Split per module, every shared module becomes its own tiny script, and a
    // first load on a slow phone preloads some fifty of them. Merging the small
    // ones cuts the requests, and a larger threshold makes pages load code they
    // don't use (#8706). A page that shares most of another's modules moves these:
    // measure every page's scripts and bytes after adding one (#8875).
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: (id, context) =>
                // The notification store and what it reads with: grouped, they
                // pull other modules onto pages that mark nothing (#8876).
                /\/(forge-notices\.svelte|forge-notifications|row-marks|poll-while-visible)\./.test(
                  id,
                ) ||
                bringsStyles(
                  id,
                  (module) => context.getModuleInfo(module)?.importedIds ?? [],
                )
                  ? null
                  : 'shared',
              test: /\.(js|ts|svelte)$/,
              minShareCount: 4,
              entriesAware: true,
              entriesAwareMergeThreshold: 30000,
            },
          ],
        },
      },
    },
  },
  plugins: [
    helpDocs(),
    licenceText(),
    helpPictures(),
    minifiedStyleCss(),
    sveltekit({
      compilerOptions: {
        // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
      },

      // The Go binary embeds this app's build output via go:embed and
      // serves it itself — no Node runtime at request time, so every
      // route has to be prerenderable to plain files. Output goes to
      // build/ here, not straight into ../internal/api/static: that
      // directory also holds hand-maintained static assets this
      // SvelteKit build doesn't own at all (style.css, favicon.svg,
      // plus anything else static — see this repo's own
      // CONTRIBUTING.md), and scripts/sync-web-build.sh merges this
      // build into it rather than letting the adapter's own
      // directory-clearing behavior touch files it doesn't own.
      adapter: adapter({
        pages: 'build',
        assets: 'build',
        fallback: undefined,
        strict: true,
      }),

      // The layout's and footer's component CSS (about 4 KB) rides in each
      // page's HTML instead of two more render-blocking requests, and the
      // @font-face rules in it no longer wait for a stylesheet round trip
      // (#1069). style.css stays a separate file: inlining it would resend its
      // 45 KB with every no-cache HTML response, where today a repeat
      // visit revalidates it with a 304, for no measurable gain (#1288).
      // The limit stays under the dashboard's own stylesheet: inlined, it
      // pushed the Issues document past the first round trip (#8706).
      inlineStyleThreshold: 6144,

      // The layout's own links (nav, footer, brand) all resolve inside this
      // app's own route tree, so a broken one is a real error. The exception
      // is style.css/favicon.svg: plain static assets that live in
      // internal/api/static and were never part of this SvelteKit build at all
      // (merged in later by scripts/sync-web-build.sh) — the prerender
      // crawler's own dev-preview server has nothing to answer them with.
      prerender: {
        handleHttpError: ({
          path,
          message,
        }: {
          path: string;
          message: string;
        }) => {
          if (path === '/style.css' || path === '/favicon.svg') return;
          // The same goes for what installing the app reads (#6846).
          if (path === '/manifest.webmanifest') return;
          if (path === '/icons/apple-touch-icon.png') return;
          throw new Error(message);
        },
      },
    }),
  ],
});
