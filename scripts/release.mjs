import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const manifest = new URL('../package.json', import.meta.url);
const repository = 'https://github.com/FisterraSRL/ImportadorTicket.git';
const main = 'refs/heads/main';
const pattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function git(...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function build() {
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd, stdio: 'inherit' });
}

function publish() {
  if (git('status', '--porcelain')) throw new Error('Confirmá los cambios en Git antes de publicar.');
  if (git('branch', '--show-current') !== 'main') throw new Error('Ejecutá la publicación desde la rama main.');

  const original = readFileSync(manifest, 'utf8');
  const pkg = JSON.parse(original);
  if (!pattern.test(pkg.version)) throw new Error('Revisá la versión en package.json.');

  const remoteRefs = git('ls-remote', '--refs', '--sort=-version:refname', repository, main, 'refs/tags/v*')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
  const remoteHead = remoteRefs.find(([, ref]) => ref === main)?.[0];
  const published = remoteRefs
    .filter(([, ref]) => ref.startsWith('refs/tags/v'))
    .map(([, ref]) => ref.slice('refs/tags/v'.length))
    .find((version) => pattern.test(version));

  let release = pkg.version;
  if (!published) {
    if (release !== '1.0.0') throw new Error('La primera publicación debe ser v1.0.0.');
  } else {
    const [, major, minor, patch] = pattern.exec(published);
    const next = `${major}.${minor}.${BigInt(patch) + 1n}`;
    if (release === published) {
      if (remoteHead === git('rev-parse', 'HEAD')) {
        console.log(`v${published} ya está publicada. No hay cambios nuevos.`);
        return;
      }
      release = next;
    } else if (release !== next) {
      throw new Error(`La versión local debe coincidir con v${published} o con la siguiente, v${next}.`);
    }
  }

  if (release !== pkg.version) {
    pkg.version = release;
    writeFileSync(manifest, JSON.stringify(pkg, null, 2) + '\n');
    try {
      build();
    } catch (error) {
      writeFileSync(manifest, original);
      throw error;
    }
    git('commit', '-m', `Publicar v${release}`, '--', 'package.json');
  } else {
    build();
  }

  execFileSync('git', ['push', '--atomic', repository, `HEAD:${main}`, `HEAD:refs/tags/v${release}`], {
    cwd, stdio: 'inherit',
  });
  console.log(`Publicada v${release} en FisterraSRL/ImportadorTicket.`);
}

try {
  publish();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
