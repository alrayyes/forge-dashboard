// ESLint here checks one thing: which way imports may go between the web app's
// layers (routes -> lib/features -> lib/data | lib/ui). Biome stays the linter
// for everything else. Why this tool is in the design notes of the
// split-frontend-by-feature change under openspec/.
//
// Only the folders named below are held to it. Files not yet moved into a layer
// are free to import and be imported. A relaxation goes in this file with its
// reason; inline disable comments are ignored.
import tsParser from '@typescript-eslint/parser';
import boundaries from 'eslint-plugin-boundaries';
import svelteParser from 'svelte-eslint-parser';

const layers = 'web/src/lib/{data,ui}/**';

export default [
	// Generated from api/openapi.yaml.
	{ ignores: ['web/src/lib/data/api-schema.d.ts'] },
	{
		files: [`${layers}/*.{js,ts,svelte}`],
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
				{ type: 'feature', pattern: 'web/src/lib/features' },
				{ type: 'data', pattern: 'web/src/lib/data' },
				{ type: 'ui', pattern: 'web/src/lib/ui' },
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
					],
				},
			],
		},
	},
	{
		files: [`${layers}/*.svelte`],
		languageOptions: {
			parser: svelteParser,
			parserOptions: { parser: tsParser },
		},
	},
];
