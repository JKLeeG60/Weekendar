/**
 * 아이폰 Scriptable 앱에 붙여 넣어 바로 쓸 수 있는 Weekendar 홈 화면 위젯 코드 생성기
 * - 소(2×2)·중(4×2)·대(4×4) 크기 모두 자동 대응
 * - iOS 라이트/다크 모드 자동 대응
 * - 위젯을 누르면 Weekendar 앱(PWA/웹) 바로 열기
 */
export function buildScriptableCode(widgetUrl: string, appUrl: string): string {
  return `// Weekendar 아이폰 홈 화면 위젯 (Scriptable)
// 1) 이 코드를 Scriptable 새 스크립트에 붙여넣고 저장하세요.
// 2) 홈 화면 길게 누르기 → + → Scriptable 위젯(소/중/대) 추가 → 이 스크립트 선택!

const FEED_URL = ${JSON.stringify(widgetUrl)};
const APP_URL = ${JSON.stringify(appUrl)};

const CAT_COLOR = {
  meeting: '#0a84ff',
  work: '#5e5ce6',
  personal: '#30d158',
  leave: '#ff9f0a',
  halfday: '#ff9f0a',
  outside: '#64d2ff',
  trip: '#bf5af2',
  training: '#30b0c7',
};

const BG = Color.dynamic(new Color('#ffffff'), new Color('#1c1c1e'));
const TEXT = Color.dynamic(new Color('#1d1d1f'), new Color('#f5f5f7'));
const MUTED = Color.dynamic(new Color('#6e6e73'), new Color('#98989d'));
const ACCENT = Color.dynamic(new Color('#007aff'), new Color('#0a84ff'));
const RED = Color.dynamic(new Color('#ff3b30'), new Color('#ff453a'));
const LINE = Color.dynamic(new Color('#e5e5ea'), new Color('#2c2c2e'));
const CHIP_BG = Color.dynamic(new Color('#f5f5f7'), new Color('#262629'));

function fmtDateHeader(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dow = ['일', '월', '화', '수', '목', '금', '토'][new Date(y, m - 1, d).getDay()];
  return \`\${m}월 \${d}일 (\${dow})\`;
}

async function fetchData() {
  const req = new Request(FEED_URL);
  req.timeoutInterval = 10;
  return await req.loadJSON();
}

function addEventRow(parent, ev, compact) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 6;
  row.setPadding(3, 6, 3, 6);
  row.backgroundColor = CHIP_BG;
  row.cornerRadius = 6;

  const bar = row.addStack();
  bar.size = new Size(3, compact ? 14 : 18);
  bar.backgroundColor = new Color(CAT_COLOR[ev.category] || '#0a84ff');
  bar.cornerRadius = 2;

  const t = row.addText(ev.allDay ? '종일' : ev.start);
  t.font = Font.semiboldMonospacedSystemFont(compact ? 10 : 11);
  t.textColor = MUTED;
  t.lineLimit = 1;

  const title = row.addText(ev.title);
  title.font = Font.semiboldSystemFont(compact ? 11 : 12);
  title.textColor = TEXT;
  title.lineLimit = 1;
  row.addSpacer();
}

function addTodoRow(parent, td, compact) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 5;

  const dot = row.addText(td.overdue ? '!' : '○');
  dot.font = Font.boldSystemFont(compact ? 11 : 12);
  dot.textColor = td.overdue ? RED : ACCENT;

  const prefix = td.stars > 0 ? '★'.repeat(td.stars) + ' ' : '';
  const txt = row.addText(prefix + td.title);
  txt.font = Font.systemFont(compact ? 11 : 12);
  txt.textColor = td.overdue ? RED : TEXT;
  txt.lineLimit = 1;
  row.addSpacer();
}

async function createWidget() {
  const w = new ListWidget();
  w.backgroundColor = BG;
  w.url = APP_URL;
  w.setPadding(12, 14, 12, 14);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  let data;
  try {
    data = await fetchData();
  } catch (e) {
    const err = w.addText('Weekendar 일정을 불러오지 못했어요');
    err.font = Font.mediumSystemFont(12);
    err.textColor = MUTED;
    return w;
  }

  const family = config.widgetFamily || 'medium';
  const events = data.events || [];
  const todos = data.todos || [];

  // 상단 헤더
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();
  const title = head.addText(fmtDateHeader(data.date));
  title.font = Font.boldSystemFont(family === 'small' ? 13 : 15);
  title.textColor = TEXT;
  head.addSpacer();
  const badge = head.addText(\`일정 \${events.length} · 할일 \${todos.length}\`);
  badge.font = Font.semiboldSystemFont(10);
  badge.textColor = ACCENT;
  w.addSpacer(8);

  if (family === 'small') {
    const items = events.slice(0, 3);
    if (items.length === 0 && todos.length === 0) {
      const empty = w.addText('오늘 일정이 없어요');
      empty.font = Font.systemFont(12);
      empty.textColor = MUTED;
    } else {
      for (const ev of items) {
        addEventRow(w, ev, true);
        w.addSpacer(4);
      }
      const left = Math.max(0, 3 - items.length);
      for (const td of todos.slice(0, left)) {
        addTodoRow(w, td, true);
        w.addSpacer(3);
      }
    }
    w.addSpacer();
    return w;
  }

  if (family === 'medium') {
    const cols = w.addStack();
    cols.layoutHorizontally();
    cols.spacing = 10;

    // 왼쪽: 오늘 일정
    const left = cols.addStack();
    left.layoutVertically();
    left.spacing = 4;
    const lh = left.addText('오늘 일정');
    lh.font = Font.boldSystemFont(10);
    lh.textColor = MUTED;
    if (events.length === 0) {
      const e = left.addText('일정 없음');
      e.font = Font.systemFont(11);
      e.textColor = MUTED;
    } else {
      for (const ev of events.slice(0, 3)) addEventRow(left, ev, true);
      if (events.length > 3) {
        const more = left.addText(\`+\${events.length - 3}개 더\`);
        more.font = Font.systemFont(10);
        more.textColor = MUTED;
      }
    }
    left.addSpacer();

    // 세로 구분선
    const div = cols.addStack();
    div.size = new Size(1, 92);
    div.backgroundColor = LINE;

    // 오른쪽: 할 일
    const right = cols.addStack();
    right.layoutVertically();
    right.spacing = 4;
    const rh = right.addText('할 일');
    rh.font = Font.boldSystemFont(10);
    rh.textColor = MUTED;
    if (todos.length === 0) {
      const e = right.addText('모두 완료 🎉');
      e.font = Font.systemFont(11);
      e.textColor = MUTED;
    } else {
      for (const td of todos.slice(0, 4)) addTodoRow(right, td, true);
      if (todos.length > 4) {
        const more = right.addText(\`+\${todos.length - 4}개 더\`);
        more.font = Font.systemFont(10);
        more.textColor = MUTED;
      }
    }
    right.addSpacer();
    return w;
  }

  // Large (4×4)
  const eh = w.addText('오늘 일정');
  eh.font = Font.boldSystemFont(11);
  eh.textColor = MUTED;
  w.addSpacer(4);
  if (events.length === 0) {
    const e = w.addText('등록된 일정이 없어요');
    e.font = Font.systemFont(12);
    e.textColor = MUTED;
  } else {
    for (const ev of events.slice(0, 5)) {
      addEventRow(w, ev, false);
      w.addSpacer(4);
    }
  }
  w.addSpacer(6);
  const hr = w.addStack();
  hr.size = new Size(300, 1);
  hr.backgroundColor = LINE;
  w.addSpacer(6);

  const th = w.addText('미완료 할 일');
  th.font = Font.boldSystemFont(11);
  th.textColor = MUTED;
  w.addSpacer(4);
  if (todos.length === 0) {
    const e = w.addText('남은 할 일이 없어요 🎉');
    e.font = Font.systemFont(12);
    e.textColor = MUTED;
  } else {
    for (const td of todos.slice(0, 5)) {
      addTodoRow(w, td, false);
      w.addSpacer(3);
    }
  }
  w.addSpacer();
  return w;
}

const widget = await createWidget();
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
`
}
