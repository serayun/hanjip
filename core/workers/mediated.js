'use strict';
const { langNote } = require('../../shared/reply-lang');
const fs = require('node:fs');
const path = require('node:path');
const { createMediatedTools } = require('../mediated-tools');
const { runChatLoop } = require('../providers/chat-loop');

// C0 worker: reads the SeraTalk message itself, then runs the B4-b loop with B3a tools only.
// Evidence comes from the tools and optional host snapshots — never from the model's words.
function createMediatedWorker({ readMessage, permissions, chat, locale = 'en', snapshot,
  runLoop = runChatLoop, fs: io = fs } = {}) {
  if (typeof readMessage !== 'function' || typeof permissions?.canWrite !== 'function' || !chat || typeof chat !== 'object')
    throw Object.assign(new Error(), { code: 'WORKER_CONFIG' });
  return async function mediatedWorker({ messageId, folder, signal }) {
    const message = await readMessage(messageId);
    if (!message || typeof message.text !== 'string' || !message.text.trim() || message.room === 'cage')
      throw Object.assign(new Error(), { code: 'WORKER_MESSAGE' });
    if (typeof folder !== 'string' || !path.isAbsolute(folder) || permissions.canWrite(folder) !== true)
      throw Object.assign(new Error(), { code: 'WORKER_FOLDER' });
    io.mkdirSync(folder, { recursive: true });
    // snapshot(folder, { phase, start, files }) must return Git-commit evidence ({ sha, added, deleted, missing }) or undefined.
    // `missing` = reported files that are not in the end commit with the bytes on disk → needs review.
    const take = async (phase, start, files) => { try { return snapshot ? await snapshot(folder, { phase, start, files }) : undefined; } catch { return undefined; } };
    const before = await take('before');
    const tools = createMediatedTools({ workRoot: folder, permissions, locale, fs: io });
    let result;
    try {
      result = await runLoop({ ...chat, locale, signal, executeTool: tools.executeTool,
        prompt: `[가족방 #${messageId} · ${String(message.from || '?')}]\n${message.text}${langNote(locale)}` });
    } finally { tools.close(); }
    // 빈 답 + 바뀐 파일 없음은 "완료"가 아니다(23:13 1차 시험: 클로드가 빈손으로 완료 표시)
    if (!String(result?.text || '').trim() && !tools.evidence().changedFiles.length) throw Object.assign(new Error(), { code: 'WORKER_EMPTY' });
    const evidence = tools.evidence(), after = before?.sha ? await take('after', before.sha, evidence.changedFiles) : undefined;
    // 한도로 끝까지 못 한 답: 부분 답은 남기고, 첫 줄 표시로 자동 진행이 체크하지 않게(교차 검토 P1-1)
    const summary = result.incomplete && !/^\s*⛔ 한도로 멈춤/.test(result.text) ? `⛔ 한도로 멈춤 — 끝까지 못 했어요\n${result.text}` : result.text;
    return { summary, evidence: {
      changedFiles: evidence.changedFiles, commands: [], review: evidence.status === 'review' || !!after?.missing?.length || result.incomplete === true,
      startSha: before?.sha, endSha: after?.sha, addedLines: after?.added, deletedLines: after?.deleted,
      model: chat.model, tokens: result.reservedTokens } };
  };
}

module.exports = { createMediatedWorker };
