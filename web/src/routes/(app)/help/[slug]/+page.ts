import sources from 'virtual:help-docs';
import { error } from '@sveltejs/kit';
import { renderDoc } from '#lib/help/docs.js';
import { USER_DOCS } from '#lib/help/docs-list.js';
import type { PageLoad } from './$types';

export const entries = () => USER_DOCS.map(({ slug }) => ({ slug }));

export const load: PageLoad = async ({ params }) => {
  const at = USER_DOCS.findIndex((d) => d.slug === params.slug);
  if (at === -1) error(404, 'No such help page');
  const source = (await sources[params.slug]()).default;
  return {
    ...(await renderDoc(source)),
    doc: USER_DOCS[at],
    previous: USER_DOCS[at - 1],
    next: USER_DOCS[at + 1],
  };
};
