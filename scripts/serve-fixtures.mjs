#!/usr/bin/env node
// Serves fixtures/ on http://localhost:4173 so you can try the unpacked
// extension on the specimen pages. (Extensions do not run on file:// pages
// unless you allow it, so a local server is the simple way.)
//
// Zero dependencies. Usage: npm run fixtures [-- <port>]

import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../fixtures', import.meta.url));
const port = Number(process.argv[2] ?? 4173);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (path === '/') {
      const pages = (await readdir(dir)).filter((name) => name.endsWith('.html')).sort();
      const links = pages.map((name) => `<li><a href="/${name}">${name}</a></li>`).join('');
      response.writeHead(200, { 'content-type': types['.html'] });
      response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Fixtures</title><h1>Fixtures</h1><ul>${links}</ul></html>`);
      return;
    }
    const file = normalize(join(dir, path));
    if (!file.startsWith(dir)) throw new Error('outside fixtures');
    response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(await readFile(file));
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Fixtures at http://localhost:${port}/  (Ctrl+C to stop)`);
});
