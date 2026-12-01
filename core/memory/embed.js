'use strict';
// 선택: 이 PC의 임베딩 서버(Ollama·LM Studio 등 OpenAI 호환 /embeddings)로 의미 검색을 돕는다.
// 기억 내용이 밖으로 나가지 않게 주소는 이 PC(127.0.0.1·localhost)만 받는다. 꺼져 있거나 실패하면 낱말 검색만으로 돈다.
const fail = code => Object.assign(new Error(code), { code });
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);

function checkUrl(url) {
  let u; try { u = new URL(String(url || '')); } catch { throw fail('EMBED_URL'); }
  if (!['http:', 'https:'].includes(u.protocol) || !LOCAL.has(u.hostname) || u.username || u.password) throw fail('EMBED_URL');
  return u.origin + u.pathname.replace(/\/+$/, '');
}
function createEmbedder({ url, model, fetch = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const base = checkUrl(url);
  if (typeof model !== 'string' || !/^[\w./:@-]{1,100}$/.test(model)) throw fail('EMBED_MODEL');
  async function embed(texts) {
    const input = texts.map(t => String(t || '').slice(0, 4000));
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try { res = await fetch(base + '/embeddings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input }), signal: ctl.signal, redirect: 'error' }); }
    catch { throw fail('EMBED_OFF'); } finally { clearTimeout(timer); }
    if (!res.ok) throw fail('EMBED_HTTP');
    let j; try { j = await res.json(); } catch { throw fail('EMBED_HTTP'); }
    const data = Array.isArray(j?.data) ? [...j.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)) : [];
    if (data.length !== input.length) throw fail('EMBED_HTTP');
    return data.map(d => { const v = Float32Array.from(d.embedding || []); if (!v.length || v.some(x => !Number.isFinite(x))) throw fail('EMBED_HTTP'); return v; });
  }
  return { embed, ns: 'emb:' + model, url: base, model };
}
module.exports = { createEmbedder, checkUrl };
