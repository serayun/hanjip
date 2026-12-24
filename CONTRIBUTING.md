# Contributing to Hanjip

**English** · [한국어](#한국어)

Thanks for helping. Hanjip is free and open source (MIT), and it is meant to be reshaped by its users and their own AI. Small, focused pull requests are the easiest to review.

**Our one ask:** if you make Hanjip better for yourself, please send that improvement back as a pull request so everyone gets it. It isn't a license requirement — MIT doesn't require it — just how we'd like to build Hanjip: together.

## Before you start
- Questions and ideas: [GitHub Discussions](https://github.com/serayun/hanjip/discussions) (the same posts appear at [serayun.com/hanjip/community](https://serayun.com/hanjip/community/)).
- Bugs: open an issue with the **Bug report** form. In Hanjip, Status tab → *Copy status info* gives you a safe summary (no keys, folder paths or chats).
- Security problems: please don't open a public issue. Use GitHub's **Report a vulnerability** (Security tab) instead.

## Ground rules
- **Node.js built-in modules only.** No runtime dependencies. Hanjip has to start with nothing but Node 22+.
- **Tests run per file:** `for f in test/*.test.js; do node "$f" || break; done`. Add or update a test with every change.
- **Screen text** lives in `ui/index.html` (Korean source). After changing it, run `node pc/i18n-extract.cjs` and add the new lines to `ui/lang/en.json`, `ja.json`, `zh.json` and `es.json`. `test/i18n.test.js` checks that nothing is missing.
- **Never commit keys, tokens, passwords, personal data or your own PC paths.** Run a secret scanner (for example gitleaks) before you push.
- One topic per pull request. Explain what changed and how you tested it.

## Plugins (`plugins/`)
New plugins are welcome. `plugins/board/` is the smallest complete one to copy (`plugin.json`, a server module wired in `app.js` and `web.js`, and a `*-ui.js` file). Every plugin follows these rules:

1. **Off until the owner turns it on**, and it explains in `plugin.json` what it uses (network, files, AI calls).
2. **A person approves anything that spends money, publishes or deletes for good.** Show what will happen and wait for the owner's click; keep a daily cap on anything automatic.
3. **Official APIs only**, with the user's own credentials (BYOK). No scraping, no unofficial endpoints, no driving a website in a hidden browser.
4. **Secrets stay in the key store** (`core/keys.js`), never in config files, logs, errors or API responses. Errors return short codes, not a server message with a credential in it.
5. **Respect each service's terms**, including automation and rate limits. If the terms don't allow it, it doesn't go in.

## Reviews
Maintainers review for real risks first: leaked keys, data loss, costs beyond the user's limits, or private content getting out. Style comments are suggestions. Expect at most two review rounds per pull request.

---

## 한국어

도와주셔서 고마워요. 한집은 무료·오픈소스(MIT)이고, 쓰는 사람이 자기 AI와 함께 고쳐 쓰라고 만든 뼈대예요. 작고 한 가지에 집중한 PR이 검토하기 가장 쉬워요.

**부탁 하나:** 자신을 위해 한집을 더 좋게 고쳤다면, 모두가 함께 쓸 수 있게 개선한 내용을 PR로 보내 주세요. 라이선스 조건은 아니에요(MIT는 요구하지 않아요). 한집을 함께 만들고 싶은 우리 마음이에요.

**시작 전에**
- 질문·아이디어: [GitHub Discussions](https://github.com/serayun/hanjip/discussions) (같은 글이 [serayun.com/hanjip/community](https://serayun.com/hanjip/community/)에도 보여요).
- 버그: **버그 신고** 양식으로 이슈를 열어 주세요. 한집 상태 탭 → *상태 정보 복사*를 붙이면 돼요(열쇠·폴더 경로·대화는 안 들어가요).
- 보안 문제: 공개 이슈 대신 GitHub **Report a vulnerability**(Security 탭)로 알려 주세요.

**기본 규칙**
- Node.js 기본 모듈만. 외부 런타임 의존성 없음.
- 시험은 파일마다 따로: `for f in test/*.test.js; do node "$f" || break; done`. 바꾼 만큼 시험도.
- 화면 문구는 `ui/index.html`(한국어 원문) → `node pc/i18n-extract.cjs` → `ui/lang/{en,ja,zh,es}.json`에 번역 추가.
- 열쇠·토큰·비밀번호·개인 정보·내 PC 경로는 절대 커밋하지 않기. 올리기 전에 비밀 검사(gitleaks 등).

**플러그인 규칙** (가장 작은 본보기: `plugins/board/`)
1. **방장이 켜기 전엔 꺼져 있고**, `plugin.json`에 무엇을 쓰는지(인터넷·파일·AI 호출) 적기.
2. **돈·공개·영구 삭제는 사람이 승인.** 무엇이 일어날지 보여 주고 방장 클릭을 기다리기. 자동으로 하는 일엔 하루 상한.
3. **공식 API만**, 사용자 본인 자격 증명(BYOK)으로. 화면 긁기·비공식 경로·숨은 브라우저 조작은 받지 않아요.
4. **비밀은 키 보관함에만**(`core/keys.js`). 설정 파일·기록·오류·응답에 남기지 않기. 오류는 짧은 코드로.
5. **각 서비스 약관**(자동화·호출 한도) 준수. 약관이 허락하지 않으면 넣지 않아요.
