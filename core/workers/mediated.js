'use strict';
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
        prompt: `[가족방 #${messageId} · ${String(message.from || '?')}]\n${message.text}` });
    } finally { tools.close(); }
    const evidence = tools.evidence(), after = before?.sha ? await take('after', before.sha, evidence.changedFiles) : undefined;
    return { summary: result.text, evidence: {
      changedFiles: evidence.changedFiles, commands: [], review: evidence.status === 'review' || !!after?.missing?.length,
      startSha: before?.sha, endSha: after?.sha, addedLines: after?.added, deletedLines: after?.deleted,
      model: chat.model, tokens: result.reservedTokens } };
  };
}

module.exports = { createMediatedWorker };
