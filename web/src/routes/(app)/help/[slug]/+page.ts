import sources from 'virtual:help-docs';
import { error } from '@sveltejs/kit';
import { renderDoc } from '#lib/help/docs.js';
import { helpSlugs, resolveSlug } from '#lib/help/docs-list.js';
import type { PageLoad } from './$types';

export const entries = () => helpSlugs().map((slug) => ({ slug }));

export const load: PageLoad = async ({ params }) => {
  const found = resolveSlug(params.slug);
  if (!found) error(404, 'No such help page');
  if (found.kind === 'moved') return found;
  const source = (await sources[params.slug]()).default;
  return { ...found, ...(await renderDoc(source)) };
};
