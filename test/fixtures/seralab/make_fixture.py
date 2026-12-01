"""세라랩(Python 0.8.0) 원본 코드로 합성 Vault를 만들고, Node 이관 시험이 맞춰 볼 기준(golden)을 뽑는다.

개발할 때만 쓰는 도구다(한집 실행·시험엔 Python이 필요 없다 — 결과물인 *.sql·golden.json만 Git에 둔다).
사용: python3 make_fixture.py <seralab 저장소 경로> <출력 폴더>
합성 데이터만. 운영 Vault는 읽지도 쓰지도 않는다.
"""
import json, sqlite3, sys, tempfile, hashlib
from pathlib import Path

lab, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
sys.path.insert(0, str(lab))
from command_center import SeraStore            # noqa: E402
from long_term_memory import MemoryStore        # noqa: E402
from continuity_bridge import ContinuityBridge  # noqa: E402

tmp = Path(tempfile.mkdtemp(prefix='seralab-fixture-'))
s = SeraStore(tmp / 'vault')

# --- sera.sqlite: 작업 기록(사실·결정·할 일·인계·메모) ---
s.save_project(dict(id='hanjip', title='한집'))
s.save_project(dict(id='purrlight', title='Purrlight'))
f1 = s.save_record('fact', dict(project_id='hanjip', title='배포 방식', fact_key='release.channel', text='한집은 zip으로 배포한다',
                                observed_at='2026-10-01T00:00:00+00:00', source_type='direct_user_statement'))
s.correct(dict(item_id=f1['id'], correction='zip이 아니라 설치 파일', reason='방장이 정정', resulting_status='corrected',
               replacement=dict(title='배포 방식', fact_key='release.channel', text='한집은 설치 파일(exe)로 배포한다',
                                observed_at='2026-11-01T00:00:00+00:00', source_type='direct_user_statement')))
s.save_record('fact', dict(project_id='hanjip', title='가족방 포트', fact_key='hall.port', text='가족방 문은 8730 포트',
                           observed_at='2026-10-05T00:00:00+00:00', effective_until='2026-10-20T00:00:00+00:00'))
s.save_record('fact', dict(project_id='purrlight', title='상태', fact_key='status', text='Purrlight는 잠정 보류',
                           observed_at='2026-11-18T00:00:00+00:00'))
d1 = s.save_record('decision', dict(project_id='hanjip', decision='기억은 JSON 파일로', rationale='가볍게 시작', title='기억 저장 방식'))
s.save_record('decision', dict(project_id='hanjip', decision='기억은 SQLite로', rationale='출처·정정 이력이 필요', title='기억 저장 방식', supersedes=d1['id']))
s.save_record('loop', dict(project_id='hanjip', title='옛 연결 주소 닫기', type='next_action'))
done = s.save_record('loop', dict(project_id='hanjip', title='보안 지적 3개', type='bug'))
s.save_record('loop', dict(id=done['id'], state='completed', resolution='0.30.0에서 고침'))
s.save_record('handoff', dict(project_id='hanjip', title='11-19 인계', text='0.32.0 병합. 다음은 기억 플러그인.'))
n = s.save_record('note', dict(project_id='hanjip', title='메모', text='세라랩의 머리 + 가벼운 몸'))
s.lifecycle(dict(entity='record', id=n['id'], action='pin', category='always remember'))
gone = s.save_record('memory', dict(project_id='hanjip', title='지운 것', text='이건 지운 기억'))
s.lifecycle(dict(entity='record', id=gone['id'], action='delete'))
s.save_record('memory', dict(title='범위 없음', text='프로젝트가 없는 기억'))
s.ingest_bytes('talk.txt', '방장: 한집 기억을 옮기자\n멤버: 응 그러자'.encode(), project_id='hanjip')

# --- memory.sqlite: 장기 기억(출처 → 추출된 기억) ---
policy = {'schema': 1, 'sources': {}}
mem = MemoryStore.initialize(tmp / 'sidecar', policy)
def ingest(key, text, project='hanjip', revision='1'):
    src = dict(key=key, revision=revision, user_id='synthetic-user', project_id=project, text=text, locator='fixture:' + key, role='user')
    policy['sources'][key] = dict(local=True, external=False, user_id='synthetic-user', project_id=project, locator=src['locator'], role='user')
    (mem.root / 'allowlist.json').write_text(json.dumps(policy), encoding='utf-8')
    return mem.ingest(src)
ingest('pref-1', '기억해: 방장은 더블클릭 설치를 좋아한다')
ingest('pref-2', '기억해: 돈·공개·삭제는 방장이 정한다')
ingest('other-1', '기억해: Purrlight 창은 항상 위', project='purrlight')

# --- continuity.sqlite: 인계 스냅샷(개정판 2개) ---
croot = tmp / 'continuity'; croot.mkdir()
(croot / 'approved_scope.json').write_text(json.dumps({'sources': {'fixture': {'project_id': 'hanjip', 'source_url': 'fixture://approved', 'enabled': True}}}))
b = ContinuityBridge(croot)
p = dict(source_id='fixture', revision='v1', project_id='hanjip', source_url='fixture://approved', source_observed_at='2026-11-01T00:00:00Z',
         text='한집 0.30 보안 지적 정리 중.', brief_items=[dict(category='project_state', text='보안 지적 정리 중', approved=True)])
b.ingest(p)
b.ingest(dict(p, revision='v2', supersedes='v1', source_observed_at='2026-11-19T00:00:00Z', text='한집 0.32 병합. 기억 플러그인 시작.',
              brief_items=[dict(category='project_state', text='기억 플러그인 시작', approved=True)]))

# --- 내보내기: SQL 덤프(스키마+데이터, FTS 그림자 표는 빼고) + 기준값 ---
out.mkdir(parents=True, exist_ok=True)
KEEP = {'schema_version', 'records', 'revisions', 'corrections', 'messages', 'conversations', 'chunks', 'memories', 'sources', 'events', 'snapshots', 'heads'}
def dump(db, name):
    c = sqlite3.connect(db)
    skip = ('_fts_', '_fts')
    lines = [l for l in c.iterdump() if not any(('"' + t) in l or (' ' + t) in l for t in ()) ]
    keep = []
    for l in lines:
        if 'sqlite_sequence' in l or 'PRAGMA writable_schema' in l or "INSERT INTO sqlite_master" in l: continue
        if any(x in l for x in ('_fts_data', '_fts_idx', '_fts_content', '_fts_docsize', '_fts_config')): continue
        # 가져오기가 읽는 표의 줄만 남긴다(세라랩 기본 씨앗에 든 PC 경로·설정은 빼고)
        if l.startswith('INSERT INTO "') and l.split('"')[1] not in KEEP: continue
        if l.startswith('INSERT INTO "') and '_fts"' in l.split('VALUES')[0]: continue
        keep.append(l)
    (out / name).write_text('\n'.join(keep) + '\n', encoding='utf-8'); c.close()
dump(s.dbpath, 'sera.sql'); dump(mem.path, 'memory.sql'); dump(croot / 'continuity.sqlite', 'continuity.sql')

def sha(t): return hashlib.sha256(t.encode()).hexdigest()
c = sqlite3.connect(s.dbpath); c.row_factory = sqlite3.Row
recs = [dict(r) for r in c.execute('SELECT id,kind,project_id,title,body,revision FROM records ORDER BY id')]
golden = dict(
    seralab_version=(lab / 'VERSION').read_text().strip(),
    schema_versions=[r[0] for r in c.execute('SELECT version FROM schema_version ORDER BY version')],
    sera=dict(records=len(recs), revisions=c.execute('SELECT count(*) FROM revisions').fetchone()[0],
              corrections=c.execute('SELECT count(*) FROM corrections').fetchone()[0],
              messages=c.execute('SELECT count(*) FROM messages').fetchone()[0],
              by_kind={k: v for k, v in c.execute('SELECT kind,count(*) FROM records GROUP BY kind')},
              body_sha={r['id']: sha(r['body']) for r in recs},
              active={k: sorted(x['id'] for x in s.active_records(k)) for k in ('fact', 'decision', 'loop', 'handoff', 'note', 'memory')},
              current_facts=sorted((x.get('project_id') or '', x['fact_key'], x['id']) for x in s.current_facts())),
)
m = sqlite3.connect(mem.path)
golden['memory'] = dict(sources=m.execute('SELECT count(*) FROM sources').fetchone()[0], memories=m.execute('SELECT count(*) FROM memories').fetchone()[0],
                        body_sha={i: sha(bd) for i, bd in m.execute('SELECT id,body FROM memories ORDER BY id')})
k = sqlite3.connect(croot / 'continuity.sqlite')
golden['continuity'] = dict(snapshots=k.execute('SELECT count(*) FROM snapshots').fetchone()[0],
                            heads={sid: rev for sid, rev in k.execute('SELECT h.source_id,s.revision FROM heads h JOIN snapshots s ON s.id=h.snapshot_id')})
(out / 'golden.json').write_text(json.dumps(golden, ensure_ascii=False, indent=1, sort_keys=True) + '\n', encoding='utf-8')
print(json.dumps({k2: golden[k2] if k2 != 'sera' else {a: b2 for a, b2 in golden['sera'].items() if a != 'body_sha'} for k2 in golden if k2 != 'memory'}, ensure_ascii=False, indent=1))

# --- 한국어 검색어 풀기 기준(retrieval.py 원본 출력) ---
import retrieval  # noqa: E402
cases = ['한집에서 기억을 어떻게 옮기지?', 'RTX5080 설정값 알려줘', '"정확한 문장"', '세라랩의 배포 방식은 무엇인가요', '1,002건 처리했는지', '방장이 정한 것', 'v0.32.0 병합 뒤 오류 E1234']
(out / 'ko-golden.json').write_text(json.dumps([{'q': q, 'f': retrieval.extract_query_features(q)} for q in cases], ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
