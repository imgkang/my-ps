// SQLite 초기화 및 스키마 (다중 사용자).
//
// 설계 노트: 전체 데이터는 사용자별 data_bundle 한 행에 JSON 으로 보관한다
// (= 기존 Google Drive mypm-data.json 과 동일 구조, 사용자별로 분리).
// 조회/질의가 필요한 영역(종목 검색, 디바이스 토큰, 가격 알림)만 정규화 테이블로 둔다.
//
// ⚠️ 기존(단일 사용자) DB 는 `npm run migrate` 로 먼저 이관해야 한다.
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { env } from './env.js';

mkdirSync(dirname(env.DB_PATH), { recursive: true });

export const db = new Database(env.DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  -- 사용자 (구글 로그인). google_sub = 구글 고유 ID.
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    google_sub TEXT UNIQUE,
    email      TEXT NOT NULL UNIQUE,
    name       TEXT,
    created_at TEXT NOT NULL
  );

  -- 서버 메타 (토큰 서명 비밀키 등 단일 키/값).
  CREATE TABLE IF NOT EXISTS app_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- 로그인 허용 이메일 (구글 로그인 화이트리스트). 관리자 화면에서 추가/삭제.
  -- 기존 .env ALLOWED_EMAILS 값은 서버 시작 시 이 테이블로 자동 시딩된다.
  CREATE TABLE IF NOT EXISTS allowed_emails (
    email    TEXT PRIMARY KEY,   -- 소문자 정규화된 이메일
    note     TEXT,               -- 메모(예: "처남", "회사 동료")
    added_at TEXT NOT NULL
  );

  -- 사용자별 전체 데이터 번들 (Drive 의 mypm-data.json 과 동일 구조).
  CREATE TABLE IF NOT EXISTS data_bundle (
    user_id    INTEGER PRIMARY KEY,
    version    INTEGER NOT NULL DEFAULT 0,
    json       TEXT    NOT NULL DEFAULT '{}',
    updated_at TEXT    NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 종목 마스터 (update_tickers.py 결과 적재). 클라이언트 검색 + 서버 검색 공용. (사용자 무관 공용 데이터)
  CREATE TABLE IF NOT EXISTS tickers (
    t       TEXT NOT NULL,            -- ticker/symbol
    n       TEXT,                     -- english name
    k       TEXT,                     -- korean name
    e       TEXT,                     -- exchange
    c       TEXT NOT NULL,            -- country (KR/US/...)
    y       TEXT,                     -- type (EQ/ETF/IDX/...)
    PRIMARY KEY (t, c)
  );
  CREATE INDEX IF NOT EXISTS idx_tickers_country ON tickers(c);

  -- 푸시 디바이스 토큰 (platform: ios=APNs, android=FCM, web=미지원)
  CREATE TABLE IF NOT EXISTS devices (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    platform   TEXT NOT NULL DEFAULT 'ios',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);

  -- 가격 알림 규칙
  CREATE TABLE IF NOT EXISTS alerts (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    app        TEXT NOT NULL,          -- mypm | nonk | kd
    code       TEXT NOT NULL,          -- 종목 코드/티커
    name       TEXT,
    op         TEXT NOT NULL,          -- '>=' | '<=' (목표가 도달 방향)
    threshold  REAL NOT NULL,
    active     INTEGER NOT NULL DEFAULT 1,
    last_fired TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_alerts_user ON alerts(user_id);

  -- 성과측정 스냅샷 (배포마다 1회 누적: 프론트 크기 + 인출 계산속도)
  CREATE TABLE IF NOT EXISTS bench_runs (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    sha     TEXT NOT NULL,
    version TEXT,
    ts      TEXT NOT NULL,
    json    TEXT NOT NULL
  );

  -- 사용자별 파생상태 스냅샷 (서버 선계산 결과: 계좌평가/XIRR/총액 등). 클라는 이걸 받아 표시만.
  CREATE TABLE IF NOT EXISTS derived (
    user_id      INTEGER PRIMARY KEY,
    data_version INTEGER NOT NULL DEFAULT 0,
    priced_at    TEXT,
    json         TEXT NOT NULL DEFAULT '{}',
    updated_at   TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 사용자 능동 참여도 누계 (engagement). 점수화 입력.
  CREATE TABLE IF NOT EXISTS user_activity (
    user_id     INTEGER PRIMARY KEY,
    last_active TEXT,
    req_count   INTEGER NOT NULL DEFAULT 0,   -- 인증요청 누계(패시브)
    save_count  INTEGER NOT NULL DEFAULT 0,   -- 능동 저장(PUT /api/sync) 누계
    fg_seconds  INTEGER NOT NULL DEFAULT 0,   -- 포그라운드 체류초 누계
    nav_count   INTEGER NOT NULL DEFAULT 0,   -- 탭/앱 전환 누계
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 일자별 활동 롤업 (윈도 집계용, 카디널리티 = 사용자 × 활동일).
  CREATE TABLE IF NOT EXISTS activity_daily (
    user_id INTEGER NOT NULL,
    day     TEXT NOT NULL,               -- YYYY-MM-DD (UTC)
    saves   INTEGER NOT NULL DEFAULT 0,
    fg_sec  INTEGER NOT NULL DEFAULT 0,
    navs    INTEGER NOT NULL DEFAULT 0,
    feats   TEXT NOT NULL DEFAULT '',    -- 사용 기능 토큰 set(csv) — breadth용
    PRIMARY KEY (user_id, day),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 자동 계좌기록 스냅샷 (서버 소유, 주 1회 마감 후 cron 이 append/upsert).
  -- 클라이언트는 GET 으로 읽기만 한다(data_bundle 통째 덮어쓰기와 무관 → 동기화 충돌 없음).
  -- app: 'mypm'(연금) | 'kd'(KDeal) | 'nk'(NonK) = MARKET_CONFIG.snapKey 와 동일 규칙.
  CREATE TABLE IF NOT EXISTS account_snapshots (
    user_id    INTEGER NOT NULL,
    app        TEXT NOT NULL,            -- 'mypm' | 'kd' | 'nk'
    day        TEXT NOT NULL,            -- 'YYYY-MM-DD' (스냅샷 날짜, 주 1회)
    accounts   TEXT NOT NULL,            -- {accId: value} JSON (계좌별 평가금액)
    total      REAL NOT NULL,            -- 활성계좌 평가금액 합
    priced_at  TEXT,                     -- 적용 시세 시각
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, app, day),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- 사용자가 이름을 붙여 저장한 전체 데이터 백업 (data_bundle 과 같은 형식의 JSON 사본).
  -- 동기화(data_bundle)와 별개 — 사용자가 원할 때 불러와 현재 데이터를 되돌린다.
  CREATE TABLE IF NOT EXISTS data_backups (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    name       TEXT NOT NULL,
    json       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    app_ver    TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_data_backups_user ON data_backups(user_id, created_at);
`);

// 구(舊) 단일 사용자 스키마 감지 → 마이그레이션 유도.
// (기존 DB 에는 data_bundle 이 이미 id 기반으로 존재하므로 위 CREATE IF NOT EXISTS 가 무시됨)
const bundleCols = db.prepare('PRAGMA table_info(data_bundle)').all() as { name: string }[];
if (!bundleCols.some((c) => c.name === 'user_id')) {
  throw new Error(
    '[db] 구버전(단일 사용자) 스키마가 감지되었습니다.\n' +
      '     먼저 `npm run migrate` 를 실행해 다중 사용자 스키마로 이관하세요.'
  );
}

// 앱 토큰 서명용 비밀키 — DB 에 1회 생성·영속(서버 재시작/이전에도 토큰 유지).
export function getTokenSecret(): string {
  const row = db.prepare("SELECT value FROM app_meta WHERE key = 'token_secret'").get() as
    | { value: string }
    | undefined;
  if (row) return row.value;
  const secret = randomBytes(32).toString('hex');
  db.prepare("INSERT INTO app_meta (key, value) VALUES ('token_secret', ?)").run(secret);
  return secret;
}

export type BundleRow = { version: number; json: string; updated_at: string };
