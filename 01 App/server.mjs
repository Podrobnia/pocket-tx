import { createServer } from 'node:http';
import { open, readFile, realpath } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import venues from './venues.js';

const root = await realpath(dirname(fileURLToPath(import.meta.url)));
const host = '127.0.0.1';
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

function isPublicFile(filePath) {
  const localPath = relative(root, filePath);
  const parts = localPath.split(sep);
  return localPath && !isAbsolute(localPath) &&
    parts.every(part => !part.startsWith('.')) &&
    (parts[0] === 'assets' || (parts.length === 1 &&
      (localPath === 'index.html' || ['.js', '.css'].includes(extname(localPath))))) &&
    Object.hasOwn(mimeTypes, extname(localPath).toLowerCase());
}

function send(response, status, message, headOnly = false, type = 'text/plain; charset=utf-8') {
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(message)
  });
  response.end(headOnly ? undefined : message);
}

async function browserMapsKey() {
  if (process.env.GOOGLE_MAPS_BROWSER_KEY) return process.env.GOOGLE_MAPS_BROWSER_KEY.trim();
  try {
    const config = await readFile(resolve(root, '.env.local'), 'utf8');
    const setting = /^\s*GOOGLE_MAPS_BROWSER_KEY\s*=\s*["']?([\w-]+)["']?\s*(?:#.*)?$/m.exec(config);
    return setting?.[1] || '';
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Could not read the local browser key configuration.');
    return '';
  }
}

async function serveFile(pathname, response, headOnly, accountOrigin) {
  // Paths must stay within the project even when an asset is a symbolic link.
  const filename = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!isPublicFile(filename)) return send(response, 404, 'Not found', headOnly);
  let file;
  try {
    const actualPath = await realpath(filename);
    if (!isPublicFile(actualPath)) return send(response, 404, 'Not found', headOnly);
    file = await open(actualPath, 'r');
    const stat = await file.stat();
    if (!stat.isFile()) return send(response, 404, 'Not found', headOnly);
    if (actualPath === resolve(root, 'index.html')) {
      let html = await file.readFile('utf8');
      if (accountOrigin) {
        html = html.replace('</head>', '<meta name="pocket-lan-account-origin" content="' + accountOrigin + '">\n</head>');
      }
      const key = await browserMapsKey();
      if (/^[A-Za-z0-9_-]+$/.test(key)) {
        html = html.replace('<meta name="google-maps-browser-key" content="">',
          '<meta name="google-maps-browser-key" content="' + key + '">');
      }
      return send(response, 200, html, headOnly, mimeTypes['.html']);
    }
    response.writeHead(200, {
      'Content-Type': mimeTypes[extname(actualPath).toLowerCase()],
      'Content-Length': stat.size
    });
    if (headOnly) response.end();
    else await pipeline(file.createReadStream(), response);
  } catch (error) {
    if (!response.headersSent) {
      const missing = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EISDIR'].includes(error.code);
      send(response, missing ? 404 : 500, missing ? 'Not found' : 'File unavailable', headOnly);
    }
  } finally {
    await file?.close();
  }
}

export async function handlePocketRequest(request, response, { accountOrigin } = {}) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'no-cache');
  const headOnly = request.method === 'HEAD';
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    return send(response, 400, 'Invalid path', headOnly);
  }
  if (/[\\:\x00-\x1f]/.test(pathname)) return send(response, 400, 'Invalid path', headOnly);
  if (pathname === '/api/account' || pathname.startsWith('/api/account/')) {
    response.setHeader('Cache-Control', 'no-store');
    if (accountOrigin) return send(response, 403, '{"error":"insecure_connection"}', headOnly, mimeTypes['.json']);
    try {
      const { handlePrivateAccount } = await import('./private-account.mjs');
      return await handlePrivateAccount(request, response, pathname);
    } catch {
      if (!response.headersSent) send(response, 503, JSON.stringify({error:'unavailable'}), headOnly, mimeTypes['.json']);
      else response.end();
      return;
    }
  }
  if (!headOnly && request.method !== 'GET') {
    response.setHeader('Allow', 'GET, HEAD');
    return send(response, 405, 'Method not allowed');
  }
  const liveStop = /^\/api\/transport\/stops\/(\d{1,8})\/live$/.exec(pathname);
  if (pathname === '/api/transport/live' || liveStop) {
    response.setHeader('Cache-Control', 'no-store');
    try {
      let data;
      if (liveStop) {
        const { getLiveStopBoard } = await import('./live-stop-board.mjs');
        data = await getLiveStopBoard(liveStop[1]);
        if (data === null) return send(response, 404, JSON.stringify({error:'No stop board'}), headOnly, mimeTypes['.json']);
      } else {
        const { getBusPositions } = await import('./bus-positions.mjs');
        data = await getBusPositions();
      }
      return send(response, 200, JSON.stringify(data), headOnly, mimeTypes['.json']);
    } catch {
      return send(response, 503, JSON.stringify({error:'Live transport unavailable'}), headOnly, mimeTypes['.json']);
    }
  }
  if (pathname === '/api/ratings') {
    response.setHeader('Cache-Control', 'no-store');
    const type = mimeTypes['.json'];
    try {
      const { getRatings } = await import('./ratings-feed.mjs');
      return send(response, 200, JSON.stringify(await getRatings(venues)), headOnly, type);
    } catch (error) {
      console.error('Ratings feed unavailable:', error.message);
      return send(response, 503, JSON.stringify({error:'Ratings feed unavailable'}), headOnly, type);
    }
  }
  if (pathname === '/api/events') {
    const json = 'application/json; charset=utf-8';
    try {
      const { getEvents } = await import('./event-feed.mjs');
      const data = await getEvents();
      return send(response, 200, JSON.stringify(data), headOnly, json);
    } catch (error) {
      console.error('Event feed unavailable:', error.message);
      return send(response, 503, JSON.stringify({ error: 'Event feed unavailable' }), headOnly, json);
    }
  }
  await serveFile(pathname, response, headOnly, accountOrigin);
}

export function createPocketServer() {
  return createServer(handlePocketRequest);
}

if (import.meta.main ?? (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)) {
  const args = process.argv.slice(2);
  const portFlag = args.find(arg => arg === '--port' || arg.startsWith('--port='));
  const portValue = portFlag === '--port'
    ? args[args.indexOf(portFlag) + 1]
    : portFlag?.slice('--port='.length) ?? process.env.PORT ?? '4173';
  if (!/^\d+$/.test(portValue) || Number(portValue) > 65535) {
    console.error('Choose a port between 0 and 65535.');
    process.exit(1);
  }
  const server = createPocketServer();
  server.on('error', error => {
    console.error('Could not start POCKET TX:', error.message);
    process.exitCode = 1;
  });
  server.listen(Number(portValue), host, () => {
    console.log(`POCKET TX is running at http://${host}:${server.address().port}`);
  });
}
