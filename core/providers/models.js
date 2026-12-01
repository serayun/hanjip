'use strict';
// 모델 고르기(dogfood): 멤버 설정에서 모델 이름을 손으로 외워 적지 않게, 저장된 키로 그 회사의 모델 목록을 받아 온다.
// - 주소는 config/providers.json 의 https baseUrl 뒤 /models 만(다른 곳으로 안 감). 키는 요청 머리에만, 오류·로그에 안 남김.
// - 응답은 1MB·10초까지, 이름은 안전한 글자만 골라 500개까지.
const https = require('node:https');

const fail = code => Object.assign(new Error(code), { code });
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;

// 응답 id에 키(또는 키의 긴 조각)가 섞여 오면 버림(교차 검토). https.request는 리다이렉트를 따라가지 않으므로 키는 baseUrl 호스트로만 감.
const leaks = (id, key) => { if (!key) return false; for (let n = Math.min(key.length, 12), i = 0; i + n <= key.length; i++) if (id.includes(key.slice(i, i + n))) return true; return false; };

function parseModels(text, key = '') {
  let data; try { data = JSON.parse(text); } catch { throw fail('MODELS_FAILED'); }
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  const ids = new Set();
  for (const r of rows) {
    const id = String((r && (r.id || r.name)) || '').replace(/^models\//, '');
    if (SAFE.test(id) && !leaks(id, key)) ids.add(id);
    if (ids.size >= 500) break;
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}

function listModels({ entry, readKey, request = https.request, timeoutMs = 10000, maxBytes = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (!entry || typeof entry.baseUrl !== 'string') return reject(fail('MODELS_PROVIDER'));
    let url; try { url = new URL(entry.baseUrl.replace(/\/?$/, '/') + 'models'); } catch { return reject(fail('MODELS_PROVIDER')); }
    if (url.protocol !== 'https:') return reject(fail('MODELS_PROVIDER'));
    let key; try { key = readKey(); } catch { return reject(fail('MODELS_KEY')); }
    if (typeof key !== 'string' || key.length < 16 || /[\s]/.test(key)) return reject(fail('MODELS_KEY'));
    const headers = { accept: 'application/json', authorization: `Bearer ${key}` };
    if (entry.name === 'anthropic') Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
    let done = false; const end = (fn, v) => { if (!done) { done = true; fn(v); } };
    const req = request(url, { method: 'GET', headers, timeout: timeoutMs }, res => {
      let size = 0; const chunks = [];
      res.on('data', c => { size += c.length; if (size > maxBytes) { req.destroy(); end(reject, fail('MODELS_FAILED')); } else chunks.push(c); });
      res.on('error', () => end(reject, fail('MODELS_FAILED')));
      res.on('end', () => {
        if (res.statusCode >= 300 && res.statusCode < 400) return end(reject, fail('MODELS_FAILED')); // 리다이렉트는 안 따라감
        if (res.statusCode === 401 || res.statusCode === 403) return end(reject, fail('MODELS_AUTH'));
        if (res.statusCode < 200 || res.statusCode >= 300) return end(reject, fail('MODELS_FAILED'));
        try { end(resolve, parseModels(Buffer.concat(chunks).toString('utf8'), key)); } catch (e) { end(reject, e); }
      });
    });
    req.on('timeout', () => { req.destroy(); end(reject, fail('MODELS_FAILED')); });
    req.on('error', () => end(reject, fail('MODELS_FAILED')));
    req.end();
  });
}

module.exports = { listModels, parseModels };
