import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const entries = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/styles.css', 'styles.css', 'text/css; charset=utf-8'],
  ['/schema.js', 'schema.js', 'text/javascript; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/jszip.min.js', 'jszip.min.js', 'text/javascript; charset=utf-8'],
  ['/Plantilla-Tickets-Finnegans.xlsx', 'Plantilla-Tickets-Finnegans.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', true],
];
const assets = Object.fromEntries(await Promise.all(entries.map(async ([route, file, type, binary]) => {
  const body = await fs.readFile(path.join(root, 'public', file), binary ? 'base64' : 'utf8');
  return [route, { type, body, binary, filename: binary ? file : undefined }];
})));
const server = path.join(root, 'dist', 'server');
await fs.mkdir(server, { recursive: true });
const schema = assets['/schema.js'].body;
const worker = await fs.readFile(path.join(root, 'worker', 'index.js'), 'utf8');
await fs.writeFile(path.join(server, 'index.js'), `const assets = ${JSON.stringify(assets)};\n${schema}\n${worker}`);
