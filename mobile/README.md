# MyPM 모바일 앱 (iOS · Android)

Expo(React Native) 앱. 웹앱(`../index.html`)과 **같은 서버·계정·데이터**를 쓴다.

## 원칙
- **계산은 서버 전용** — 앱은 `/api/derived`(서버가 계산한 평가금액·원금·XIRR)와 `/api/sync`(보유 구성)를 받아 **표시만** 한다.
  `server/src/compute/` 의 계산식은 앱에 넣지 않는다(앱 파일은 누구나 풀어볼 수 있음).
- 아직 네이티브로 옮기지 않은 화면은 「계획」 탭에서 웹앱을 그대로 띄운다(로그인 토큰 자동 전달).
- 서버는 `/mobile/` 경로를 웹으로 서빙하지 않는다(`server/src/server.ts`).

## 구조
```
src/app/_layout.tsx          로그인 여부로 화면 분기
src/app/login.tsx            구글 로그인 (시스템 인증 브라우저 → mypm://auth 로 토큰 수신)
src/app/(tabs)/index.tsx     홈: 총 평가금액·수익·XIRR, 계좌별 요약
src/app/(tabs)/portfolio.tsx 포트폴리오: 보유 종목, 계좌별 필터
src/app/(tabs)/plan.tsx      계획: 웹앱(WebView)
src/lib/                     API·토큰(키체인)·포맷·계좌이름·테마
```

## 로그인 흐름
앱 → `GET /api/auth/app-login?state=…`(서버 로그인 페이지) → 구글 → `POST /api/auth/google-redirect`
→ 서버가 `mypm://auth?app_token=…&state=…` 로 돌려줌 → 앱이 state 확인 후 키체인에 저장.

## 개발 명령
```bash
npm install
npm run typecheck          # 타입 검사
npx expo start             # 개발 서버 (아이폰: 개발용 빌드 필요 — 아래)
npx expo export --platform web   # 화면 미리보기용 웹 빌드
```

## 아이폰에서 바로 실행해 보기 (Expo Go · 개발자 승인 불필요)
1. 아이폰 App Store 에서 **Expo Go** 설치
2. PC 에서 `cd mobile` → `npm install` → `npx expo start`
3. 나온 QR 코드를 아이폰 카메라로 찍기 (PC·아이폰이 같은 Wi-Fi, Windows 방화벽 허용)

Expo Go 안에서는 구글 로그인이 앱(`mypm://`)으로 돌아오지 못하므로, 로그인 화면의
**「샘플 데이터로 둘러보기 (개발용)」** 로 화면을 확인한다(`src/lib/demo.ts`).
- 개발 중(`__DEV__`)에만 보이고 동작 — TestFlight·앱스토어 빌드에서는 버튼·샘플 응답 모두 꺼짐
- 서버에 접속하지 않고, 토큰도 저장하지 않음(앱을 다시 열면 로그인 화면)
- 숫자는 화면 확인용 임의 값(서버 계산식과 무관)

## 빌드·배포 (Mac 없이 — EAS 클라우드 빌드)
1. Apple Developer Program 가입(연 $99), Expo 계정 생성
2. `npx eas-cli@latest login` → `npx eas-cli@latest build -p ios --profile production`
3. `npx eas-cli@latest submit -p ios` → App Store Connect → TestFlight 로 가족 테스트
- 번들 ID: `com.growpension.mypm` (app.json)
- 인증서·키는 EAS 가 보관. `*.p8`, `*.p12`, `*.key` 등은 저장소에 넣지 않는다(.gitignore).
