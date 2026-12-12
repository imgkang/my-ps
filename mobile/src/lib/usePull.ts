// 당겨서 새로고침 — 위쪽 동그라미는 사람이 당겼을 때만 돌린다.
//   백그라운드 불러오기(화면 열기·데이터 버전 변경)를 RefreshControl 에 묶으면 iOS 에서 켜졌다 바로 꺼질 때
//   동그라미가 멈춘 채 남고 화면이 아래로 밀린 상태로 굳는 문제가 있다.
import { useCallback, useState } from 'react';

export function usePull(fn: () => Promise<unknown> | unknown) {
  const [pulling, setPulling] = useState(false);
  const onPull = useCallback(async () => {
    setPulling(true);
    try { await fn(); } catch { /* 오류 표시는 각 화면에서 */ } finally { setPulling(false); }
  }, [fn]);
  return { pulling, onPull };
}
