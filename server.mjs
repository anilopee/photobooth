import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const port = Number(process.argv[2] || 4173);
const host = '127.0.0.1';
const origin = `http://${host}:${port}`;
const files = new Set([
  '/index.html', '/styles.css', '/app.js', '/gesture.js', '/strip.js',
  '/макеты/review.png', '/макеты/print.png',
]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
};

createServer(async (request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  try {
    const path = decodeURIComponent(new URL(request.url, origin).pathname);
    const pathname = path === '/' ? '/index.html' : path;
    const staticAsset = pathname.startsWith('/иконки/') || pathname.startsWith('/vendor/mediapipe/')
      || (pathname.startsWith('/прогрессбар/') && extname(pathname) === '.svg');
    const type = contentTypes[extname(pathname)];

    if ((!files.has(pathname) && !staticAsset) || !type || /[\\\0%?#]/.test(pathname) || pathname.split('/').includes('..')) {
      response.writeHead(404).end();
      return;
    }

    const file = new URL(`.${pathname}`, import.meta.url);
    const info = await stat(file);
    if (!info.isFile()) {
      response.writeHead(404).end();
      return;
    }

    response.writeHead(200, {
      'Content-Type': type,
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }

    const reader = createReadStream(file);
    reader.on('error', () => response.destroy());
    response.on('close', () => reader.destroy());
    reader.pipe(response);
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, host, () => console.log(`Фотобудка открыта на ${origin}`));
