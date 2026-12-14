// Runs every browser test against this folder, one after another, and prints a summary.
//   node tests/run-all.mjs              all suites
//   node tests/run-all.mjs money gaps   only these
// Needs Microsoft Edge (headless) and, for the suites that import the archive, assets/archive-data.js
// (private, not in git — those suites can only run on the PC that has it).
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const OUT = path.join(HERE, '.out');
const PORT = 5190, URL = `http://localhost:${PORT}/quotation.html`;
fs.mkdirSync(OUT, { recursive: true });

const SUITES = [
  ['gaps', 'gaps-test.mjs', () => [URL, OUT]],
  ['chat', 'chat-test.mjs', () => [URL, OUT]],
  ['worker', 'worker-test.mjs', () => []],
  ['drive', 'drive-test.mjs', () => []],
  ['driveui', 'drive-ui-test.mjs', () => [URL, OUT]],
  ['money', 'money-test.mjs', () => [URL, OUT]],
  ['export', 'export-test.mjs', () => [URL, OUT]],
  ['assist', 'assist-test.mjs', () => [URL, OUT]],
  ['assist2', 'assist2-test.mjs', () => [URL, OUT]],
  ['cloud', 'cloud-test.mjs', () => [URL, OUT]],
  ['dash', 'dash-test.mjs', () => [URL, OUT]],
  ['motion', 'motion-test.mjs', () => [URL, OUT]],
  ['sug', 'sug-test.mjs', () => [URL, OUT]],
  ['bills', 'bills-test.mjs', () => [URL, path.join(OUT, 'bills-in'), OUT], 'make-test-bills.mjs'],
  ['upgrade', 'upgrade-test.mjs', () => [URL, OUT]],
  ['qa', 'qa-probe.mjs', () => [URL, OUT]]
];
const want = process.argv.slice(2);
const run = (file, args) => new Promise((res) => {
  const p = spawn(process.execPath, [path.join(HERE, file), ...args], { cwd: ROOT });
  let text = '';
  p.stdout.on('data', (d) => { text += d; process.stdout.write(d); });
  p.stderr.on('data', (d) => { text += d; process.stderr.write(d); });
  p.on('close', (code) => res({ code, text }));
});

const server = spawn(process.execPath, [path.join(HERE, 'serve.mjs'), ROOT, String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const results = [];
try {
  for (const [name, file, args, before] of SUITES) {
    if (want.length && !want.includes(name)) continue;
    console.log(`\n===== ${name} =====`);
    if (before) await run(before, [URL, path.join(OUT, 'bills-in')]);
    const r = await run(file, args());
    /* the QA probe reports [HIGH]/[MEDIUM]/[LOW]/[OK] instead of PASS/FAIL */
    const passN = (r.text.match(/^(PASS|\[OK\])/gm) || []).length;
    const failN = (r.text.match(/^(FAIL|\[HIGH\]|\[MEDIUM\]|\[LOW\]|PROBE CRASH)/gm) || []).length;
    results.push({ name, passN, failN, code: r.code });
  }
} finally { server.kill(); }
console.log('\n===== summary =====');
results.forEach((r) => console.log(`${r.failN ? 'FAIL' : 'ok  '}  ${r.name.padEnd(8)} ${r.passN} passed, ${r.failN} failed`));
process.exit(results.some((r) => r.failN) ? 1 : 0);
