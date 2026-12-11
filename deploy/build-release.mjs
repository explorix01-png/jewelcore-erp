// Builds the JewelX release for MilesWeb:
//   release/jewelx/            <- the Node.js app root to upload
//     server/                     API + business functions (tests excluded)
//     dist/                       built PWA (served by the server)
//     package.json                server dependencies only (no React/Vite on the host)
//     .env.example                settings to copy into .env on the host
//     bridge/index.php            PHP bridge for the jewelx subdomain (see deploy/milesweb/DEPLOY.md)
//   release/jewelx.zip
// Never contains .env, node_modules, uploads or local databases.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'release', 'jewelx');
const zip = path.join(root, 'release', 'jewelx.zip');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit', shell: true });

// Server runtime dependencies, pinned to the versions tested here.
const SERVER_DEPS = ['bcryptjs', 'cors', 'dotenv', 'drizzle-orm', 'express', 'jsonwebtoken', 'multer', 'pg', 'xlsx'];

console.log('1/4 Building the web app…');
run('npx vite build');

console.log('2/4 Copying server and web app…');
fs.rmSync(out, { recursive: true, force: true });
fs.rmSync(zip, { force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'server'), path.join(out, 'server'), {
  recursive: true,
  filter: (src) => {
    const rel = path.relative(path.join(root, 'server'), src).split(path.sep).join('/');
    if (rel.startsWith('data/') && rel !== 'data/.gitkeep') return false; // local databases, exports
    return !/^test-.*\.js$/.test(path.basename(src)) && !/^check-.*\.js$/.test(path.basename(src));
  },
});
fs.cpSync(path.join(root, 'dist'), path.join(out, 'dist'), { recursive: true });
fs.copyFileSync(path.join(root, '.env.example'), path.join(out, '.env.example'));
fs.mkdirSync(path.join(out, 'bridge'));
fs.copyFileSync(path.join(root, 'deploy', 'milesweb', 'bridge', 'index.php'), path.join(out, 'bridge', 'index.php'));
fs.copyFileSync(path.join(root, 'deploy', 'milesweb', 'bridge', '.htaccess'), path.join(out, 'bridge', '.htaccess'));
fs.copyFileSync(path.join(root, 'deploy', 'milesweb', 'DEPLOY.md'), path.join(out, 'DEPLOY.md'));
// LF line endings: the script runs under /bin/sh on Linux.
fs.writeFileSync(path.join(out, 'keep-running.sh'),
  fs.readFileSync(path.join(root, 'deploy', 'milesweb', 'keep-running.sh'), 'utf8').replace(/\r\n/g, '\n'));

console.log('3/4 Writing package.json (server dependencies only)…');
const appPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const dependencies = Object.fromEntries(SERVER_DEPS.map((name) => {
  const installed = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version;
  return [name, installed];
}));
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({
  name: 'jewelx',
  version: appPkg.version,
  private: true,
  type: 'module',
  engines: { node: '>=20' },
  scripts: { start: 'node server/server.js' },
  dependencies,
}, null, 2) + '\n');

console.log('4/4 Creating zip…');
// Windows PowerShell 5.1's Compress-Archive writes backslash paths that Linux unzips as
// flat files named "jewelx\server\...". Windows' bundled bsdtar writes a standard zip.
if (process.platform === 'win32') {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  run(`"${tar}" -a -c -f "${zip}" -C "${path.dirname(out)}" jewelx`);
} else run(`cd "${path.dirname(out)}" && zip -qr "${zip}" jewelx`);
console.log(`\nDone.\n  Folder: ${out}\n  Zip:    ${zip}\nNext: deploy/milesweb/DEPLOY.md`);
