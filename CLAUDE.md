# My PM - Claude 작업 규칙

## UI 작업 규칙
- **화면 구성(레이아웃/UI)이 바뀌면 항상 스크린샷을 먼저 보여줄 것**
  - Playwright(전역 설치) + Chromium(`/opt/pw-browsers`)으로 캡처
  - 로컬 정적 서버로 띄운 뒤 해당 화면을 캡처하여 `SendUserFile`로 전달
- **그래프 값 정보는 항상 '그래프 카드 안'(그래프 바로 아래 정보 카드)에 표시** (그래프 위에 떠 있는 툴팁·화면을 덮는 하단 패널 금지)
  - `js/chart-bottom-tip.js` 가 `Chart.defaults.plugins.tooltip` 을 `enabled:false` + `external`(카드)로 전역 설정하고,
    휴대폰용 공통 스타일(세로 격자 제거·x축 글자 눕히지 않고 띄엄띄엄·점 없는 부드러운 선·둥근 막대·동그라미 범례)과
    선택 시점 세로 기준선을 모든 그래프에 적용
  - 새 그래프는 `tooltip.callbacks`(title/label)만 지정하면 자동으로 카드 표시. `enabled:true` 나 별도 떠 있는 툴팁을 넣지 말 것
  - onClick 으로 직접 정보를 만드는 그래프는 `chartBottomTip.showCard(chart, {title, sub, total, rows, at})` 를 호출
  - 공통 스타일을 빼야 하는 그래프만 `options.mypmTheme = false`
  - Chart.js 를 쓰는 새 HTML 페이지는 chart.js 바로 다음에 `js/chart-bottom-tip.js?v=` 를 로드할 것

- **글자 크기는 `font-size:var(--fN,Npx)` 형식으로 쓸 것** (예: `font-size:var(--f12,12px)`, 12.5px → `var(--f12-5,12.5px)`)
  - index.html 상단 `<style id="fsScale">` 가 휴대폰(≤640px)·설정「글자 크기(작게/보통/크게)」에 따라 `--fN` 을 바꿔 한 번에 키움
  - 맨 `font-size:12px` 로 쓰면 글자 크기 설정이 적용되지 않음

## 커밋 방식
- 변경 요청 완료 시 **main 브랜치에 직접 커밋 후 push**
- 커밋 전 세 파일(`index.html`, `NonK.html`, `KDeal.html`) 모두 patch 버전 +0.001 올릴 것  
  예: `v0.101` → `v0.102`
- **`sw.js`의 `CACHE_NAME`도 반드시 동일 버전으로 함께 올릴 것**  
  예: `mypm-v0.101` → `mypm-v0.102` (올리지 않으면 브라우저 캐시가 갱신 안 됨)
- **공유 자산 캐시버스팅**: `NonK.html`/`KDeal.html`의 `market-core.js?v=` 및
  `market.css?v=` 쿼리와 `sw.js` ASSETS의 동일 쿼리도 **버전과 함께 올릴 것**.
  (HTML이 `market-core.js`의 함수에 강하게 의존 — SW가 옛 버전 JS를 섞어 서빙하면
  `Render` 등이 undefined가 되어 화면이 빈 채로 멈춤. 쿼리를 올려야 항상 일치.)
- 작업 완료 후 커밋된 버전 번호를 사용자에게 알릴 것

## 현재 버전
`v0.922` (MyPM / NonK / KDeal 공통)

## 가족여행 앱(/trip) 버전 — MyPM 과 별도 관리
- 여행앱은 MyPM 과 **완전히 별개 프로그램**. 버전도 따로 매긴다.
- 현재 버전: `v0.022` — 기준값은 `server/src/trip.ts` 의 `TRIP_VERSION`
- 여행앱 변경 시 `TRIP_VERSION` 만 +0.001 (`v0.001` → `v0.002`). 프론트(`server/private/trip/`, 비공개·미커밋)에
  버전 표기가 있으면 같은 값으로 맞추도록 사용자에게 안내.
- 여행앱만 바뀐 커밋에서는 **MyPM 버전(index/NonK/KDeal/sw.js)을 올리지 않는다.**
  반대로 MyPM 파일(`sw.js` 등)을 건드리면 MyPM 버전 규칙을 따른다.
- 여행앱 화면 파일(index.html·trip-data.js)은 예약정보 때문에 **git 에 넣지 않는다.** 사용자가 `admin.html` "여행앱 파일" 카드에서 직접 업로드(서버 `private/trip/` 저장, 이전본 `.backup/` 5개). 프론트 수정본을 만들면 업로드하도록 안내.
- **일정은 서버 DB**(trip_schedule)로 옮겨져 소유자가 앱에서 직접 편집(「일정 편집」). trip-data.js 는 DB 일정이 없을 때의 초기값일 뿐. 예약 영수증은 `private/trip-receipts/`(git 제외), 로그인 멤버만 열람.
- 계정(MyPM 허용목록 + 여행 멤버)은 `admin.html` "계정 관리" 한 화면에서 관리. 소유자(`OWNER_EMAIL`)는 기본으로 둘 다 허용.
- 커밋 메시지에 `(trip v0.xxx)` 로 표기하고, 완료 후 여행앱 버전을 사용자에게 알릴 것.

## 모바일 앱(mobile/) — Expo(React Native), iOS·Android
- **방향(확정): Expo 코드 하나로 통일** — 아이폰·안드로이드·PC(웹 빌드)를 모두 `mobile/` 코드로. 기존 웹앱(index.html·NonK·KDeal)은 전환 완료 후 폐기
  - 전환 기간: 화면을 하나씩 앱으로 옮기고, 웹은 그대로 유지(버그 수정만). **새 기능은 앱(mobile/)에 만든다**
  - 아직 옮기지 않은 화면은 앱에서 웹 화면을 띄움(`WebPanel`, `?app=1&tab=X`)
  - 화면은 휴대폰 기준으로 만들되, 나중에 PC 웹 빌드에서도 넓은 화면에 무리 없게(최대 폭 등) 고려
- 웹앱과 같은 서버·계정·데이터 사용. 상세: `mobile/README.md`
- **계산 나누기**: 핵심 계산식은 서버(`server/src/compute/`, 비공개), 단순 집계는 앱에서
  - 서버: XIRR·평가액·원금 출처(세공/퇴직금/안세공)·수익률(Dietz 등)·미래 예상·인출 시뮬레이션·세금 등 **우리만의 규칙이 들어간 계산**
    → `/api/derived` 등에 넣어 앱은 받아서 표시만
  - 앱: 기록을 **더하기·묶기·정렬·필터·표시 형식** 하는 정도(연도별 합계, 목록 그룹 등)는 앱에서 직접 해도 됨
  - 서버 계산은 데이터가 바뀔 때(동기화·시세 갱신) 한 번 해서 저장해 두므로(`derived` 테이블) 조회 부담은 거의 없음
- **앱의 데이터 수정은 서버 편집 API로 한 건씩** (`server/src/routes/mypm-edit.ts`, 예: `POST /api/mypm/deposits`)
  - 지금 있는 것: 입출금 `POST /api/mypm/deposits`, 계좌기록 `POST /api/mypm/records`, 배당기록 `POST /api/mypm/dividends`, 매수·매도 `POST /api/mypm/trades`, 현금 조정·잔액 맞추기 `POST /api/mypm/cash`, 과거 기록 일괄·계좌이전은 deposits 의 op `bulk`/`transfer`/`transferEdit`, 연간 적립 계획 `POST /api/mypm/plan`(add/update/delete/rate/retire). 조회용 계산은 `routes/mypm-view.ts`, 연간계획 화면 계산은 `GET /api/mypm/annual`(`compute/annual.ts`), 인출계획은 조회 `GET /api/mypm/withdrawal`·편집 `POST /api/mypm/wdplan`(settings/periods/income/housing, 시나리오 scenSave/scenLoad/scenRename/scenDelete/scenMove, `compute/wdplan.ts`·`compute/wdscen.ts`), 시나리오 비교 `POST /api/mypm/wdcompare`, 선택한 해 항목별 계산식 `GET /api/mypm/wdyear?y=`(`compute/wdyear.ts`), 인출기록 조회 `GET /api/mypm/wdrec`(`compute/wdrec.ts`)·편집 wdplan op `recConfirm`/`recDelete`/`recDay` — 기록은 `mypm.wdRecords`(앱 전용, 웹 저장 때 `routes/sync.ts` 가 보존), 확정한 실제 인출액은 `withdrawal.ts` 시뮬레이션에 반영
  - 앱은 번들 전체를 `PUT /api/sync` 하지 않는다(웹의 최신 데이터를 덮어쓸 위험). 서버가 최신 번들에 반영·version+1·derived 재계산
  - 웹 저장과 같은 연동 처리(현금·거래내역 등)를 서버 쪽에도 똑같이 넣을 것. 웹은 화면 복귀 시 새 버전을 받아 감
- 앱 버전은 `mobile/app.json` 의 `version` 으로 따로 관리. 앱만 바뀐 커밋에서는 MyPM 버전을 올리지 않는다
  (server/·index.html 등 MyPM 파일을 함께 바꾸면 MyPM 버전 규칙을 따른다)
- 확인: `cd mobile && npx tsc --noEmit`, 화면은 `EXPO_OFFLINE=1 npx expo export --platform web` 결과를 Playwright(iPhone 15)로 캡처
- 서버는 `/mobile/` 을 웹으로 서빙하지 않는다(`server/src/server.ts` allowedPath)

## 배포 구조 (중요)
`mypm.growpension.com`은 **GitHub Pages가 아닌 집 Windows PC**에서 서빙된다.
- 집 PC의 `C:\Users\강민구\mypm\` 저장소를 Node 서버(`server/`)가 정적 파일로 서빙
- Cloudflare Tunnel → cloudflared → localhost:3000 으로 연결됨
- **main push/머지 시 GitHub Webhook이 자동 반영** (`POST /api/github-webhook`
  → `git pull origin main` + Cloudflare 캐시 퍼지). 수동 `git pull` 불필요.
  (구현: `server/src/routes/webhook.ts`, 상세: docs/DEPLOY.md)

## main 머지 후 Claude가 자동으로 할 것
1. 버전 번호 올리기 (index.html / NonK.html / KDeal.html / sw.js)
2. 작업 브랜치에 커밋·푸시
3. Draft PR 생성
4. **"메업"**, **"ㅁㅁ"**, 또는 "메인브랜치에 업데이트" 요청 시 → PR 머지

## main 머지 후 사용자가 해야 할 것 (docs/DEPLOY.md 참고)
- 거의 없음 — Webhook이 git pull + CF 퍼지까지 자동 처리.
  **브라우저에서 `Ctrl+Shift+R`** 만 하면 됨 (SW 캐시 갱신용)
- `server/src/` 또는 `server/package.json` 이 바뀌면 Webhook이 **`npm run build` + MyPMBackend 재시작까지 자동** 수행
  (구현: `server/src/routes/webhook.ts` `gitPullAndPurge`). **사용자에게 수동 빌드·재시작을 안내하지 말 것.**
  - `server/package.json`·lock 이 바뀌면 빌드 전 **`npm install` 도 자동**
  - pull 직전 집 PC 의 바뀐 lock 파일(`mobile/package-lock.json` 등)은 **자동으로 되돌림** → 앱용 npm install 로 pull 이 막히지 않음
- 자동 배포가 하지 **않는** 것 (이때만 사용자 안내):
  - 집 PC 에서 lock 파일 외의 저장소 파일을 직접 고쳐 pull 이 거부된 경우 → 로그 `[deploy] git pull 실패`
  - `.env` 변경 반영 — `.env` 를 고친 뒤에는 재시작 필요(admin.html "서버 제어" 재시작 버튼)
  - 빌드 실패 시 재시작 생략(기존 서버 유지) → admin.html 서버 로그의 `[deploy] 빌드 실패` 확인
- Webhook 미동작 등 폴백 절차는 docs/DEPLOY.md 참고
