'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

// C1: the only places a real model call may go. Anything not listed here is refused by chat-loop.
const NAME = /^[a-z][a-z0-9-]{1,31}$/;
const DEFAULT_FILE = path.join(__dirname, '..', '..', 'config', 'providers.json');
const fail = code => Object.assign(new Error(code), { code });

function checkProvider(entry) {
  if (!entry || typeof entry !== 'object' || !NAME.test(entry.name) || typeof entry.baseUrl !== 'string') return null;
  let url;
  try { url = new URL(entry.baseUrl); } catch { return null; }
  // https only, plain host name, no credentials/query/fragment, no IP literals (no "internal" targets by config).
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port ||
      net.isIP(url.hostname.replace(/^\[|\]$/g, '')) || !/^[a-z0-9.-]+$/.test(url.hostname) || !url.hostname.includes('.')) return null;
  return Object.freeze({ name: entry.name, label: typeof entry.label === 'string' ? entry.label.slice(0, 40) : entry.name,
    baseUrl: url.href.replace(/\/$/, ''), host: url.hostname });
}

function loadProviders(file = DEFAULT_FILE, io = fs) {
  let data;
  try { data = JSON.parse(io.readFileSync(file, 'utf8')); } catch { throw fail('PROVIDER_REGISTRY'); }
  const seen = new Set(), list = [];
  for (const entry of Array.isArray(data?.providers) ? data.providers : []) {
    const ok = checkProvider(entry);
    if (!ok || seen.has(ok.name)) throw fail('PROVIDER_REGISTRY'); // one bad row = refuse the whole file
    seen.add(ok.name); list.push(ok);
  }
  return Object.freeze(list);
}

// Returns what chat-loop needs: { provider, baseUrl }. chat-loop re-checks both against the shipped file itself.
function resolveProvider(list, name) {
  const found = Array.isArray(list) && typeof name === 'string' ? list.find(p => p.name === name) : null;
  if (!found) throw fail('PROVIDER_UNKNOWN');
  return Object.freeze({ name: found.name, provider: found.name, baseUrl: found.baseUrl });
}

// Vertex AI(1.12.5): 주소에 GCP 프로젝트가 들어가서 목록 파일에 통째로 못 적는다. 목록의 vertex 주소 + 정해진 모양의 꼬리만 허락.
// 프로젝트 이름 모양은 core/gemini-auth.js와 같음. 위치는 global만(주소 host가 목록과 같게).
const VERTEX_PROJECT = /^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|\d{6,20})$/;
function vertexBaseUrl(entry, project) {
  if (!entry || entry.name !== 'vertex' || typeof project !== 'string' || !VERTEX_PROJECT.test(project)) return null;
  return `${entry.baseUrl}/projects/${project}/locations/global/endpoints/openapi`;
}

module.exports = { loadProviders, resolveProvider, checkProvider, vertexBaseUrl, NAME };
