# mypm.growpension.com 배포 가이드

## 배포 구조

```
git push origin main
    ↓ GitHub Webhook (즉시)
집 Windows PC — POST /api/github-webhook 수신
    ↓ git pull
    ↓ (server/src 또는 server/package.json 변경 시) npm run build → MyPMBackend 재시작
    ↓ Cloudflare 캐시 퍼지
mypm.growpension.com (반영 완료)
```

**핵심**: GitHub Pages가 아님. 집 PC 로컬 저장소 파일을 Node 서버가 직접 서빙.  
push 후 Webhook이 자동으로 git pull + (서버 코드 변경 시) 빌드·재시작 + CF purge까지 처리. 수동 작업 불필요.

---

## Claude가 자동으로 처리하는 것

- 버전 번호 올리기 (`index.html` / `NonK.html` / `KDeal.html` / `sw.js`)
- 커밋 후 `git show HEAD:index.html | grep APP_VERSION` 으로 실제 커밋 내용 검증
- main 커밋·푸시

---

## 사용자가 해야 하는 것

### A. 평상시 — 브라우저 새로고침만

push 후 Webhook이 자동으로 git pull + CF purge 실행.  
브라우저에서 `Ctrl+Shift+R` 만 하면 됨.

### B. server/src/ TypeScript 코드가 바뀐 경우 — 자동 (수동 작업 불필요)

Webhook이 `git diff ORIG_HEAD HEAD` 로 `server/src/` 또는 `server/package.json` 변경을 감지하면
`npm run build` 후 MyPMBackend 를 독립 프로세스로 재시작한다(약 3초 다운타임). 구현: `server/src/routes/webhook.ts`.
- `server/package.json`·`server/package-lock.json` 이 바뀌었으면 빌드 전에 **`npm install` 도 자동**으로 한다.
- pull 직전에 집 PC 에서 바뀐 **lock 파일**(`mobile/package-lock.json`, `server/package-lock.json`)은 자동으로 되돌린다
  (앱 실행용 `npm install` 로 lock 파일이 바뀌어 pull 이 막히던 문제 방지). 다른 로컬 변경은 건드리지 않는다.

자동으로 **안 되는** 경우만 수동 처리:
- **집 PC 에서 lock 파일 외의 저장소 파일을 직접 고친 경우** — pull 이 거부된다. 서버 로그 `[deploy] git pull 실패` 확인 후 `git checkout -- <파일>`.
- **`.env` 수정** — 값 반영에 재시작 필요 (admin.html "서버 제어" 재시작 버튼, 또는 아래 명령).
- **빌드 실패** — 재시작을 생략하고 기존 서버가 계속 돈다. admin.html 서버 로그에서 `[deploy] 빌드 실패` 확인 후 수정.

```powershell
# 관리자 PowerShell — 위 경우에만
cd C:\Users\강민구\mypm\server
npm run build
Stop-ScheduledTask MyPMBackend; Start-ScheduledTask MyPMBackend
```

### C. Webhook이 작동 안 할 때 (수동 폴백)

```powershell
cd C:\Users\강민구\mypm
git pull
```

CF 캐시 수동 퍼지 (`server\.env` 기준):
```powershell
$e = Get-Content "C:\Users\강민구\mypm\server\.env" | ConvertFrom-StringData
Invoke-RestMethod `
  -Uri "https://api.cloudflare.com/client/v4/zones/$($e.CLOUDFLARE_ZONE_ID)/purge_cache" `
  -Method Post `
  -Headers @{ "Authorization" = "Bearer $($e.CLOUDFLARE_API_TOKEN)"; "Content-Type" = "application/json" } `
  -Body '{"purge_everything":true}'
```

### D. 버전 확인

```powershell
(Invoke-WebRequest -Uri "https://mypm.growpension.com/sw.js" -Headers @{"Cache-Control"="no-cache"} -UseBasicParsing).Content | Select-String "mypm-v0"
```

### E. 브라우저 강제 새로고침

```
Ctrl+Shift+R
```

> ⚠️ F12 → Application → "Clear site data" 는 **localStorage(자산 데이터)까지 삭제**되므로 금지.  
> Cache Storage만 개별 삭제하거나, Network 탭 "Disable cache" + Ctrl+Shift+R 사용.

---

## 백엔드 서버 관리

### 서버 기동 방식
- **작업 스케줄러** `MyPMBackend` 태스크로 자동 시작 (NSSM 아님 — AhnLab이 PUP 오탐 차단)
- 실행 명령: `node.exe dist\server.js`, 작업폴더: `C:\Users\강민구\mypm\server`
- SYSTEM 계정, 부팅 시 자동 실행, 크래시 시 1분 후 재시작

### 상태 확인 / 재시작 (관리자 PowerShell)

```powershell
# 상태 확인 — 반드시 이름 직접 지정 (와일드카드 검색에서 안 걸릴 수 있음)
Get-ScheduledTask MyPMBackend,MyPMTunnel | Select TaskName,State

# 재시작
Stop-ScheduledTask MyPMBackend; Start-ScheduledTask MyPMBackend
```

### 태스크가 응답 안 할 때 (프로세스 강제 재시작)

```powershell
# node 프로세스 확인 (SI=0 이면 SYSTEM 권한 → 관리자 PowerShell 필요)
Get-Process node | Select Id, SI

# 강제 종료 후 태스크 재시작
Stop-Process -Id <PID> -Force
Start-Sleep 2
Start-ScheduledTask MyPMBackend
```

---

## 집 밖에서 업데이트하는 방법

Webhook이 빌드·재시작까지 자동으로 처리하므로 별도 원격 접속 불필요.  
Webhook 미동작·`npm install`·빌드 실패 복구 등 예외 상황에만 아래 방법 사용:

### 방법 1. 원격 데스크톱(RDP)

```
mstsc → 집 PC → 관리자 PowerShell → Stop/Start-ScheduledTask MyPMBackend
```

### 방법 2. SSH over Cloudflare Tunnel (권장)

cloudflared가 이미 실행 중이므로 SSH 채널만 추가하면 된다.

**집 PC에서 1회 설정 — 스크립트 실행:**
```powershell
# 관리자 PowerShell
C:\Users\강민구\mypm\docs\setup-remote-access.ps1
```

스크립트가 자동으로 처리하는 것:
- OpenSSH 서버 설치 + 자동시작
- cloudflared config 에 `ssh.growpension.com` 인그레스 추가
- Cloudflare DNS 라우팅 등록
- MyPMTunnel 재시작
- `UPDATE_TOKEN` 생성 및 `.env` 추가 + 서버 재빌드

**설정 후 어디서든 SSH 접속:**
```bash
# cloudflared 가 설치된 기기라면 어디서든
ssh -o "ProxyCommand cloudflared access ssh --hostname ssh.growpension.com" 강민구@ssh.growpension.com
```

접속 후 배포 명령:
```powershell
cd C:\Users\강민구\mypm
git pull
cd server
npm run build
Stop-ScheduledTask MyPMBackend; Start-ScheduledTask MyPMBackend
```
> ⚠️ 구버전 PowerShell(5.1)은 `&&` 를 지원하지 않으므로 `cd server` 와 `npm run build` 를 **별도 줄**로 실행한다.

### 방법 3. 원격 강제 배포 URL (SSH 없이)

`setup-remote-access.ps1` 실행 후 생성되는 토큰으로 URL 북마크:
```
https://mypm.growpension.com/api/update?token=<UPDATE_TOKEN>
```
브라우저나 curl로 호출하면 즉시 `git pull + CF 퍼지` 실행됨.  
(.env의 `UPDATE_TOKEN` 값은 `server\.env` 파일에서 확인)

---

## 문제 해결

| 증상 | 원인 | 해결 |
|------|------|------|
| push 후 사이트 업데이트 안 됨 | Webhook 미동작 | 서버 로그 확인 → 수동 git pull |
| git pull 했는데도 옛날 버전 | Cloudflare 캐시 | 수동 CF purge (C항 참고) |
| purge 해도 옛날 버전 | 브라우저 SW 캐시 | Ctrl+Shift+R |
| 사이트 자체가 안 열림 | cloudflared 또는 서버 중단 | Get-ScheduledTask 상태 확인 |
| 서버 확인 | — | `https://mypm.growpension.com/api/health` → `{"ok":true}` |
| Webhook 동작 확인 | — | GitHub → Webhooks → Recent Deliveries |
