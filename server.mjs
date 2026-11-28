// Production server for Docker: serves the Vite build (dist/) and runs the /api functions (dist-server/).
// Mirrors vercel.json: clean URLs (/app -> app.html) and the same security headers. No dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('dist');
const port = Number(process.env.PORT) || 3000;
const headers = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).headers[0].headers;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const api = new Map();

async function handleApi(req, res, name) {
  if (!api.has(name)) {
    const file = path.resolve('dist-server', `${name}.js`);
    if (!file.startsWith(path.resolve('dist-server') + path.sep) || !fs.existsSync(file)) return false;
    api.set(name, (await import(file)).default);
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const out = await api.get(name).fetch(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body }));
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
  return true;
}

function sendFile(req, res, file) {
  const { size } = fs.statSync(file);
  const type = types[path.extname(file)] ?? 'application/octet-stream';
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  if (range) { // video seeking needs byte ranges
    const start = range[1] ? +range[1] : 0, end = range[2] ? +range[2] : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  for (const h of headers) res.setHeader(h.key, h.value);
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/') && await handleApi(req, res, url.pathname.slice(5))) return;
    const rel = decodeURIComponent(url.pathname).replace(/\/$/, '/index');
    for (const cand of [rel, `${rel}.html`]) {
      const file = path.join(root, cand);
      if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile()) return sendFile(req, res, file);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Server error');
  }
}).listen(port, () => console.log(`Nabz running at http://localhost:${port}`));
