// The Google Drive backup in worker/index.js, with Supabase and Google faked. No browser, no network.
//   node tests/drive-test.mjs
import path from 'node:path'; import zlib from 'node:zlib'; import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };

/* ---- a fake Supabase (one drive_link row) and a fake Google ---- */
let link = null, backups = [], uploads = [], trashed = [], revoked = 0, folders = 0, driveFiles = [];
let refreshMode = 'ok', folderGone = false, giveRefresh = true;
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
globalThis.fetch = async (u, opt = {}) => {
  const url = String(u), auth = (opt.headers && (opt.headers.Authorization || opt.headers.authorization)) || '';
  if (url.includes('/rest/v1/rpc/is_allowed')) return J(auth === 'Bearer good');
  if (url.includes('/rest/v1/rpc/drive_status')) return J(link ? { connected: true, google_email: link.email, last_backup_at: link.last_at, last_file: link.last_file, last_error: link.last_error } : null);
  if (url.includes('/rest/v1/rpc/drive_secret')) return J(link ? { refresh_token: link.rt, folder_id: link.folder, last_file: link.last_file } : null);
  if (url.includes('/rest/v1/rpc/drive_save_folder')) { link.folder = JSON.parse(opt.body).p_folder; return J(null); }
  if (url.includes('/rest/v1/rpc/drive_save')) { const b = JSON.parse(opt.body); link = { rt: b.p_refresh, folder: b.p_folder, email: b.p_google_email }; return J(null); }
  if (url.includes('/rest/v1/rpc/drive_mark')) { const b = JSON.parse(opt.body); if (b.p_file) { link.last_file = b.p_file; link.last_at = new Date().toISOString(); } link.last_error = b.p_error; return J(null); }
  if (url.includes('/rest/v1/rpc/drive_unlink')) { link = null; return J(null); }
  if (url.includes('/rest/v1/backups')) return J(backups.slice(0, 1));
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const p = new URLSearchParams(opt.body);
    if (p.get('client_secret') !== 'shh') return J({ error: 'invalid_client' }, 401);
    if (p.get('grant_type') === 'authorization_code') return J(Object.assign({ access_token: 'AT1' }, giveRefresh ? { refresh_token: 'RT-secret-123' } : {}));
    if (refreshMode === 'revoked') return J({ error: 'invalid_grant' }, 400);
    return J({ access_token: p.get('refresh_token') === 'RT-secret-123' ? 'AT2' : 'WRONG' });
  }
  if (url.startsWith('https://oauth2.googleapis.com/revoke')) { revoked++; return new Response('', { status: 200 }); }
  if (url.includes('/drive/v3/about')) return J({ user: { emailAddress: 'owner@gmail.com' } });
  if (url.startsWith('https://www.googleapis.com/drive/v3/files?fields=id')) { folders++; return J({ id: 'FOLDER' + folders }); }
  if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
    if (folderGone) { folderGone = false; return J({ error: 'File not found' }, 404); }
    const raw = Buffer.from(await new Response(opt.body).arrayBuffer());
    uploads.push({ auth, raw }); return J({ id: 'F' + uploads.length, name: 'x' });
  }
  if (url.startsWith('https://www.googleapis.com/drive/v3/files?q=')) return J({ files: driveFiles });
  if (url.startsWith('https://www.googleapis.com/drive/v3/files/') && opt.method === 'PATCH') { trashed.push(url.split('/').pop()); return J({}); }
  throw new Error('unexpected fetch ' + url);
};

const { default: worker } = await import(pathToFileURL(path.join(ROOT, 'worker', 'index.js')).href);
const env = { GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'shh', ASSETS: { fetch: async () => new Response('static') } };
const call = async (action, body, token = 'good', e = env) => {
  const r = await worker.fetch(new Request('https://x.pages.dev/api/drive/' + action, {
    method: action === 'status' ? 'GET' : 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
    body: action === 'status' ? undefined : JSON.stringify(body || {})
  }), e);
  return { status: r.status, body: await r.json() };
};

try {
  let r = await call('status', null, '');
  ok('no sign-in -> 401', r.status === 401);
  r = await call('status', null, 'bad');
  ok('not on the allow-list -> 401', r.status === 401);

  r = await call('status', null, 'good', { ASSETS: env.ASSETS });
  ok('server without Google keys says "not configured"', r.status === 200 && r.body.configured === false && !r.body.clientId);
  r = await call('backup', {}, 'good', { ASSETS: env.ASSETS });
  ok('backup without Google keys -> 503 with a plain message', r.status === 503 && /not set up/.test(r.body.error));

  r = await call('status');
  ok('configured: gives the public client id, not connected yet', r.body.configured && r.body.clientId === env.GOOGLE_CLIENT_ID && r.body.status === null);

  r = await call('backup');
  ok('backup before connecting -> not connected', r.body.ok === false && r.body.connected === false);

  giveRefresh = false;
  r = await call('connect', { code: 'abc' });
  ok('no lasting permission from Google -> clear advice', r.status === 502 && /myaccount\.google\.com\/permissions/.test(r.body.error));
  giveRefresh = true;

  r = await call('connect', { code: 'abc' });
  ok('connect: makes the SSV Backups folder and saves the link', r.body.ok && r.body.folder === 'FOLDER1' && link && link.email === 'owner@gmail.com');
  ok('the refresh token is stored ENCRYPTED, never as plain text', link.rt.startsWith('v1:') && !link.rt.includes('RT-secret-123'));

  backups = [{ id: 7, created_at: '2026-12-13T03:45:00Z', data: { _gz: zlib.gzipSync(JSON.stringify({ quotes: [{ number: 'Q1' }] })).toString('base64') } }];
  r = await call('backup');
  ok('backup: copies the newest cloud backup to Drive', r.body.ok && uploads.length === 1, JSON.stringify(r.body));
  ok('file is named in India time', r.body.name === 'ssv-backup-2026-12-13_0915.json.gz', r.body.name);
  ok('uses a fresh access token made from the decrypted refresh token', uploads[0].auth === 'Bearer AT2');
  const raw = uploads[0].raw, start = raw.indexOf(Buffer.from([0x1f, 0x8b]));
  const gz = raw.subarray(start, raw.lastIndexOf(Buffer.from('\r\n--')));
  ok('the uploaded file is the gzip backup, readable by Restore', JSON.parse(zlib.gunzipSync(gz).toString()).quotes[0].number === 'Q1');
  ok('the link remembers the last copy', link.last_file === r.body.name && !!link.last_at);

  r = await call('backup');
  ok('same cloud backup again -> skipped, no duplicate file', r.body.ok && r.body.skipped && uploads.length === 1);

  backups = [{ id: 8, created_at: '2026-12-14T03:45:00Z', data: { quotes: [{ number: 'Q2' }] } }];
  folderGone = true;
  r = await call('backup');
  ok('folder deleted in Drive -> a new folder is made and used', r.body.ok && link.folder === 'FOLDER2' && uploads.length === 2);
  const raw2 = uploads[1].raw, s2 = raw2.indexOf(Buffer.from([0x1f, 0x8b]));
  ok('an older, uncompressed backup is gzipped before upload', JSON.parse(zlib.gunzipSync(raw2.subarray(s2, raw2.lastIndexOf(Buffer.from('\r\n--')))).toString()).quotes[0].number === 'Q2');

  /* pruning: 30 newest stay, then one per older month */
  driveFiles = [];
  for (let d = 1; d <= 31; d++) driveFiles.push({ id: 'dec' + d, name: 'ssv-backup-2026-12-' + String(d).padStart(2, '0') + '_0900.json.gz' });
  for (let d = 1; d <= 5; d++) driveFiles.push({ id: 'nov' + d, name: 'ssv-backup-2026-11-0' + d + '_0900.json.gz' });
  for (let d = 1; d <= 3; d++) driveFiles.push({ id: 'oct' + d, name: 'ssv-backup-2026-10-0' + d + '_0900.json.gz' });
  trashed = [];
  backups = [{ id: 9, created_at: '2026-12-15T03:45:00Z', data: { quotes: [] } }];
  r = await call('backup');
  const kept = driveFiles.map((f) => f.id).filter((id) => !trashed.includes(id));
  ok('prune keeps the newest 30', kept.filter((id) => id.startsWith('dec')).length === 30, kept.join(','));
  ok('prune keeps one per older month (newest of Nov and Oct)', kept.includes('nov5') && kept.includes('oct3') && !kept.includes('nov4') && !kept.includes('oct1'));
  ok('the oldest December copy is dropped (December is already kept)', trashed.includes('dec1') && r.body.pruned === trashed.length);

  refreshMode = 'revoked';
  backups = [{ id: 10, created_at: '2026-12-16T03:45:00Z', data: { quotes: [] } }];
  r = await call('backup');
  ok('permission removed in Google -> says connect again, and it is remembered', r.status === 502 && r.body.revoked && /Connect Google Drive/.test(link.last_error));
  refreshMode = 'ok';

  r = await call('status');
  ok('status shows connected, email and last copy', r.body.status.connected && r.body.status.google_email === 'owner@gmail.com' && !!r.body.status.last_backup_at);

  r = await call('disconnect');
  ok('disconnect gives Google its permission back and forgets the link', r.body.ok && revoked === 1 && link === null);

  const other = await worker.fetch(new Request('https://x.pages.dev/api/drive/delete-everything', { method: 'POST' }), env);
  ok('unknown drive address is not handled as an API', (await other.text()) === 'static');
} catch (err) { fail++; console.log('FAIL crashed', err.stack); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
