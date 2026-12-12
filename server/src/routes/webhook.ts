// GitHub Webhook — main 브랜치 push 시 (lock 파일 되돌림) git pull + (패키지 변경 시 npm install) + (서버 소스 변경 시) 빌드·재시작 + CF 캐시 퍼지
//   POST /api/github-webhook  (GitHub HMAC 서명 검증)
//   GET  /api/update?token=<UPDATE_TOKEN>  (원격 수동 트리거)
import type { FastifyInstance } from 'fastify';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { exec } from 'node:child_process';
import { resolve } from 'node:path';
import { env } from '../env.js';
import { recordBenchAndNotify } from '../bench/index.js';

const repoRoot = resolve(process.cwd(), '..');
const serverDir = resolve(repoRoot, 'server');

// 빌드 후 자기 자신(MyPMBackend 태스크)을 재시작한다.
// 핵심: `cmd /c start` 로 powershell 을 태스크의 프로세스 트리(job object) **밖**에서 띄운다.
//   → Stop-ScheduledTask 로 현재 node 가 죽어도 이 헬퍼는 살아남아 Start 까지 수행.
//   → exit 1 + Task Scheduler 실패-재시작 정책(1분 지연·횟수 제한)에 의존하지 않으므로 신뢰성↑·다운타임↓.
export function restartSelf(log: (s: string) => void, errLog: (s: string) => void) {
  // 2초 대기(HTTP 응답·CF purge 플러시) → Stop → 1초 → Start
  const ps = 'Start-Sleep -Seconds 2; Stop-ScheduledTask MyPMBackend; Start-Sleep -Seconds 1; Start-ScheduledTask MyPMBackend';
  const cmd = `cmd /c start "" /min powershell -NoProfile -WindowStyle Hidden -Command "${ps}"`;
  exec(cmd, (err) => {
    if (err) {
      // 헬퍼 기동 실패 시에만 구방식(exit 1)으로 폴백
      errLog('[deploy] 재시작 헬퍼 실행 실패 → exit 1 폴백: ' + err.message);
      setTimeout(() => process.exit(1), 500);
    } else {
      log('[deploy] 재시작 헬퍼 기동 완료 — 약 3초 후 새 코드로 복귀');
    }
  });
}

function purgeCF(log: (s: string) => void, errLog: (s: string) => void) {
  const { CLOUDFLARE_ZONE_ID: zoneId, CLOUDFLARE_API_TOKEN: cfToken } = env;
  if (!zoneId || !cfToken) return;
  fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfToken}`, 'Content-Type': 'application/json' },
    body: '{"purge_everything":true}',
  })
    .then(r => r.json() as Promise<{ success: boolean; errors: unknown[] }>)
    .then(r => log(`[deploy] CF purge: ${r.success ? 'OK' : JSON.stringify(r.errors)}`))
    .catch(e => errLog('[deploy] CF purge 오류: ' + e.message));
}

// 집 PC 에서 생기는 '자동으로 되돌려도 되는' 로컬 변경 — pull 을 막지 않도록 pull 직전에 되돌린다.
//   앱(mobile/) 을 띄우려고 npm install 하면 package-lock.json 이 바뀌어 git pull 이 거부됐던 문제(2026-12).
//   lock 파일은 저장소 것이 기준이므로 되돌려도 잃는 것이 없다. (그 밖의 로컬 변경은 건드리지 않음)
const RESETTABLE = ['mobile/package-lock.json', 'server/package-lock.json', 'package-lock.json'];

function resetLockFiles(log: (s: string) => void, done: () => void) {
  exec(`git -C "${repoRoot}" status --porcelain`, (_e, out) => {
    const dirty = (out ?? '').split('\n').map(l => l.slice(3).trim()).filter(f => RESETTABLE.includes(f));
    if (!dirty.length) { done(); return; }
    exec(`git -C "${repoRoot}" checkout -- ${dirty.map(f => `"${f}"`).join(' ')}`, (err) => {
      if (err) log('[deploy] lock 파일 되돌리기 실패(무시하고 계속): ' + err.message);
      else log('[deploy] 로컬에서 바뀐 lock 파일 되돌림: ' + dirty.join(', '));
      done();
    });
  });
}

// 새 npm 패키지가 추가된 배포면 빌드 전에 npm install (node_modules 를 지우는 npm ci 는
// 실행 중인 서버가 잡고 있는 네이티브 모듈 때문에 Windows 에서 실패하므로 install 사용)
function installIfNeeded(need: boolean, log: (s: string) => void, errLog: (s: string) => void, next: () => void) {
  if (!need) { next(); return; }
  log('[deploy] server/package.json 변경 감지 → npm install');
  exec('npm install --no-audit --no-fund', { cwd: serverDir }, (err, _out, stderr) => {
    if (err) { errLog('[deploy] npm install 실패 — 빌드·재시작 생략:\n' + (stderr || err.message).trim()); return; }
    log('[deploy] npm install 완료');
    next();
  });
}

export function gitPullAndPurge(log: (msg: string) => void, errLog: (msg: string) => void) {
  resetLockFiles(log, () => pullAndDeploy(log, errLog));
}

function pullAndDeploy(log: (msg: string) => void, errLog: (msg: string) => void) {
  exec(`git -C "${repoRoot}" pull origin main`, (pullErr, stdout, stderr) => {
    if (pullErr) { errLog('[deploy] git pull 실패: ' + pullErr.message + (stderr ? '\n' + stderr.trim() : '')); return; }
    const pullMsg = stdout.trim();
    log('[deploy] git pull 완료:\n' + pullMsg);

    if (pullMsg.includes('Already up to date')) {
      purgeCF(log, errLog);
      return;
    }

    // pull 로 새 커밋이 반영됐을 때 server/src 변경 여부 확인 (ORIG_HEAD = pull 이전 HEAD)
    exec(`git -C "${repoRoot}" diff ORIG_HEAD HEAD --name-only`, (_e, diffOut) => {
      const changed = (diffOut ?? '').split('\n').filter(Boolean);
      const depsChanged = changed.some(f => f === 'server/package.json' || f === 'server/package-lock.json');
      const serverChanged = depsChanged || changed.some(f => f.startsWith('server/src/'));

      purgeCF(log, errLog);

      // 프론트만 바뀐 배포: 재시작이 없으므로 여기서 성과측정·푸시.
      // (서버 소스 변경 시엔 재시작 후 startup 에서 측정됨)
      if (!serverChanged) { recordBenchAndNotify(log, errLog); return; }

      installIfNeeded(depsChanged, log, errLog, () => {
        log('[deploy] 서버 소스 변경 감지 → npm run build');
        exec('npm run build', { cwd: serverDir }, (buildErr, _out, buildStderr) => {
          if (buildErr) {
            errLog('[deploy] 빌드 실패 — 재시작 생략:\n' + buildStderr.trim());
            return;
          }
          log('[deploy] 빌드 완료 → 태스크 재시작 트리거 (독립 프로세스)');
          restartSelf(log, errLog);
        });
      });
    });
  });
}

export default async function webhookRoutes(app: FastifyInstance) {
  // HMAC 검증에 rawBody가 필요 — 이 스코프에서만 Buffer로 파싱 (다른 라우트에 영향 없음)
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  // ── GitHub Webhook (자동) ──
  app.post('/api/github-webhook', async (req, reply) => {
    const rawBody = req.body as Buffer;

    // 시그니처 검증 (GITHUB_WEBHOOK_SECRET 설정 시)
    if (env.GITHUB_WEBHOOK_SECRET) {
      const sig = req.headers['x-hub-signature-256'] as string | undefined;
      const expected = 'sha256=' + createHmac('sha256', env.GITHUB_WEBHOOK_SECRET).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(sig ?? '');
      const expBuf = Buffer.from(expected);
      const valid = sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf);
      if (!valid) return reply.code(401).send({ error: 'invalid signature' });
    }

    const payload = JSON.parse(rawBody.toString('utf8'));
    if (payload.ref !== 'refs/heads/main') {
      return { ok: true, action: 'skipped', ref: payload.ref };
    }

    reply.send({ ok: true, action: 'pulling' });
    gitPullAndPurge(s => app.log.info(s), s => app.log.error(s));
  });

  // ── 수동 원격 업데이트 (GET /api/update?token=...) ──
  app.get('/api/update', async (req, reply) => {
    if (!env.UPDATE_TOKEN) return reply.code(403).send({ error: 'UPDATE_TOKEN not configured' });
    const { token } = req.query as { token?: string };
    if (!token || token !== env.UPDATE_TOKEN) return reply.code(401).send({ error: 'invalid token' });

    reply.send({ ok: true, action: 'pulling', ts: new Date().toISOString() });
    gitPullAndPurge(s => app.log.info(s), s => app.log.error(s));
  });

  // ── git 상태 진단 (GET /api/git-status?token=...) ──
  app.get('/api/git-status', async (req, reply) => {
    if (!env.UPDATE_TOKEN) return reply.code(403).send({ error: 'UPDATE_TOKEN not configured' });
    const { token } = req.query as { token?: string };
    if (!token || token !== env.UPDATE_TOKEN) return reply.code(401).send({ error: 'invalid token' });

    const run = (cmd: string) => new Promise<string>((res) =>
      exec(cmd, (_e, stdout, stderr) => res((stdout || stderr || '').trim()))
    );
    const [head, remote, remoteUrl, status] = await Promise.all([
      run(`git -C "${repoRoot}" rev-parse --short HEAD`),
      run(`git -C "${repoRoot}" rev-parse --short origin/main 2>/dev/null || echo fetch_needed`),
      run(`git -C "${repoRoot}" remote get-url origin`),
      run(`git -C "${repoRoot}" status --short`),
    ]);
    reply.send({ head, remote, remoteUrl, status: status || 'clean', ts: new Date().toISOString() });
  });
}
