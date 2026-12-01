'use strict';
// 지니 가족방 길(Gemini CLI)의 로그인 방식 고르기("api 연결", 11-25 업데이트가 막혀 정식으로 옮김).
// - hanjip.json 식구 설정의 familyVertex = { credentials: "<ADC json 절대 경로>", project: "<GCP 프로젝트>", location?: "global" }
//   이 있고 그 파일이 실제로 있으면 Vertex AI(구글 클라우드 크레딧)로, 아니면 지금처럼 Gemini API 키로.
// - 경로·프로젝트 번호는 이 PC 설정(.local)에만 있고 코드·Git에는 없다. 키 파일 내용은 읽지 않고 경로만 넘긴다.
const path = require('node:path');

const PROJECT_RE = /^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|\d{6,20})$/;
const LOCATION_RE = /^[a-z0-9-]{2,30}$/;

function vertexSettings(v) {
  if (!v || typeof v !== 'object') return null;
  const credentials = typeof v.credentials === 'string' ? v.credentials.trim() : '';
  const project = typeof v.project === 'string' ? v.project.trim() : String(v.project ?? '').trim();
  const location = typeof v.location === 'string' && v.location.trim() ? v.location.trim() : 'global';
  if (!credentials || !path.isAbsolute(credentials) || !/\.json$/i.test(credentials)) return null;
  if (!PROJECT_RE.test(project) || !LOCATION_RE.test(location)) return null;
  return { credentials, project, location };
}

// exists(path) → bool. readKey() → Gemini API 키(없으면 throw/빈 값). home → 한집 전용 Gemini 집 폴더.
function geminiAuth({ vertex, exists, readKey, home }) {
  const v = vertexSettings(vertex);
  const useVertex = !!(v && exists(v.credentials));
  const type = useVertex ? 'vertex-ai' : 'gemini-api-key';
  const base = { USERPROFILE: home, HOME: home, GEMINI_CLI_HOME: home, GEMINI_DEFAULT_AUTH_TYPE: type };
  return {
    type,
    useVertex,
    configured: !!v,
    settings: { security: { auth: { selectedType: type }, folderTrust: { enabled: false } }, selectedAuthType: type },
    dotenv: useVertex ? `GOOGLE_GENAI_USE_VERTEXAI=true\nGOOGLE_APPLICATION_CREDENTIALS=${v.credentials}\nGOOGLE_CLOUD_PROJECT=${v.project}\nGOOGLE_CLOUD_LOCATION=${v.location}\n` : null,
    env: () => useVertex
      ? { ...base, GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_APPLICATION_CREDENTIALS: v.credentials, GOOGLE_CLOUD_PROJECT: v.project, GOOGLE_CLOUD_LOCATION: v.location }
      : { ...base, GEMINI_API_KEY: readKey() },
  };
}

module.exports = { geminiAuth, vertexSettings };
