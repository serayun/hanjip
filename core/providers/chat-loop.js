'use strict';
const http = require('node:http');
const https = require('node:https');
const { createTranslator } = require('../../shared/i18n');
const { loadProviders } = require('./registry');
const names = ['read_file', 'write_file', 'list_dir'];
const tools = names.map(name => ({ type: 'function', function: { name,
  parameters: { type: 'object', properties: { path: { type: 'string' },
    ...(name === 'write_file' ? { content: { type: 'string' } } : {}) },
  required: name === 'write_file' ? ['path', 'content'] : ['path'], additionalProperties: false } } }));
const stable = value => JSON.stringify(value, Object.keys(value).sort());
const positive = n => Number.isSafeInteger(n) && n > 0;

// Two ways in, nothing else:
//  - synthetic: http://127.0.0.1 only, for tests (synthetic: true).
//  - real (C1): options.provider names an entry in the shipped config/providers.json, and baseUrl must be
//    exactly that entry's https URL. The registry is read here, never taken from the caller, so a caller
//    cannot widen where a key is sent. All of this is checked before readKey is ever called.
// executeTool is supplied by the caller (B3a mediated tools); this loop never touches files itself.
// toolset(선택, 0.38 한집 아이기스): 다른 도구 묶음 — { tools: [OpenAI 함수 스키마], check(name, args) → true }. 없으면 B3a 기본 3개.
async function runChatLoop(options) {
  const { baseUrl, model, executeTool, readKey, signal, locale } = options;
  const set = options.toolset && Array.isArray(options.toolset.tools) && typeof options.toolset.check === 'function' ? options.toolset : null;
  const useTools = set ? set.tools : tools, useNames = set ? set.tools.map(x => x.function.name) : names;
  const t = createTranslator(locale), secrets = new Set();
  const remember = key => {
    const bytes = Buffer.from(key), hex = bytes.toString('hex');
    const forms = [key, bytes.toString('base64'), bytes.toString('base64url'), hex, hex.toUpperCase(),
      encodeURIComponent(key), [...bytes].map(b => '%' + b.toString(16).padStart(2, '0')).join(''),
      Array.from(key, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('')];
    for (const offset of [1, 2]) {
      const aligned = Buffer.concat([Buffer.alloc(offset), bytes]).toString('base64').slice(Math.ceil(offset * 8 / 6), Math.floor((offset + bytes.length) * 8 / 6));
      forms.push(aligned, aligned.replace(/\+/g, '-').replace(/\//g, '_'));
    }
    forms.push(forms[6].toUpperCase(), forms[7].replace(/[a-f]/g, c => c.toUpperCase()));
    // Mask full forms and long halves: neither of two contiguous pieces can reconstruct a key.
    // Deliberately conservative; arbitrary transforms or three-plus pieces are not covered.
    for (const form of forms) for (let cut = Math.ceil(form.length / 2); cut <= form.length; cut++) {
      secrets.add(form.slice(0, cut)); secrets.add(form.slice(-cut));
    }
  };
  const clean = text => { for (const key of [...secrets].sort((a, b) => b.length - a.length)) text = text.split(key).join('[REDACTED]'); return text; };
  const scrub = value => typeof value === 'string' ? clean(value) : Array.isArray(value) ? value.map(scrub) :
    value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [clean(key), scrub(item)])) : value;
  const fail = code => Object.assign(new Error(t('provider.stopped')), { code });
  const limits = { steps: 8, tokens: 16000, outputTokens: 1024, milliseconds: 30000,
    bytes: 65536, retries: 2, calls: 8, ...options.limits };
  let url, entry = null;
  try { url = new URL(baseUrl.replace(/\/?$/, '/') + 'chat/completions'); }
  catch { throw fail('PROVIDER_CONFIG'); }
  if (options.synthetic !== true) {
    try { entry = loadProviders().find(p => p.name === options.provider) || null; } catch { entry = null; }
  }
  if (url.username || url.password || url.search || url.hash ||
      !(options.synthetic === true ? url.protocol === 'http:' && url.hostname === '127.0.0.1'
        : !!entry && url.protocol === 'https:' && !url.port && url.hostname === entry.host &&
          String(baseUrl).replace(/\/+$/, '') === entry.baseUrl) ||
      !model || typeof model !== 'string' || typeof executeTool !== 'function' || typeof readKey !== 'function' ||
      !Object.entries(limits).every(([k, v]) => k === 'retries' ? Number.isSafeInteger(v) && v >= 0 && v <= 5 : positive(v)) ||
      !Number.isFinite(options.maxCost) || options.maxCost <= 0 ||
      !Number.isFinite(options.tokenPriceCeiling) || options.tokenPriceCeiling <= 0) throw fail('PROVIDER_CONFIG');
  const deadline = Date.now() + limits.milliseconds;
  const cancellation = new AbortController();
  const check = () => { if (signal?.aborted || Date.now() >= deadline) { cancellation.abort(); throw fail('PROVIDER_CANCELLED'); } };
  const bounded = action => new Promise((resolve, reject) => {
    const finish = (fn, value) => { clearTimeout(timer); signal?.removeEventListener('abort', abort); fn(value); };
    const abort = () => { cancellation.abort(); finish(reject, fail('PROVIDER_CANCELLED')); };
    const timer = setTimeout(abort, Math.max(1, deadline - Date.now()));
    signal?.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => { check(); return action(); }).then(value => finish(resolve, value), error => finish(reject, error));
  });
  let usedTokens = 0, costUpperBound = 0, lastReserve = 0, wrapping = false, effortNone = false;
  const wrapUp = typeof options.wrapUp === 'string' && options.wrapUp.trim() ? options.wrapUp.slice(0, 2000) : '';
  const seen = new Map();
  const prefix = options.prefix || {};
  // 빈 system 글은 빼고 보낸다(빈 내용을 거절하는 회사가 있음)
  const messages = ['rules', 'personality', 'notes'].map(key => ({ role: 'system', content: String(prefix[key] || '') })).filter(m => m.content.trim());
  messages.push({ role: 'user', content: String(options.prompt || '') });
  async function request(body) {
    check();
    const key = await bounded(readKey); // Caller supplies DPAPI bridge later; tests supply synthetic values only.
    if (typeof key !== 'string' || key.length < 16 || key.length > 256 || /[\r\n]/.test(key)) throw fail('PROVIDER_KEY');
    if (key) remember(key);
    body = JSON.stringify(scrub(JSON.parse(body))); // Measure actual sanitized wire bytes, on every retry.
    lastReserve = Buffer.byteLength(body) + limits.outputTokens;
    if (Buffer.byteLength(body) > limits.bytes) throw fail('PROVIDER_SIZE');
    if (usedTokens + lastReserve > limits.tokens || costUpperBound + lastReserve * options.tokenPriceCeiling > options.maxCost)
      throw fail('PROVIDER_BUDGET');
    usedTokens += lastReserve; costUpperBound += lastReserve * options.tokenPriceCeiling;
    check();
    return new Promise((resolve, reject) => {
      const req = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
          ...(key ? { authorization: `Bearer ${key}` } : {}) } }, res => {
        let size = 0; const chunks = [];
        res.on('data', chunk => {
          size += chunk.length;
          if (size > limits.bytes) req.destroy(fail('PROVIDER_SIZE'));
          else chunks.push(chunk);
        });
        res.on('error', () => reject(fail('PROVIDER_NETWORK')));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      });
      const abort = () => req.destroy(fail('PROVIDER_CANCELLED'));
      const timer = setTimeout(abort, Math.max(1, deadline - Date.now()));
      signal?.addEventListener('abort', abort, { once: true });
      req.on('close', () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); });
      req.on('error', error => reject(fail(['PROVIDER_SIZE', 'PROVIDER_CANCELLED'].includes(error.code) ? error.code : 'PROVIDER_NETWORK')));
      req.end(body);
      if (signal?.aborted) abort();
    });
  }
  try {
    for (let step = 0; step < limits.steps; step++) {
      check();
      // OpenAI 새 모델(gpt-5 이후)은 max_tokens를 400으로 거절 → max_completion_tokens(옛 모델도 받음). 다른 회사는 그대로(일꾼 PROVIDER_HTTP)
      // OpenAI 생각 모델(gpt-5.x 등)은 Chat Completions에서 도구를 쓰려면 생각 단계 none이 필요할 때가 있음 → 400 @reasoning_effort가 오면 none으로 한 번 다시(일꾼 #934)
      const cap = options.provider === 'openai' ? { max_completion_tokens: limits.outputTokens, ...(effortNone ? { reasoning_effort: 'none' } : {}) } : { max_tokens: limits.outputTokens };
      // 0.38.1 마무리(wrapUp): 다음 한 번이 예산·걸음·토큰을 넘을 것 같으면, 끊기 전에 도구 없이 "지금까지로 답해"를 한 번 보낸다(일한 것을 잃지 않게).
      // 도구가 없는 묶음(번역 등): tools 칸을 아예 빼고 보낸다(빈 배열을 거절하는 회사가 있음)
      const toolPart = useTools.length ? { tools: useTools } : {};
      let body = JSON.stringify({ model, messages, ...toolPart, stream: false, ...cap });
      if (wrapUp && !wrapping) {
        const est = Buffer.byteLength(body) + limits.outputTokens + Buffer.byteLength(wrapUp) + 64;
        const twoMore = est * 2 + limits.outputTokens;
        if (step >= limits.steps - 1 || usedTokens + twoMore > limits.tokens || costUpperBound + twoMore * options.tokenPriceCeiling > options.maxCost ||
            Buffer.byteLength(body) * 1.5 > limits.bytes) {
          wrapping = true;
          messages.push({ role: 'user', content: wrapUp });
          body = JSON.stringify({ model, messages, ...(useTools.length ? { tools: useTools, tool_choice: 'none' } : {}), stream: false, ...cap });
        }
      }
      let result;
      for (let retry = 0; retry <= limits.retries; retry++) {
        check();
        try { result = await request(body); }
        catch (error) { if (error.code !== 'PROVIDER_NETWORK' || retry === limits.retries) throw error; }
        if (result && result.status !== 429) break;
        if (retry === limits.retries) throw fail('PROVIDER_RETRY');
        await new Promise(resolve => setTimeout(resolve, Math.min(100 * (retry + 1), Math.max(0, deadline - Date.now()))));
        result = null;
      }
      check();
      if (result.status === 400 && options.provider === 'openai' && !effortNone) {
        let pm = ''; try { pm = String(JSON.parse(result.text)?.error?.param || ''); } catch { pm = ''; }
        if (pm === 'reasoning_effort') { effortNone = true; step--; continue; }
      }
      if (result.status !== 200) {
        // 회사 오류 원문은 안 내보냄(열쇠 일부가 섞일 수 있음). 상태 번호와 짧은 오류 이름(소문자·밑줄만)만 붙여 왜 멈췄는지 알게("일꾼 멈춤?")
        let why = ''; try { const e = JSON.parse(result.text)?.error; why = [e?.code, e?.type].map(x => String(x || '')).find(x => /^[a-z_]{1,40}$/.test(x)) || '';
          // 어느 칸이 문제인지(예: tools, messages[1].content, max_completion_tokens) — 이름 모양일 때만
          const pm = String(e?.param || ''); if (why && /^[A-Za-z0-9_.\[\]]{1,60}$/.test(pm)) why += ' @' + pm; } catch { why = ''; }
        throw Object.assign(fail('PROVIDER_HTTP'), { status: Number.isInteger(result.status) ? result.status : 0, why });
      }
      let data; try {
        data = JSON.parse(result.text);
        for (const call of data.choices?.[0]?.message?.tool_calls || [])
          if (typeof call.function?.arguments === 'string') call.function.arguments = JSON.stringify(scrub(JSON.parse(call.function.arguments)));
        data = scrub(data);
      } catch { throw fail('PROVIDER_JSON'); }
      const usage = data.usage?.total_tokens;
      if (!Number.isSafeInteger(usage) || usage < 0 || usage > lastReserve) throw fail('PROVIDER_USAGE');
      const message = data.choices?.[0]?.message;
      if (!message || message.role !== 'assistant') throw fail('PROVIDER_MESSAGE');
      const calls = message.tool_calls;
      if (!calls?.length) {
        if (calls !== undefined && !Array.isArray(calls) || typeof message.content !== 'string') throw fail('PROVIDER_MESSAGE');
        return { text: clean(message.content), reservedTokens: usedTokens, costUpperBound, steps: step + 1, wrapped: wrapping };
      }
      if (!Array.isArray(calls) || calls.length > limits.calls || wrapping) throw fail('PROVIDER_TOOLS');
      const ids = new Set();
      // Validate the entire batch before any operation; preserve provider replay extensions.
      const validated = calls.map(call => {
        if (call.type !== 'function' || typeof call.id !== 'string' || !call.id || ids.has(call.id) ||
            !useNames.includes(call.function?.name) || typeof call.function.arguments !== 'string') throw fail('PROVIDER_TOOLS');
        ids.add(call.id);
        let args; try { args = scrub(JSON.parse(call.function.arguments)); } catch { throw fail('PROVIDER_TOOLS'); }
        const name = call.function.name;
        if (!args || Array.isArray(args) || typeof args !== 'object') throw fail('PROVIDER_TOOLS');
        if (set) { if (set.check(name, args) !== true) throw fail('PROVIDER_TOOLS'); }
        else if (typeof args.path !== 'string' ||
            Object.keys(args).some(k => !['path', ...(name === 'write_file' ? ['content'] : [])].includes(k)) ||
            name === 'write_file' && typeof args.content !== 'string') throw fail('PROVIDER_TOOLS');
        call.function.arguments = JSON.stringify(args); // Replay exactly the sanitized decoded arguments.
        return { call, name, args };
      });
      messages.push(message);
      for (const { call, name, args } of validated) {
        check();
        const fingerprint = name + stable(args), count = (seen.get(fingerprint) || 0) + 1;
        seen.set(fingerprint, count);
        if (count >= 3) throw fail('PROVIDER_REPEAT');
        let value;
        try { value = await bounded(() => executeTool(name, args, { signal: cancellation.signal, checkCancelled: check })); }
        catch { value = { error: t('provider.toolDenied') }; }
        check();
        let content;
        try { content = JSON.stringify(scrub(value)); } catch { throw fail('PROVIDER_TOOLS'); }
        if (typeof content !== 'string' || Buffer.byteLength(content) > limits.bytes) throw fail('PROVIDER_SIZE');
        messages.push({ role: 'tool', tool_call_id: call.id, content });
      }
    }
    throw fail('PROVIDER_STEPS');
  } catch (error) {
    const out = fail(/^PROVIDER_[A-Z]+$/.test(error?.code) ? error.code : 'PROVIDER_FAILED');
    if (out.code === 'PROVIDER_HTTP' && Number.isInteger(error.status)) { out.status = error.status; out.why = /^[a-z_]{1,40}( @[A-Za-z0-9_.\[\]]{1,60})?$/.test(error.why || '') ? error.why : ''; }
    throw out;
  } finally { secrets.clear(); }
}
module.exports = { runChatLoop };
