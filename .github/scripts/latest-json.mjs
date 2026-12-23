// Writes latest.json, the file installed apps read to update, from a release's downloaded files.
// Fails unless every expected file is there, so an incomplete release never gets one.
// Usage: node latest-json.mjs <folder> <owner/repo> <tag> <version> <notes>   (prints the JSON)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [, , dir, repo, tag, version, notes] = process.argv;
if (!notes) throw new Error('usage: latest-json.mjs <folder> <owner/repo> <tag> <version> <notes>');
const files = readdirSync(dir).filter((f) => f !== 'latest.json');

const UPDATES = [
  ['_amd64.AppImage', ['linux-x86_64', 'linux-x86_64-appimage']],
  ['_amd64.deb', ['linux-x86_64-deb']],
  ['.x86_64.rpm', ['linux-x86_64-rpm']],
  ['.app.tar.gz', ['darwin-aarch64', 'darwin-x86_64', 'darwin-aarch64-app', 'darwin-x86_64-app']],
  ['_x64-setup.exe', ['windows-x86_64', 'windows-x86_64-nsis']],
];

const one = (suffix) => {
  const found = files.filter((f) => f.endsWith(suffix));
  if (found.length !== 1) throw new Error(`expected one *${suffix}, found ${found.length}: ${found.join(', ')}`);
  return found[0];
};

one('_universal.dmg'); // download only, not used for updates
const platforms = {};
for (const [suffix, names] of UPDATES) {
  const file = one(suffix);
  const signature = readFileSync(join(dir, `${file}.sig`), 'utf8');
  if (!signature.trim()) throw new Error(`${file}.sig is empty`);
  const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(file)}`;
  for (const name of names) platforms[name] = { signature, url };
}
const expected = 1 + UPDATES.length * 2;
if (files.length !== expected) throw new Error(`expected ${expected} files, found ${files.length}: ${files.join(', ')}`);

console.log(JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2));
