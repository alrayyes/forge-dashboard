import type { Reroute } from '@sveltejs/kit/hooks';

// The pages are served as static files at their `.html` address, and the Go
// server registers nothing else, so the links keep that address. The client
// router has no route for `/bots.html`, only for `/bots`: this maps the one
// onto the other, so a click is handled in the browser and the layout stays
// mounted. The address bar keeps `.html`, and a reload or a deep link gets the
// file. `/index.html` is the Branches page, whose route is `/`.
// https://svelte.dev/docs/kit/hooks#Universal-hooks-reroute
export const reroute: Reroute = ({ url }) => {
  if (url.pathname === '/index.html') return '/';
  if (url.pathname.endsWith('.html')) return url.pathname.slice(0, -5);
};
