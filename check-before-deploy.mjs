// node check-before-deploy.mjs
// The one step before every deploy (2026-12-13): run all the tests, build web/dist, check that
// nothing private went into it. It NEVER deploys — it prints the command only when all is green.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const step = (title) => console.log('\n=== ' + title + ' ===');
const stop = (why) => { console.log('\n✗ NOT ready to deploy: ' + why); process.exit(1); };

step('1. All tests');
const t = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'run-all.mjs')], { cwd: ROOT, stdio: 'inherit' });
if (t.status !== 0) stop('a test failed (see above).');

step('2. Build web/dist');
const b = spawnSync(process.execPath, [path.join(ROOT, 'make-web-dist.mjs')], { cwd: ROOT, stdio: 'inherit' });
if (b.status !== 0) stop('the website build failed.');

step('3. Nothing private in the website');
const DIST = path.join(ROOT, 'web', 'dist');
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); f.isDirectory() ? walk(p) : files.push(path.relative(DIST, p).split(path.sep).join('/')); } })(DIST);
const PRIVATE = [/^assets\/signature\.png$/i, /archive-data\.js$/i, /^backups\//i, /phone\.html$/i, /ARCHIVE-ANALYSIS/i, /\.dev\.vars$/i, /\.json\.gz$/i, /ssv-backup-/i];
const leaked = files.filter((f) => PRIVATE.some((re) => re.test(f)));
if (leaked.length) stop('private files in web/dist: ' + leaked.join(', '));
const SECRET = /sb_secret_[A-Za-z0-9_-]{10,}|c2VydmljZV9yb2xl|AIza[0-9A-Za-z_-]{20}|GOCSPX-[A-Za-z0-9_-]{10,}/;
const textFiles = files.filter((f) => /\.(js|html|css|json|webmanifest)$/i.test(f) && f !== '_worker.js');
const withSecret = textFiles.filter((f) => SECRET.test(fs.readFileSync(path.join(DIST, f), 'utf8')));
if (withSecret.length) stop('something that looks like a secret key is in: ' + withSecret.join(', '));
console.log('ok — ' + files.length + ' files, no private files, no secret keys');

console.log('\n✓ Ready. When you decide to go live (and only then), run:\n\n    npx wrangler pages deploy web/dist\n');
