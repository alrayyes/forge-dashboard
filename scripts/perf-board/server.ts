// Serves the production build in web/build, with every API answer taken from
// the made-up board.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

export const ROOT = path.join(__dirname, '..', '..', 'web', 'build');

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

function fileFor(pathname: string): string | null {
  const base = path.join(ROOT, path.normalize(pathname));
  const candidates =
    pathname === '/' ? [path.join(ROOT, 'index.html')] : [base, `${base}.html`];
  return (
    candidates.find((f) => path.extname(f) !== '' && existsSync(f)) ?? null
  );
}

export async function serve(answers: Record<string, string>) {
  const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(
      req.url ?? '/',
      'http://localhost',
    );
    if (pathname.startsWith('/api/')) {
      const titles = searchParams.get('titles');
      const search = titles ? `titles=${titles}` : `q=${searchParams.get('q')}`;
      const body = answers[`${pathname}?${search}`] ?? answers[pathname];
      // No live stream: the pages fall back to reading on a timer, which is
      // longer than a step.
      const status = body ? 200 : pathname.includes('stream') ? 503 : 404;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body ?? '{}');
      return;
    }
    const file = fileFor(pathname);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    });
    res.end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}
