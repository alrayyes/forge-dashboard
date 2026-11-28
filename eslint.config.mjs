// ESLint here checks one thing: which way imports may go between the web app's
// layers (routes -> lib/features -> lib/data | lib/ui). Biome stays the linter
// for everything else. Why this tool is in the design notes of the
// split-frontend-by-feature change under openspec/.
//
// The rules are about the layer folders. A file not yet moved into one is free to
// import and be imported, with one exception: it too reaches a feature through
// the feature's entry file only. A relaxation goes in this file with its reason;
// inline disable comments are ignored.
//
// Not checked: an import whose specifier is built at run time, such as
// import(`./features/${name}/index.js`).
import tsParser from '@typescript-eslint/parser';
import boundaries from 'eslint-plugin-boundaries';
import svelteParser from 'svelte-eslint-parser';

// Every file that can import, whatever its extension.
const sources = 'web/src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,svelte}';

export default [
	// Generated from api/openapi.yaml.
	{ ignores: ['web/src/lib/data/api-schema.d.ts'] },
	{
		files: [sources],
		languageOptions: { parser: tsParser },
		linterOptions: { noInlineConfig: true },
		plugins: { boundaries },
		settings: {
			// Resolves `#lib/...` and the `.js` specifiers that name `.ts` files. An
			// import it can't resolve is not checked, which the test in
			// scripts/import-layers.test.ts guards.
			'import/resolver': { typescript: true },
			'boundaries/elements': [
				{ type: 'route', pattern: 'web/src/routes' },
				{
					type: 'feature',
					pattern: 'web/src/lib/features/*',
					capture: ['name'],
				},
				{ type: 'data', pattern: 'web/src/lib/data' },
				{ type: 'ui', pattern: 'web/src/lib/ui' },
				// Everything else. A file in no element is not checked at all, and
				// these must still enter a feature by its index.ts. Last, so the
				// layers above win.
				{ type: 'unmoved', pattern: 'web/src' },
			],
		},
		rules: {
			'boundaries/dependencies': [
				'error',
				{
					default: 'allow',
					policies: [
						{
							from: { element: { type: ['data', 'ui'] } },
							disallow: { to: { element: { type: ['feature', 'route'] } } },
							message: 'data and ui import no feature and no route',
						},
						{
							from: { element: { type: 'data' } },
							disallow: { to: { element: { type: 'ui' } } },
							message: 'data imports nothing from ui',
						},
						{
							from: { element: { type: 'ui' } },
							disallow: {
								to: { element: { type: 'data' } },
								dependency: { kind: 'value' },
							},
							message: 'ui takes only types from data; write `import type`',
						},
						// A dependency between two files of one feature is not checked,
						// so these two see only imports that cross into a feature.
						{
							disallow: {
								to: {
									element: { type: 'feature', fileInternalPath: '!index.ts' },
								},
							},
							message: 'import a feature through its index.ts',
						},
						{
							from: { element: { type: 'feature' } },
							disallow: { to: { element: { type: ['feature', 'route'] } } },
							message: 'a feature imports no other feature and no route',
						},
					],
				},
			],
		},
	},
	{
		files: ['web/src/**/*.svelte'],
		languageOptions: {
			parser: svelteParser,
			parserOptions: { parser: tsParser },
		},
	},
];
