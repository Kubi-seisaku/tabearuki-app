import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function decodeBasicHtmlEntities(str) {
  return String(str || '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'");
}

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

const ALLOWED_SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'g.co']);

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
    let relPath;
    try {
      relPath = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }

    if (relPath === '/api/resolve-maps-url') {
      const targetRaw = reqUrl.searchParams.get('url') || '';
      let targetUrl;
      try {
        targetUrl = new URL(targetRaw);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Invalid URL' }));
        return;
      }
      if (!['http:', 'https:'].includes(targetUrl.protocol) || !ALLOWED_SHORT_HOSTS.has(targetUrl.hostname.toLowerCase())) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Unsupported short URL host' }));
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const upstream = await fetch(targetUrl.toString(), {
          redirect: 'follow',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; Mogulog/2.0)'
          }
        });
        const resolvedUrl = upstream.url || targetUrl.toString();
        let title = '';
        const ct = upstream.headers.get('content-type') || '';
        if (ct.includes('text/html')) {
          const html = (await upstream.text()).slice(0, 65536);
          const ogMatch =
            html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
            html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) ||
            html.match(/<title>([^<]+)<\/title>/i);
          if (ogMatch?.[1]) {
            title = decodeBasicHtmlEntities(ogMatch[1])
              .replace(/\s*[-·|]\s*Google\s*(?:マップ|Maps).*$/i, '')
              .trim();
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ resolvedUrl, title }));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err?.message || 'Failed to resolve URL' }));
      } finally {
        clearTimeout(timer);
      }
      return;
    }

    if (relPath === '/') relPath = '/index.html';

    const filePath = path.resolve(ROOT, `.${relPath}`);
    if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat || !stat.isFile()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    const headers = { 'Content-Type': contentType };
    if (relPath === '/sw.js') {
      headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
    }

    const data = await fs.readFile(filePath);
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    res.writeHead(500);
    res.end('Internal Server Error');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🍜 もぐログ PWA サーバー起動中`);
  console.log(`   PC / Mac : http://localhost:${PORT}`);
  for (const url of getLanUrls(PORT)) {
    console.log(`   同一Wi-Fi: ${url}`);
  }
  console.log('\n※ スマホでのPWAインストール・GPS利用にはHTTPS公開（GitHub Pages / Cloudflare Pages / Vercel等）が必要です。\n');
});
