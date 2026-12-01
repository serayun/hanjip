'use strict';
const fail = (message, code = 'BAD_INPUT') => { throw Object.assign(new Error(message), { code }); };
function taskFields(member, args, current, members) {
  const next = { ...current };
  for (const [input, field] of [['assignee', 'owner'], ['reviewer', 'reviewer']]) {
    if (args[input] === undefined) continue;
    if (member.role !== 'owner') fail('담당·검토자 변경은 방장만 할 수 있어.', 'FORBIDDEN');
    const name = args[input];
    if (name !== '' && (typeof name !== 'string' || !members.some(m => m.name === name && m.role !== 'guest' && !m.disabled))) fail('없는 담당·검토자');
    next[field] = name || null;
  }
  if (next.owner && next.owner === next.reviewer) fail('담당과 검토자는 다른 사람으로 골라 줘.');
  if (args.stage !== undefined) {
    if (!['none', 'implemented', 'applied'].includes(args.stage)) fail('잘못된 적용 단계');
    if (member.role !== 'owner' && (args.stage === 'applied' || (current.stage === 'applied' && args.stage !== 'applied'))) fail('실제 적용 확인·변경은 방장만 할 수 있어.', 'FORBIDDEN');
    next.stage = args.stage;
  }
  if (args.needs_owner !== undefined) {
    if (typeof args.needs_owner !== 'boolean') fail('결정 필요는 참/거짓으로 지정해 줘.');
    next.needs_owner = args.needs_owner;
  }
  if (args.hub_url !== undefined) {
    if (typeof args.hub_url !== 'string' || args.hub_url.length > 1000 || /\s/.test(args.hub_url)) fail('hub 링크 형식 오류');
    if (args.hub_url) {
      let url; try { url = new URL(args.hub_url); } catch { fail('hub 링크 형식 오류'); }
      if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password ) fail('https://github.com/ 링크만 쓸 수 있어');
    }
    next.hub_url = args.hub_url;
  }
  return next;
}
// Additive read-time defaults: opening an old database never rewrites its tasks.
function taskView(t, now = Date.now()) {
  const since = Date.parse(t.created || t.updated);
  return { ...t, reviewer: t.reviewer || null, stage: t.stage || 'none', needs_owner: !!t.needs_owner,
    hub_url: t.hub_url || '', review_due: t.status !== 'done' && Number.isFinite(since) && now - since >= 14 * 86400e3 };
}
function requireAssignee(t) {
  if (['taken', 'stuck'].includes(t.status) && !t.owner) fail('진행 중·막힘에는 담당을 지정해 줘.');
}
module.exports = { taskFields, taskView, requireAssignee, fail };
