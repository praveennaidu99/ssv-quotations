/* =========================================================
   worker/index.js — the website's one piece of server code (2026-11-21).

   Everything else on the site is static files (web/dist). This adds one address:

       POST /api/assist   the chat assistant

   It turns a typed request ("quotation for ARMTEC, 10 flange @750") into a plan the app
   fills into the editor. It uses Cloudflare Workers AI through the AI binding, so there is
   NO API key anywhere — not in the app, not in this file. On the Workers Free plan the
   daily allowance (10,000 neurons, about 120 chat messages) costs nothing; past it the
   assistant answers with an error until the next day, and nothing is ever billed.

   Only people allowed in Supabase (public.is_allowed()) can use it, so a stranger with
   the link cannot use up the daily allowance.
   ========================================================= */
const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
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
- replaceLines: true when converting an attached document, replacing all lines, or editing specific items inside the full revised list; false when only appending items or updating metadata/customer fields.
- NEVER return tax/summary/charge footer lines ("GST 18% EXTRA", "HAMALI CHARGES", "FREIGHT CHARGES", "Round Off", "TOTAL") as entries in lines[]; put freight/hamali charges into otherCharges and GST into tax.
- projectTitle, reference, notes, terms, validUntil: fill when given or extracted; else "".
- otherCharges: extra freight/packing/forwarding charge number if present (default 0).
- discountMode: "none" | "pct" | "amount" | "" ; discountValue: number if discount given.
- tax: "igst", "cgst_sgst" or "none" only when the person asks; else "" (the app decides from the GSTIN).
- confidence: "high" | "medium" | "low"; uncertainFields: list any illegible, ambiguous, or unverified field labels (e.g. ["Customer GSTIN", "Row 2 Rate"]).

CONVERSIONS & EDITS:
- When ATTACHED DOCUMENT is present in context, extract its genuine item lines (ignoring Make/Brand columns when computing qty & rate), quantities, units, HSNs, other charges, terms, and rates; apply any requested edits (such as "+1 rs rise" / "+X margin" added to each item's rate, new customer, changed qty/rate/description, requested format), and return action "new" (or "update" if updating an open draft). Never treat our own firm ("SSV Engineering") on an incoming supplier bill as customerName, and never treat phrases like "every quantity in our style" as a customerName.
- When modifying/correcting existing lines on an OPEN IN THE EDITOR (unsaved) document, return the full corrected lines array with replaceLines: true. If only changing customer, address, title, notes, tax, or docType without adding/changing items (e.g. "Quotation for <Company>"), ALWAYS leave lines: [] and replaceLines: false — NEVER echo or duplicate existing lines with rate 0.

ASK, DO NOT GUESS: if a typed name is ambiguous across two CUSTOMERS entries, an item fits multiple PRODUCTS with no rate/spec distinction, or an attached scan has critical unreadable values (UNCERTAIN FIELDS), set action "question", leave doubtful lines empty or flagged in uncertainFields, and ask the user to confirm.
Use action "update" only when OPEN IN THE EDITOR shows an unsaved document (and NOT starting/converting a brand-new external attachment); otherwise "new".`;

const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    action: { type: 'string', enum: ['new', 'update', 'question', 'none'] },
    docType: { type: 'string', enum: ['quotation', 'invoice', 'delivery_challan', 'proforma_invoice', ''] },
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

async function assist(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  /* Trying it on this PC with `wrangler dev`: .dev.vars sets LOCAL_DEV=yes (that file is never
     deployed), and the address must be localhost — a request through Cloudflare never has it. */
  const local = env.LOCAL_DEV === 'yes' && /^(localhost|127\.0\.0\.1)$/.test(new URL(request.url).hostname);
  if (!local && !(await allowed(token))) return json({ error: 'Sign in first (More → Cloud backup) to use the chat assistant.' }, 401);
  if (!env.AI) return json({ error: 'The AI binding is missing from wrangler.jsonc' }, 500);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Bad request' }, 400); }
  const history = (Array.isArray(body.messages) ? body.messages : []).slice(-10)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 3000) }));
  if (!history.length || history[history.length - 1].role !== 'user') return json({ error: 'Nothing to answer' }, 400);
  const context = String(body.context || '').slice(0, 14000);

  try {
    const out = await env.AI.run(MODEL, {
      messages: [{ role: 'system', content: SYSTEM + '\n\n' + context }].concat(history),
      response_format: { type: 'json_schema', json_schema: SCHEMA },
      max_tokens: 900
    });
    let r = out && out.response;
    if (typeof r === 'string') { try { r = JSON.parse(r); } catch (e) { r = { reply: r, action: 'none' }; } }
    if (!r || typeof r !== 'object') r = { reply: 'Sorry, I could not work that out.', action: 'none' };
    return json({ result: r, usage: out && out.usage ? out.usage : null });
  } catch (e) {
    const m = String((e && e.message) || e);
    const used = /neuron|daily|limit|quota|429|exceed/i.test(m);
    return json({ error: used
      ? 'The free daily allowance is used up. It resets at 5:30 am India time — typed commands still work.'
      : 'The assistant could not answer (' + m.slice(0, 160) + ').' }, used ? 429 : 502);
  }
}

async function serveSignature(request) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await allowed(token))) return json({ error: 'Unauthorized' }, 401);
  if (!BUNDLED_SIGNATURE_B64) return json({ error: 'No signature bundled' }, 404);
  return json({ dataUrl: 'data:image/png;base64,' + BUNDLED_SIGNATURE_B64 });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/assist') return assist(request, env);
    if (url.pathname === '/api/signature') return serveSignature(request);
    if (url.pathname === '/quotation.html') {
      const clean = new URL('/', url);
      clean.search = url.search;
      return Response.redirect(clean.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  }
};
