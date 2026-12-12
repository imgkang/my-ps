// 계좌 이름 — 웹앱(index.html ACCOUNTS·getAccName)과 같은 규칙
import type { AppSettings } from './api';

const BASE: Record<string, string> = {
  dc: 'DC 계좌', pension1: '개인연금 1', pension2: '개인연금 2', irp: 'IRP', isa: 'ISA',
  wife_dc: '아내 DC', wife_pension1: '아내 개인연금 1', wife_pension2: '아내 개인연금 2', wife_irp: '아내 IRP', wife_isa: '아내 ISA',
};
export const ACC_ORDER = Object.keys(BASE);

export function accName(id: string, s?: AppSettings): string {
  const title = s?.wifeTitle || '아내';
  if (BASE[id]) return title === '아내' ? BASE[id] : BASE[id].replace(/^아내/, title);
  const ex = [...(s?.my?.extraAccounts ?? []), ...(s?.wife?.extraAccounts ?? [])].find((e) => e.id === id);
  return ex?.name || id;
}
export function isWifeAcc(id: string, s?: AppSettings): boolean {
  return id.startsWith('wife_') || !!s?.wife?.extraAccounts?.some((e) => e.id === id);
}

// ISA 계좌인지(세공·안세공 없음) — 웹 isIsaAccount 와 같은 규칙
export function isIsaAcc(id: string, s?: AppSettings): boolean {
  if (id === 'isa' || id === 'wife_isa') return true;
  if (BASE[id]) return false;
  return /ISA/i.test(accName(id, s));
}
// 인출을 시작한 계좌(입출금 추가 대상에서 제외)
export function wdStartedAccs(s?: AppSettings): Set<string> {
  return new Set([...(s?.my?.wdStartedAccIds ?? []), ...(s?.wife?.wdStartedAccIds ?? [])]);
}
