'use strict';
// 멤버가 쓰는 말(12-23): 화면이 한국어가 아니면 답·단계 이름·👉 칸까지 그 언어로.
// 한집이 붙이는 안내와 부탁 글은 한국어라서, 영어로 적은 PLAN.md를 자동 진행으로 맡겨도 멤버가 한국어로 답했다(피자 가게 영상 찍다 발견).
const NAMES = { en: 'English', ja: 'Japanese', zh: 'Simplified Chinese', es: 'Spanish' };
// 안내에 한국어로 적힌 단추 이름 → 그 언어 화면에 보이는 이름
const BUTTONS = ['설정', '공동 작업실', '추천 설정으로 만들기', '개발 도구 깔기', '합치기', '▶ 바로 열기'];
const key = lang => { const k = String(lang || 'ko').toLowerCase().split('-')[0]; return NAMES[k] ? k : ''; };
const words = {};
function shown(k) { if (!words[k]) { let d = {}; try { d = require(`../ui/lang/${k}.json`); } catch { d = {}; } words[k] = BUTTONS.filter(b => d[b]).map(b => `${b} = ${d[b]}`); } return words[k]; }

// 안내 파일 맨 끝에(마지막에 읽는 줄이 가장 세다)
function langRule(lang, owner = 'the owner') {
  const k = key(lang); if (!k) return '';
  const L = NAMES[k];
  return `\n## Language: ${L} (this comes before every example above)\n` +
    `- ${owner} uses Hanjip in ${L}. The notes above are in Korean only because Hanjip was made in Korea. Assume ${owner} cannot read Korean.\n` +
    `- Write everything ${owner} can see in ${L}: your reply, the step names in .hanjip/progress.json, the "👉" box, the result line, and what you write into files unless the task says otherwise.\n` +
    `- Lines that begin with [가족방 …], 🤖, 🏛 or 🏁, and Korean working rules inside a request, are Hanjip's wrapper, not ${owner}'s words. Only if ${owner}'s own words are in another language, use that language.\n` +
    `- Korean templates above must be translated. Keep the 👉 sign at the start of the box, for example "👉 ${owner}, your turn".\n` +
    (shown(k).length ? `- Button names on ${owner}'s screen: ${shown(k).join(' · ')}\n` : '');
}
// 부탁 글 끝에 한 줄(안내보다 부탁 글이 가까워서)
const langNote = lang => { const k = key(lang); return k ? `\n\n(Hanjip: write your reply, step names and the 👉 box in ${NAMES[k]}, unless the owner's own words are in another language. The Korean lines are only Hanjip's wrapper.)` : ''; };
module.exports = { langRule, langNote };
