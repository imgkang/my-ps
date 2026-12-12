// Alert.alert 대용 — 휴대폰(iOS·Android)은 기본 알림창, PC 웹 빌드는 브라우저 confirm/alert 로
//   (react-native-web 의 Alert.alert 는 아무 것도 하지 않아 웹에서 확인·삭제 버튼이 동작하지 않음)
import { Alert as RNAlert, Platform, type AlertButton } from 'react-native';

function alert(title: string, message?: string, buttons?: AlertButton[]) {
  if (Platform.OS !== 'web') { RNAlert.alert(title, message, buttons); return; }
  const text = message ? `${title}\n\n${message}` : title;
  const acts = (buttons ?? []).filter((b) => b.style !== 'cancel');
  if (!buttons || buttons.length <= 1) { window.alert(text); buttons?.[0]?.onPress?.(); return; }
  // 선택지가 여러 개면 하나씩 물어본다(처음 '확인'한 것을 실행)
  for (const b of acts) {
    if (window.confirm(acts.length > 1 ? `${text}\n\n→ ${b.text}?` : `${text}\n\n(${b.text})`)) { b.onPress?.(); return; }
  }
  buttons.find((b) => b.style === 'cancel')?.onPress?.();
}

export const Alert = { alert };
