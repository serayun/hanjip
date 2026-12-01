BEGIN TRANSACTION;
CREATE TABLE heads(source_id TEXT PRIMARY KEY, snapshot_id INTEGER);
INSERT INTO "heads" VALUES('fixture',2);
CREATE TABLE snapshots(
                  id INTEGER PRIMARY KEY, source_id TEXT, revision TEXT, project_id TEXT,
                  hash TEXT, payload TEXT, imported_at TEXT, UNIQUE(source_id,revision));
INSERT INTO "snapshots" VALUES(1,'fixture','v1','hanjip','3fc956e9b9d8bad5564544bdff7816893d550a24203914e267a9b1fef1eca774','{"brief_items":[{"approved":true,"category":"project_state","text":"보안 지적 정리 중"}],"conflicts":[],"content_sha256":"4f43130c0be0fda7acd10db58242e168ac5b8b809bd923a1e6557e652a5f64d4","project_id":"hanjip","revision":"v1","source_id":"fixture","source_observed_at":"2026-11-01T00:00:00Z","source_url":"fixture://approved","text":"한집 0.30 보안 지적 정리 중."}','2026-11-19T11:39:58.347555+00:00');
INSERT INTO "snapshots" VALUES(2,'fixture','v2','hanjip','e4646d6b9dfdd96ad0d4d65f94f9613c4aef2b6b35c2e7765ba0e7bd0201d62e','{"brief_items":[{"approved":true,"category":"project_state","text":"기억 플러그인 시작"}],"conflicts":[],"content_sha256":"1baa5e020bd79f7bacfd5339402406c649b4557e4123f9e41482ffc15f3dd1a5","project_id":"hanjip","revision":"v2","source_id":"fixture","source_observed_at":"2026-11-19T00:00:00Z","source_url":"fixture://approved","supersedes":"v1","text":"한집 0.32 병합. 기억 플러그인 시작."}','2026-11-19T11:39:58.349020+00:00');
COMMIT;
