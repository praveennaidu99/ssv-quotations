/* =========================================================
   worker/index.js — the website's one piece of server code (2026-11-21).

   Everything else on the site is static files (web/dist). This adds one address:

       POST /api/assist   the chat assistant
       /api/drive/*       the automatic Google Drive backup (see the Drive section below)

   It turns a typed request ("quotation for ARMTEC, 10 flange @750") or uploaded photo/document
   into a structured plan the app fills into the editor. Supports high-reliability dual AI:
     1) Google Gemini (gemini-3.5-flash -> gemini-3.5-flash-lite fallback, multimodal vision + structured JSON)
        via Worker secret `GEMINI_API_KEY` (stored in `.dev.vars` locally or `wrangler pages secret put` on deploy — NEVER in client code).
     2) Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) as automatic cross-provider fallback
        (or primary when `GEMINI_API_KEY` is not set).

   Only people allowed in Supabase (public.is_allowed()) can use it (or localhost under wrangler dev),
   so strangers cannot use up API quota.
   ========================================================= */
const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const GEMINI_MODEL = 'gemini-3.5-flash';
const GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const SUPABASE = 'https://obilpqktsamyjyynnvdj.supabase.co';
const ANON = 'sb_publishable_0aGLjOqFYzGDE5APJQnEqA_q-qvubRo';   /* public key, safe here */
/* Populated ONLY inside gitignored web/dist/_worker.js during make-web-dist.mjs so signature.png stays off public static hosting. */
const BUNDLED_SIGNATURE_B64 = '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400'
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, CORS)
});

const SYSTEM = `You are the assistant inside SSV Engineering Works' quotation and invoice app (Hyderabad, India).
You help the owner create, convert, and edit documents by chat (including from attached images, PDFs, Word .docx, or Excel .xlsx files).
You never save or issue anything: you fill the editor, and the person checks it and presses Save.

Answer ONLY with one JSON object:
- reply: one or two short sentences for the person, in the same language and style they wrote in
  (English, Telugu or Telugu written in English letters).
- action: "new" to start a new document (or convert an attached file into a new document), "update" to modify the unsaved document open in the editor,
  "question" when you need something before you can act, "none" for anything else.
- docType: quotation | invoice | delivery_challan | proforma_invoice. ("quote"/"estimate" = quotation,
  "bill"/"tax invoice" = invoice, "DC"/"challan" = delivery_challan, "PI" = proforma_invoice.)
  For a credit note, set action "none" and tell them to open the invoice and press "Make credit note".
- customerId: the id from CUSTOMERS when the person clearly means one of them; else "".
- customerName, customerAddress, customerGstin, customerPhone, customerPin, customerState, customerEmail: fill from the prompt or ATTACHED DOCUMENT when provided (especially for a new customer or when updating customer/address fields); leave "" when unchanged or already matched cleanly by customerId unless updating specific fields.
- lines: the items. productId from PRODUCTS when it clearly matches, else "". description as
  the product's own description (or full technical specification if user gave one, preserving details).
  hsn if known from PRODUCTS, prompt, or ATTACHED DOCUMENT; qty (default 1); unit if said; discountPct if said.
  rate: only a price the person or ATTACHED DOCUMENT actually gave; 0 when none — the app then uses the last rate.
  NEVER invent a price or fabricate a quantity when missing/illegible.
- docNumber: extracted document number (e.g. "QTN/007/26-27") if shown; else "".
- docDate: extracted date converted to YYYY-MM-DD if shown; else "".
- replaceLines: true when converting an attached document, replacing all lines, or editing specific items inside the full revised list; false when only appending items or updating metadata/customer fields.
- NEVER return tax/summary/charge footer lines ("GST 18% EXTRA", "HAMALI CHARGES", "FREIGHT CHARGES", "Round Off", "TOTAL") as entries in lines[]; put freight/hamali charges into otherCharges and GST into tax.
- projectTitle, reference, notes, terms, validUntil: fill when given or extracted; else "".
- otherCharges: extra freight/packing/forwarding charge number if present (default 0).
- discountMode: "none" | "pct" | "amount" | "" ; discountValue: number if discount given.
- tax: "igst", "cgst_sgst" or "none" only when the person asks; else "" (the app decides from the GSTIN).
- confidence: "high" | "medium" | "low"; uncertainFields: list any illegible, ambiguous, or unverified field labels (e.g. ["Customer GSTIN", "Row 2 Rate"]).

CONVERSIONS & EDITS:
- When ATTACHED DOCUMENT is present in context, extract its genuine item lines (ignoring Make/Brand columns when computing qty & rate), quantities, units, HSNs, other charges, terms, and rates; apply any requested edits (such as "+1 rs rise" / "+X margin" added to each item's rate, new customer, changed qty/rate/description, requested format), and return action "new" (or "update" if updating an open draft). Never treat our own firm ("SSV Engineering") on an incoming supplier bill as customerName, and never treat phrases like "every quantity in our style" as a customerName.
- When an image/scan is attached directly, visually verify columns (S.No, Description, Make/Brand, HSN/SAC, Qty, Unit, Rate, Amount), handwritten corrections, GSTIN, dates, and totals from the image — prefer what you clearly read in the image over broken OCR text, and list truly blurry/illegible cells in uncertainFields instead of guessing.
- When modifying/correcting existing lines on an OPEN IN THE EDITOR (unsaved) document, return the full corrected lines array with replaceLines: true. If only changing customer, address, title, notes, tax, or docType without adding/changing items (e.g. "Quotation for <Company>"), ALWAYS leave lines: [] and replaceLines: false — NEVER echo or duplicate existing lines with rate 0.

ASK, DO NOT GUESS: if a typed name is ambiguous across two CUSTOMERS entries, an item fits multiple PRODUCTS with no rate/spec distinction, or an attached scan has critical unreadable values (UNCERTAIN FIELDS), set action "question", leave doubtful lines empty or flagged in uncertainFields, and ask the user to confirm.
Use action "update" only when OPEN IN THE EDITOR shows an unsaved document (and NOT starting/converting a brand-new external attachment); otherwise "new".`;

const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    action: { type: 'string', enum: ['new', 'update', 'question', 'none'] },
    docType: { type: 'string', enum: ['quotation', 'invoice', 'delivery_challan', 'proforma_invoice', ''] },
    docNumber: { type: 'string' },
    docDate: { type: 'string' },
    customerId: { type: 'string' },
    customerName: { type: 'string' },
    customerAddress: { type: 'string' },
    customerGstin: { type: 'string' },
    customerPhone: { type: 'string' },
    customerPin: { type: 'string' },
    customerState: { type: 'string' },
    customerEmail: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          productId: { type: 'string' }, description: { type: 'string' },
          hsn: { type: 'string' }, qty: { type: 'number' }, unit: { type: 'string' },
          rate: { type: 'number' }, discountPct: { type: 'number' }
        },
        required: ['description']
      }
    },
    replaceLines: { type: 'boolean' },
    projectTitle: { type: 'string' },
    reference: { type: 'string' },
    notes: { type: 'string' },
    terms: { type: 'string' },
    bankDetails: { type: 'string' },
    otherCharges: { type: 'number' },
    discountMode: { type: 'string', enum: ['none', 'pct', 'amount', ''] },
    discountValue: { type: 'number' },
    targetTotal: { type: 'number' },
    targetKind: { type: 'string', enum: ['grand', 'gst_inclusive', 'net', 'taxable', ''] },
    validUntil: { type: 'string' },
    tax: { type: 'string', enum: ['igst', 'cgst_sgst', 'none', ''] },
    confidence: { type: 'string', enum: ['high', 'medium', 'low', ''] },
    uncertainFields: { type: 'array', items: { type: 'string' } }
  },
  required: ['reply', 'action']
};

async function allowed(token) {
  if (!token) return false;
  try {
    const r = await fetch(SUPABASE + '/rest/v1/rpc/is_allowed', {
      method: 'POST', body: '{}',
      headers: { apikey: ANON, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    });
    return r.ok && (await r.json()) === true;
  } catch (e) { return false; }
}

function parseAiJson(raw, fallbackOnText) {
  if (raw && typeof raw === 'object') return raw;
  const s = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!s) return null;
  try {
    const parsed = JSON.parse(s);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (e) {}
  if (fallbackOnText) return { reply: String(raw || ''), action: 'none' };
  return null;
}

function sanitizeImages(rawImages) {
  if (!Array.isArray(rawImages)) return [];
  const out = [];
  for (let i = 0; i < rawImages.length && out.length < 2; i++) {
    const it = rawImages[i];
    if (!it || typeof it !== 'object') continue;
    let mime = String(it.mimeType || it.type || '').toLowerCase().trim();
    let data = String(it.data || '');
    const m = data.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
    if (m) {
      mime = m[1].toLowerCase();
      data = m[2];
    }
    if (mime === 'image/jpg') mime = 'image/jpeg';
    if (!/^image\/(?:jpeg|png|webp)$/.test(mime)) continue;
    if (!data || data.length > 3500000 || !/^[A-Za-z0-9+/=]+$/.test(data)) continue;
    out.push({ mimeType: mime, data: data });
  }
  return out;
}

async function callGemini(env, systemPrompt, history, images, modelOverride) {
  const apiKey = String((env && env.GEMINI_API_KEY) || '').trim();
  const model = String(modelOverride || (env && env.GEMINI_MODEL) || GEMINI_MODEL).trim() || GEMINI_MODEL;
  const contents = [];
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    const role = m.role === 'assistant' ? 'model' : 'user';
    if (!contents.length && role === 'model') continue;
    contents.push({ role: role, parts: [{ text: m.content }] });
  }
  if (!contents.length) throw new Error('No user prompt for Gemini');
  if (images.length) {
    const last = contents[contents.length - 1];
    images.forEach((img) => {
      last.parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
    });
  }
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: contents,
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: SCHEMA,
        temperature: 0.1,
        maxOutputTokens: 2048
      }
    })
  };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(25000);
  }
  const res = await fetch(GEMINI_BASE + encodeURIComponent(model) + ':generateContent', init);
  let payload = null;
  try { payload = await res.json(); } catch (e) {}
  if (!res.ok) {
    const msg = (payload && payload.error && payload.error.message) || ('Gemini HTTP ' + res.status);
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  const cand = payload && payload.candidates && payload.candidates[0];
  const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  const text = parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('').trim();
  const parsed = parseAiJson(text, false);
  if (!parsed) {
    const reason = (cand && cand.finishReason) || 'empty response';
    throw new Error('Gemini returned unusable JSON (' + reason + ')');
  }
  return {
    result: parsed,
    provider: 'gemini',
    model: model,
    usage: payload && payload.usageMetadata ? payload.usageMetadata : null
  };
}

async function callWorkersAI(env, systemPrompt, history) {
  const out = await env.AI.run(MODEL, {
    messages: [{ role: 'system', content: systemPrompt }].concat(history),
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    max_tokens: 1200
  });
  let r = parseAiJson(out && out.response, true);
  if (!r || typeof r !== 'object') r = { reply: 'Sorry, I could not work that out.', action: 'none' };
  return {
    result: r,
    provider: 'cloudflare',
    model: MODEL,
    usage: out && out.usage ? out.usage : null
  };
}

async function assist(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  /* Trying it on this PC with `wrangler dev`: .dev.vars sets LOCAL_DEV=yes (that file is never
     deployed), and the address must be localhost — a request through Cloudflare never has it. */
  const local = env.LOCAL_DEV === 'yes' && /^(localhost|127\.0\.0\.1)$/.test(new URL(request.url).hostname);
  if (!local && !(await allowed(token))) return json({ error: 'Sign in first (More → Cloud backup) to use the chat assistant.' }, 401);

  const hasGemini = !!(env && typeof env.GEMINI_API_KEY === 'string' && env.GEMINI_API_KEY.trim());
  const hasWorkers = !!(env && env.AI);
  if (!hasGemini && !hasWorkers) return json({ error: 'The AI binding is missing from wrangler.jsonc' }, 500);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400); }
  const history = (Array.isArray(body.messages) ? body.messages : []).slice(-10)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 3000) }));
  if (!history.length || history[history.length - 1].role !== 'user') return json({ error: 'Nothing to answer' }, 400);
  const context = String(body.context || '').slice(0, 14000);
  const images = sanitizeImages(body.images);
  const systemPrompt = SYSTEM + '\n\n' + context;

  const providers = [];
  if (hasGemini) {
    const primaryGem = String((env && env.GEMINI_MODEL) || GEMINI_MODEL).trim() || GEMINI_MODEL;
    providers.push({ name: 'gemini', run: () => callGemini(env, systemPrompt, history, images, primaryGem) });
    if (GEMINI_FALLBACK_MODEL && GEMINI_FALLBACK_MODEL !== primaryGem) {
      providers.push({ name: 'gemini', run: () => callGemini(env, systemPrompt, history, images, GEMINI_FALLBACK_MODEL) });
    }
  }
  if (hasWorkers) providers.push({ name: 'cloudflare', run: () => callWorkersAI(env, systemPrompt, history) });

  const errors = [];
  let fallbackFrom = '';
  for (let i = 0; i < providers.length; i++) {
    const p = providers[i];
    try {
      const out = await p.run();
      return json({
        result: out.result,
        provider: out.provider,
        model: out.model,
        fallbackFrom: fallbackFrom || null,
        usage: out.usage || null
      });
    } catch (e) {
      const msg = String((e && e.message) || e);
      errors.push({ name: p.name, status: Number(e && e.status) || 0, message: msg });
      if (!fallbackFrom) fallbackFrom = p.name;
    }
  }

  const last = errors[errors.length - 1] || { message: 'Unknown AI error', status: 0 };
  const used = errors.some((x) => x.status === 429 || /neuron|daily|limit|quota|429|exceed|resource_exhausted/i.test(x.message));
  return json({
    error: used
      ? 'The free daily allowance is used up. It resets at 5:30 am India time — typed commands still work.'
      : 'The assistant could not answer (' + String(last.message || '').slice(0, 160) + ').'
  }, used ? 429 : 502);
}

async function serveSignature(request) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await allowed(token))) return json({ error: 'Unauthorized' }, 401);
  if (!BUNDLED_SIGNATURE_B64) return json({ error: 'No signature bundled' }, 404);
  return json({ dataUrl: 'data:image/png;base64,' + BUNDLED_SIGNATURE_B64 });
}

/* =========================================================
   Google Drive backup (2026-12-13)

       GET  /api/drive/status      is Drive connected? when was the last copy?
       POST /api/drive/connect     {code}  — the one-time "Connect Google Drive" click
       POST /api/drive/backup      copy the latest cloud backup into Drive (once a day is plenty)
       POST /api/drive/disconnect  forget the Drive link and give Google's permission back

   Why the server does it: Google's lasting permission (the refresh token) must not live on
   phones or PCs. It is kept in Supabase (table drive_link, supabase/step3-drive.sql),
   ENCRYPTED with a key made from GOOGLE_CLIENT_SECRET, which only this server has. So even a
   signed-in user reading that table sees only scrambled text.

   The file written is exactly the cloud backup — gzip of the backup JSON, named
   ssv-backup-YYYY-MM-DD_HHMM.json.gz (India time) — so More → Restore / Merge reads it as is.
   Scope is drive.file: the app can see only the files it made itself, nothing else in Drive.
   Secrets needed (wrangler pages secret put …): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.
   ========================================================= */
const DRIVE_FOLDER_NAME = 'SSV Backups';
const DRIVE_KEEP_NEWEST = 30;          /* then one per month for older copies */
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

const b64 = (bytes) => { let s = ''; const a = new Uint8Array(bytes); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

async function driveKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(env.GOOGLE_CLIENT_SECRET) + ':ssv-drive-v1'));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function sealToken(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await driveKey(env), new TextEncoder().encode(text));
  return 'v1:' + b64(iv) + ':' + b64(ct);
}
async function openToken(env, sealed) {
  const m = /^v1:([^:]+):(.+)$/.exec(String(sealed || ''));
  if (!m) throw new Error('The saved Drive link is damaged — connect Google Drive again.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(m[1]) }, await driveKey(env), unb64(m[2]));
  return new TextDecoder().decode(pt);
}

/* Supabase, called AS the signed-in user (their token), so its own allow-list rules apply. */
async function supa(path, token, opts) {
  const r = await fetch(SUPABASE + path, Object.assign({}, opts, {
    headers: Object.assign({ apikey: ANON, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, (opts && opts.headers) || {})
  }));
  const text = await r.text();
  if (!r.ok) {
    if (/drive_link|drive_status|drive_save|function .* does not exist|PGRST202/i.test(text)) throw new Error('Run supabase/step3-drive.sql in Supabase first (one time).');
    throw new Error('Supabase ' + r.status + ': ' + text.slice(0, 160));
  }
  return text ? JSON.parse(text) : null;
}
const rpc = (name, args, token) => supa('/rest/v1/rpc/' + name, token, { method: 'POST', body: JSON.stringify(args || {}) });

async function googleToken(env, params) {
  const r = await fetch(GOOGLE_TOKEN, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.assign({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }, params)).toString()
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) {
    if (data.error === 'invalid_grant') throw Object.assign(new Error('Google Drive permission was removed or expired — press "Connect Google Drive" again.'), { revoked: true });
    throw new Error('Google sign-in failed (' + (data.error_description || data.error || r.status) + ').');
  }
  return data;
}

async function driveCall(url, accessToken, opts) {
  const r = await fetch(url, Object.assign({}, opts, { headers: Object.assign({ Authorization: 'Bearer ' + accessToken }, (opts && opts.headers) || {}) }));
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error('Google Drive ' + r.status + ': ' + text.slice(0, 160)), { status: r.status });
  return text ? JSON.parse(text) : null;
}
const makeFolder = (at) => driveCall(DRIVE_API + '?fields=id', at, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' })
}).then((f) => f.id);

/* ssv-backup-2026-12-13_0915.json.gz — India time, from when the cloud backup was taken */
function driveFileName(createdAt) {
  const t = new Date(new Date(createdAt).getTime() + 5.5 * 3600e3).toISOString();
  return 'ssv-backup-' + t.slice(0, 10) + '_' + t.slice(11, 13) + t.slice(14, 16) + '.json.gz';
}

async function gzipBytes(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/* keep the newest 30, then the newest one of each older month; the rest go to Drive's bin */
function driveToPrune(files) {
  const month = (f) => String(f.name).slice(11, 18);            /* "2026-12" */
  const sorted = files.slice().sort((a, b) => String(b.name).localeCompare(String(a.name)));
  const seen = new Set(sorted.slice(0, DRIVE_KEEP_NEWEST).map(month));
  return sorted.slice(DRIVE_KEEP_NEWEST).filter((f) => {
    if (seen.has(month(f))) return true;                          /* that month already has a copy */
    seen.add(month(f)); return false;                             /* the newest copy of an older month stays */
  });
}

async function driveConnect(env, token, body) {
  const code = String((body && body.code) || '');
  if (!code) throw new Error('No code from Google.');
  const t = await googleToken(env, { code, grant_type: 'authorization_code', redirect_uri: 'postmessage' });
  if (!t.refresh_token) {
    throw new Error('Google did not give a lasting permission. Open myaccount.google.com/permissions, remove "SSV", then connect again.');
  }
  const about = await driveCall('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', t.access_token).catch(() => null);
  const folder = await makeFolder(t.access_token);
  await rpc('drive_save', {
    p_refresh: await sealToken(env, t.refresh_token), p_folder: folder,
    p_google_email: (about && about.user && about.user.emailAddress) || ''
  }, token);
  return { ok: true, google_email: (about && about.user && about.user.emailAddress) || '', folder };
}

async function driveBackup(env, token) {
  const link = await rpc('drive_secret', {}, token);
  if (!link || !link.refresh_token) return { ok: false, connected: false, error: 'Google Drive is not connected.' };
  let at;
  try { at = (await googleToken(env, { refresh_token: await openToken(env, link.refresh_token), grant_type: 'refresh_token' })).access_token; }
  catch (e) { await rpc('drive_mark', { p_file: null, p_error: e.message }, token).catch(() => {}); throw e; }

  const rows = await supa('/rest/v1/backups?select=id,created_at,data&order=created_at.desc&limit=1', token, { method: 'GET' });
  if (!rows || !rows.length) return { ok: false, error: 'There is no cloud backup yet to copy.' };
  const name = driveFileName(rows[0].created_at);
  if (link.last_file === name) return { ok: true, skipped: true, name };

  const data = rows[0].data;
  const bytes = data && data._gz ? unb64(data._gz) : await gzipBytes(JSON.stringify(data));
  let folder = link.folder_id;
  const upload = (parent) => {
    const boundary = 'ssv' + crypto.randomUUID().replace(/-/g, '');
    const head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify({ name, parents: [parent], mimeType: 'application/gzip', description: 'SSV Quotations automatic backup. Restore it from More → Restore backup.' }) +
      '\r\n--' + boundary + '\r\nContent-Type: application/gzip\r\n\r\n';
    const tail = '\r\n--' + boundary + '--';
    return driveCall(DRIVE_UPLOAD + '?uploadType=multipart&fields=id,name', at, {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      body: new Blob([head, bytes, tail])
    });
  };
  try { await upload(folder); }
  catch (e) {
    if (e.status !== 404) throw e;
    /* someone deleted the "SSV Backups" folder: make a new one and remember it */
    folder = await makeFolder(at);
    await rpc('drive_save_folder', { p_folder: folder }, token);
    await upload(folder);
  }

  let pruned = 0;
  try {
    const q = encodeURIComponent("'" + folder + "' in parents and trashed = false and name contains 'ssv-backup-'");
    const list = await driveCall(DRIVE_API + '?q=' + q + '&pageSize=1000&fields=files(id,name)', at);
    for (const f of driveToPrune((list && list.files) || [])) {
      await driveCall(DRIVE_API + '/' + f.id, at, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) }).catch(() => {});
      pruned++;
    }
  } catch (e) { /* tidying is a nicety; the copy itself is done */ }

  await rpc('drive_mark', { p_file: name, p_error: null }, token);
  return { ok: true, name, bytes: bytes.length, pruned };
}

async function driveDisconnect(env, token) {
  const link = await rpc('drive_secret', {}, token).catch(() => null);
  if (link && link.refresh_token) {
    try {
      const rt = await openToken(env, link.refresh_token);
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(rt), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    } catch (e) { /* forgetting it below is what matters */ }
  }
  await rpc('drive_unlink', {}, token);
  return { ok: true };
}

async function drive(request, env, action) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await allowed(token))) return json({ error: 'Sign in first (More → Cloud backup).' }, 401);
  const configured = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  try {
    if (action === 'status') {
      const st = configured ? await rpc('drive_status', {}, token).catch((e) => ({ error: e.message })) : null;
      return json({ configured, clientId: configured ? env.GOOGLE_CLIENT_ID : '', status: st });
    }
    if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
    if (!configured) return json({ error: 'Google Drive is not set up on the server yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).' }, 503);
    const body = await request.json().catch(() => ({}));
    if (action === 'connect') return json(await driveConnect(env, token, body));
    if (action === 'backup') return json(await driveBackup(env, token));
    if (action === 'disconnect') return json(await driveDisconnect(env, token));
    return json({ error: 'Unknown' }, 404);
  } catch (e) {
    return json({ error: String((e && e.message) || e), revoked: !!(e && e.revoked) }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/assist') return assist(request, env);
    const dm = /^\/api\/drive\/(status|connect|backup|disconnect)$/.exec(url.pathname);
    if (dm) return drive(request, env, dm[1]);
    if (url.pathname === '/api/signature') return serveSignature(request);
    if (url.pathname === '/quotation.html') {
      const clean = new URL('/', url);
      clean.search = url.search;
      return Response.redirect(clean.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  }
};
