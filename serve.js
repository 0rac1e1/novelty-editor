// Optional: run the editor in your normal browser (no Electron needed).  npm run web  ->  http://localhost:5173
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const ALLOWED = ['index.html', 'style.css', 'src', 'assets', 'node_modules/three', 'node_modules/manifold-3d', 'node_modules/opentype.js', 'node_modules/fflate', 'vendor', 'package.json'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.ttf': 'font/ttf', '.map': 'application/json' };
http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const full = path.resolve(ROOT, rel);
  const ok = ALLOWED.some((a) => { const b = path.resolve(ROOT, a); return full === b || full.startsWith(b + path.sep); });
  if (!ok) { res.writeHead(403); return res.end('Not allowed'); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(5173, '127.0.0.1', () => console.log('Novelty Editor running at http://localhost:5173'));
