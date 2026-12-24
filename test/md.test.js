'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { md } = require('../shared/md');

test('링크는 주소만: 한글·괄호·별표·문장부호가 안 따라붙음', () => {
  assert.equal(md('주소 https://x.com/a?b=1&c=2입니다.'), '주소 <a class="lk" href="https://x.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">https://x.com/a?b=1&amp;c=2</a>입니다.');
  assert.match(md('(https://ex.com/x_(y))'), /href="https:\/\/ex\.com\/x_\(y\)"[^]*<\/a>\)$/);
  assert.match(md('**https://ex.com/p**'), /^<b><a [^>]*href="https:\/\/ex\.com\/p"/);
  assert.match(md('[작성창 열기](https://x.com/compose/post)'), /<a class="lk" href="https:\/\/x\.com\/compose\/post"[^>]*>작성창 열기<\/a>/);
  assert.doesNotMatch(md('[클릭](javascript:alert(1))'), /<a /, 'http(s)만');
  assert.match(md('[글쓰기](https://x.com/intent/tweet?text=%EA%B8%B0%EB%A1%9D(Build%20in%20Public)%ED%95%98%EB%A0%A4)'), /href="https:\/\/x\.com\/intent\/tweet\?text=%EA%B8%B0%EB%A1%9D\(Build%20in%20Public\)%ED%95%98%EB%A0%A4"[^>]*>글쓰기<\/a>$/, '주소 속 괄호');
});

test('마크다운 모양: 굵게·코드·목록·제목·인용·선·코드 블록(복사), 나머지는 이스케이프', () => {
  const h = md('**굵게** `코드`\n1. 하나\n2. 둘\n- 점\n### 제목\n> 인용\n---\n```text\n<b>복사</b>\n```');
  assert.match(h, /<b>굵게<\/b> <code>코드<\/code>/);
  assert.match(h, /<ol class="md"><li>하나<\/li><li>둘<\/li><\/ol><ul class="md"><li>점<\/li><\/ul>/);
  assert.match(h, /<div class="mh">제목<\/div><div class="mq">인용<\/div><hr class="md">/);
  assert.match(h, /<button class="cbcopy"[^>]*>복사<\/button><pre><code>&lt;b&gt;복사&lt;\/b&gt;<\/code><\/pre>/);
  assert.equal(md('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(md('<img src=x onerror=alert(1)> "q"'), '&lt;img src=x onerror=alert(1)&gt; &quot;q&quot;');
  assert.equal(md('줄1\n줄2\n\n줄4'), '줄1\n줄2\n\n줄4', '일반 줄바꿈은 그대로');
});

test('기울임과 표: 셈의 별표는 그대로, 표는 둘째 줄이 맞을 때만, 안은 이스케이프', () => {
  assert.equal(md('*One house.* 그리고 *둘*!'), '<i>One house.</i> 그리고 <i>둘</i>!');
  for (const t of ['2*3*4', '2 * 3 * 4', 'a*b', '5* 별점, 4* 별점', '**']) assert.equal(md(t), t);
  assert.equal(md('**굵게** *기울임*'), '<b>굵게</b> <i>기울임</i>');
  const h = md('앞\n| 길 | 집 |\n|---|:-:|\n| **지금** | <b>x</b> |\n| 하나 |\n뒤');
  assert.match(h, /^앞<div class="mt"><table><thead><tr><th>길<\/th><th>집<\/th><\/tr><\/thead><tbody><tr><td><b>지금<\/b><\/td><td>&lt;b&gt;x&lt;\/b&gt;<\/td><\/tr><tr><td>하나<\/td><td><\/td><\/tr><\/tbody><\/table><\/div>뒤$/);
  assert.equal(md('| 표 아님 |\n| 그냥 글 |'), '| 표 아님 |\n| 그냥 글 |');
});
