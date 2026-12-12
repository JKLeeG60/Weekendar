/**
 * 아이폰 Scriptable 앱에 딱 한 번만 붙여넣는 자동 업데이트 위젯 로더
 * - 실제 위젯 UI 코드는 Weekendar 서버(/widget/<토큰>.js)에서 자동으로 받아 실행하며,
 *   로컬 캐시에 백업해 오프라인에서도 깨지지 않습니다.
 */
export function buildScriptableCode(codeUrl: string): string {
  return `// Weekendar 아이폰 홈 화면 위젯 (자동 업데이트 로더 — 딱 한 번만 붙여넣으세요!)
// ★ 위젯 스택(위아래 슬라이드):
//   같은 크기 위젯 3개를 겹치고 각 위젯 편집 → Parameter 에 today / week / todo 입력
const CODE_URL = ${JSON.stringify(codeUrl)};
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.cacheDirectory(), 'weekendar-widget.js');
let code = '';
try {
  const req = new Request(CODE_URL);
  req.timeoutInterval = 8;
  const fresh = await req.loadString();
  if (fresh && fresh.includes('createWidget')) {
    code = fresh;
    fm.writeString(cachePath, fresh);
  }
} catch (_) {}
if (!code && fm.fileExists(cachePath)) code = fm.readString(cachePath);
if (!code) {
  const w = new ListWidget();
  w.addText('Weekendar 위젯을 불러오는 중…');
  Script.setWidget(w);
  Script.complete();
} else {
  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFn(code)();
}
`
}
