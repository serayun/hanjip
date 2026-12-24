importScripts('common.js');
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'hj-page', title: '한집으로 이 페이지 보내기', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'hj-sel', title: '한집으로 고른 글 보내기', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'hj-link', title: '한집으로 이 링크 보내기', contexts: ['link'] });
  });
});
const badge = async (text, color) => { await chrome.action.setBadgeBackgroundColor({ color }); await chrome.action.setBadgeText({ text }); setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000); };
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const body = info.menuItemId === 'hj-link'
    ? { text: '🔗 링크 보냄', url: info.linkUrl, title: info.selectionText || '' }
    : { text: info.menuItemId === 'hj-sel' ? '✂️ 고른 글 보냄' : '📎 페이지 보냄', url: tab?.url || info.pageUrl, title: tab?.title || '', selection: info.selectionText || '' };
  if (!/^https?:/i.test(String(body.url || ''))) { delete body.url; }
  try { await HJ.call('send', body); await badge('✓', '#2f6f5e'); }
  catch (e) { await badge('!', '#b3261e'); console.warn('한집:', e.message); }
});
