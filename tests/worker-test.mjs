// worker/index.js on its own, with Supabase and Workers AI faked. No browser, no network.
//   node tests/worker-test.mjs
import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let pass = 0, fail = 0; const ok = (n, c, x = '') => { if (c) { pass++; console.log('PASS', n, x); } else { fail++; console.log('FAIL', n, x); } };

const realFetch = globalThis.fetch;
let allowedAnswer = true, supaCalls = 0;
globalThis.fetch = async (u, opt) => {
  if (String(u).includes('/rest/v1/rpc/is_allowed')) { supaCalls++; return new Response(JSON.stringify(opt.headers.Authorization === 'Bearer good' && allowedAnswer), { status: 200 }); }
  return realFetch(u, opt);
};
const { default: worker } = await import(pathToFileURL(path.join(ROOT, 'worker', 'index.js')).href);
let aiCalls = [], aiMode = 'ok';
const env = {
  ASSETS: { fetch: async (req) => new Response('static:' + new URL(req.url).pathname) },
  AI: { run: async (model, input) => {
    aiCalls.push({ model, input });
    if (aiMode === 'limit') throw new Error('4006: you have used up your daily free allocation of 10,000 neurons');
    if (aiMode === 'string') return { response: '{"reply":"ok","action":"none"}' };
    return { response: { reply: 'Started', action: 'new', docType: 'quotation', customerId: 'c1', lines: [{ description: 'FLANGE', qty: 10, rate: 750 }] }, usage: { prompt_tokens: 900 } };
  } }
};
const post = (body, token) => worker.fetch(new Request('https://x.workers.dev/api/assist', {
  method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: JSON.stringify(body)
}), env);
const msg = { messages: [{ role: 'user', content: 'quotation for armtec 10 flange 750' }], context: 'CUSTOMERS: c1 | ARMTEC' };

try {
  const s = await worker.fetch(new Request('https://x.workers.dev/index.html'), env);
  ok('every other address is a static file', (await s.text()) === 'static:/index.html');
  const redir = await worker.fetch(new Request('https://x.workers.dev/quotation.html'), env);
  ok('legacy /quotation.html redirects cleanly to /', redir.status === 301 && redir.headers.get('location') === 'https://x.workers.dev/');
  let r = await post(msg);
  ok('no sign-in → 401, the AI is not called', r.status === 401 && aiCalls.length === 0);
  r = await post(msg, 'bad');
  ok('a token Supabase does not allow → 401', r.status === 401 && aiCalls.length === 0);
  r = await post(msg, 'good'); const b = await r.json();
  ok('allowed → the plan comes back', r.status === 200 && b.result.action === 'new' && b.result.lines[0].rate === 750, JSON.stringify(b.result).slice(0, 80));
  const call = aiCalls[0];
  ok('uses the free Llama 3.3 70B model', call.model === '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  ok('asks for JSON in a fixed shape', call.input.response_format.type === 'json_schema' && !!call.input.response_format.json_schema.properties.lines && !!call.input.response_format.json_schema.properties.customerAddress && !!call.input.response_format.json_schema.properties.lines.items.properties.hsn && !!call.input.response_format.json_schema.properties.otherCharges && !!call.input.response_format.json_schema.properties.uncertainFields && !!call.input.response_format.json_schema.properties.targetTotal);
  ok('the system message carries the rules and the context', call.input.messages[0].role === 'system' && /NEVER invent a price/.test(call.input.messages[0].content) && /ATTACHED DOCUMENT/.test(call.input.messages[0].content) && /ARMTEC/.test(call.input.messages[0].content));
  ok('CORS headers for the PC and phone apps', r.headers.get('Access-Control-Allow-Origin') === '*');
  r = await worker.fetch(new Request('https://x.workers.dev/api/assist', { method: 'OPTIONS' }), env);
  ok('preflight answered', r.status === 204);
  aiMode = 'string'; r = await post(msg, 'good');
  ok('a JSON string answer is parsed too', (await r.json()).result.reply === 'ok');
  aiMode = 'limit'; r = await post(msg, 'good'); const e = await r.json();
  ok('daily allowance used up → 429 with a plain message, never a charge', r.status === 429 && /resets/.test(e.error), e.error);
  aiMode = 'ok';
  r = await post({ messages: [{ role: 'assistant', content: 'hi' }] }, 'good');
  ok('a conversation not ending with the person → 400', r.status === 400);
  r = await worker.fetch(new Request('https://x.workers.dev/api/assist'), env);
  ok('GET /api/assist → 405', r.status === 405);
  r = await worker.fetch(new Request('https://x.workers.dev/api/signature'), env);
  ok('/api/signature without token → 401', r.status === 401);
  r = await worker.fetch(new Request('https://x.workers.dev/api/signature', { headers: { Authorization: 'Bearer good' } }), env);
  ok('/api/signature with token → 404 when not bundled in source', r.status === 404);
} catch (err) { fail++; console.log('FAIL crashed', err.stack); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
