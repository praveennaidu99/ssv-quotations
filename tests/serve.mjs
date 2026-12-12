// Minimal static file server for previewing the SSV app on http://localhost:5173
// Pass --worker (e.g. `node tests/serve.mjs . 8787 --worker`) to also serve /api/assist via worker/index.js + .dev.vars.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
const port = Number(process.argv[3] || 5173);
const withWorker = process.argv.includes('--worker');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.svg': 'image/svg+xml' };

let workerMod = null, workerEnv = { LOCAL_DEV: 'yes' };
if (withWorker) {
  const varsPath = path.join(root, '.dev.vars');
  if (fs.existsSync(varsPath)) {
    fs.readFileSync(varsPath, 'utf8').split(/\r?\n/).forEach((ln) => {
      const s = ln.trim();
      if (!s || s.startsWith('#') || !s.includes('=')) return;
      const eq = s.indexOf('=');
      workerEnv[s.slice(0, eq).trim()] = s.slice(eq + 1).trim();
    });
  }
  workerMod = (await import(pathToFileURL(path.join(root, 'worker', 'index.js')).href)).default;
}

http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || '127.0.0.1:' + port}`);
  if (workerMod && (urlObj.pathname === '/api/assist' || urlObj.pathname === '/api/signature')) {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyBuf = chunks.length ? Buffer.concat(chunks) : undefined;
      const wReq = new Request(urlObj.toString(), {
        method: req.method,
        headers: req.headers,
        body: req.method !== 'GET' && req.method !== 'HEAD' ? bodyBuf : undefined
      });
      const wRes = await workerMod.fetch(wReq, workerEnv);
      res.writeHead(wRes.status, Object.fromEntries(wRes.headers.entries()));
      res.end(Buffer.from(await wRes.arrayBuffer()));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.message }));
    }
    return;
  }
  let p = decodeURIComponent(urlObj.pathname);
  if (p === '/') p = fs.existsSync(path.join(root, 'index.html')) ? '/index.html' : '/quotation.html';
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(path.normalize(root))) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, () => console.log(`Serving ${root} at http://localhost:${port}/ and http://127.0.0.1:${port}/` + (workerMod ? ' (with local /api/assist Worker)' : '')));
