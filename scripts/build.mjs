import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('La versión debe tener el formato mayor.menor.parche.');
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
const schema = assets['/schema.js'].body;
assets['/'].body = assets['/'].body.replace('{{APP_VERSION}}', version);
for (const [route, asset] of Object.entries(assets)) {
  if (!/\.(js|css|xlsx)$/.test(route)) continue;
  const hash = createHash('sha256').update(asset.body).digest('hex').slice(0, 12);
  const versioned = route.replace(/\.(js|css|xlsx)$/, `.${hash}.$1`);
  assets['/'].body = assets['/'].body.replaceAll(`"${route}"`, `"${versioned}"`);
  assets[versioned] = asset;
  if (!asset.binary) delete assets[route];
}
const server = path.join(root, 'dist', 'server');
await fs.mkdir(server, { recursive: true });
const worker = await fs.readFile(path.join(root, 'worker', 'index.js'), 'utf8');
await fs.writeFile(path.join(server, 'index.js'), `const assets = ${JSON.stringify(assets)};\n${schema}\n${worker}`);

if (process.argv.includes('--vercel')) {
  const client = path.join(root, 'dist', 'client');
  await fs.mkdir(client, { recursive: true });
  await Promise.all(Object.entries(assets).map(([route, asset]) => {
    const filename = route === '/' ? 'index.html' : route.slice(1);
    const content = asset.binary ? Buffer.from(asset.body, 'base64') : asset.body;
    if (route === '/') {
      return fs.writeFile(path.join(client, filename), content.replace('id="api-access" hidden', 'id="api-access"'));
    }
    return fs.writeFile(path.join(client, filename), content);
  }));
}
