/**
 * 아이폰 Scriptable 앱에 붙여 넣어 바로 쓸 수 있는 Weekendar 홈 화면 위젯 코드 생성기
 * - Parameter 로 화면 모드 선택 (아이폰 위젯 스택으로 겹치면 위아래 슬라이드 전환!):
 *   · today : 일일 일정(오늘)
 *   · week  : 주간 일정(이번 주 월~금, 주말 일정 있으면 포함)
 *   · todo  : 할 일(오늘·지난 미완료)
 *   · 비움  : 오늘 일정 + 할 일 통합
 * - 소(2×2)·중(4×2)·대(4×4) 크기 + 라이트/다크 자동 대응
 */
export function buildScriptableCode(widgetUrl: string, appUrl: string): string {
  return `// Weekendar 아이폰 홈 화면 위젯 (Scriptable)
// ★ 위젯 스택(위아래 슬라이드) 사용법:
//   같은 크기의 Scriptable 위젯 3개를 홈 화면에 겹쳐 놓고
//   각 위젯 편집 → Parameter 에 today / week / todo 를 입력하면
//   [오늘 일정 ↔ 주간 일정 ↔ 오늘 할 일]을 슬라이드로 넘겨 볼 수 있어요!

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
const TODAY_BG = Color.dynamic(new Color('#e8f2ff'), new Color('#1d2c42'));

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

function fmtDateHeader(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return \`\${m}월 \${d}일 (\${DOW[new Date(y, m - 1, d).getDay()]})\`;
}

function fmtShortDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return \`\${d}(\${DOW[new Date(y, m - 1, d).getDay()]})\`;
}

async function fetchData() {
  const req = new Request(FEED_URL);
  req.timeoutInterval = 10;
  return await req.loadJSON();
}

function addHeader(w, titleTxt, badgeTxt, small) {
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();
  const title = head.addText(titleTxt);
  title.font = Font.boldSystemFont(small ? 13 : 15);
  title.textColor = TEXT;
  head.addSpacer();
  if (badgeTxt) {
    const badge = head.addText(badgeTxt);
    badge.font = Font.semiboldSystemFont(10);
    badge.textColor = ACCENT;
  }
  w.addSpacer(8);
}

function addEventRow(parent, ev, compact, showPlace) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 6;
  row.setPadding(compact ? 3 : 5, 7, compact ? 3 : 5, 7);
  row.backgroundColor = CHIP_BG;
  row.cornerRadius = 7;

  const bar = row.addStack();
  bar.size = new Size(3, compact ? 14 : 18);
  bar.backgroundColor = new Color(CAT_COLOR[ev.category] || '#0a84ff');
  bar.cornerRadius = 2;

  const t = row.addText(ev.allDay ? '종일' : ev.start);
  t.font = Font.semiboldMonospacedSystemFont(compact ? 10 : 11);
  t.textColor = MUTED;
  t.lineLimit = 1;

  const title = row.addText(ev.title);
  title.font = Font.semiboldSystemFont(compact ? 11 : 12.5);
  title.textColor = TEXT;
  title.lineLimit = 1;

  if (showPlace && ev.place) {
    row.addSpacer(4);
    const p = row.addText(ev.place);
    p.font = Font.systemFont(10);
    p.textColor = MUTED;
    p.lineLimit = 1;
  }
  row.addSpacer();
}

function addTodoRow(parent, td, compact) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 6;
  if (!compact) {
    row.setPadding(4, 7, 4, 7);
    row.backgroundColor = CHIP_BG;
    row.cornerRadius = 7;
  }

  const dot = row.addText(td.overdue ? '!' : '○');
  dot.font = Font.boldSystemFont(compact ? 11 : 12);
  dot.textColor = td.overdue ? RED : ACCENT;

  const prefix = td.stars > 0 ? '★'.repeat(td.stars) + ' ' : '';
  const txt = row.addText(prefix + td.title);
  txt.font = Font.systemFont(compact ? 11 : 12.5);
  txt.textColor = td.overdue ? RED : TEXT;
  txt.lineLimit = 1;
  row.addSpacer();
  if (td.overdue && !compact) {
    const tag = row.addText('지남');
    tag.font = Font.semiboldSystemFont(10);
    tag.textColor = RED;
  }
}

function renderToday(w, data, family) {
  const events = data.events || [];
  const small = family === 'small';
  const max = family === 'large' ? 9 : family === 'medium' ? 4 : 3;
  addHeader(w, fmtDateHeader(data.date), \`오늘 일정 \${events.length}\`, small);
  if (events.length === 0) {
    const e = w.addText('오늘 등록된 일정이 없어요');
    e.font = Font.systemFont(12);
    e.textColor = MUTED;
  } else {
    for (const ev of events.slice(0, max)) {
      addEventRow(w, ev, small, !small);
      w.addSpacer(4);
    }
    if (events.length > max) {
      const m = w.addText(\`+\${events.length - max}개 더\`);
      m.font = Font.systemFont(10);
      m.textColor = MUTED;
    }
  }
  w.addSpacer();
}

function renderWeek(w, data, family) {
  const allWeek = data.week || [];
  const today = data.date;
  const small = family === 'small';
  // 평일(월~금) 기본 표시, 토·일에 일정이 있으면 함께 표시
  const days = allWeek.filter((d, i) => i < 5 || (d.events && d.events.length > 0));
  addHeader(w, '이번 주 일정', fmtDateHeader(today), small);

  if (days.length === 0) {
    const e = w.addText('주간 일정 데이터가 없어요');
    e.font = Font.systemFont(12);
    e.textColor = MUTED;
    w.addSpacer();
    return;
  }

  const maxRows = family === 'large' ? 7 : 5;
  for (const day of days.slice(0, maxRows)) {
    const isToday = day.date === today;
    const row = w.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.spacing = 6;
    row.setPadding(3, 6, 3, 6);
    row.backgroundColor = isToday ? TODAY_BG : CHIP_BG;
    row.cornerRadius = 6;

    const dl = row.addText(fmtShortDay(day.date));
    dl.font = Font.boldSystemFont(small ? 10 : 11);
    dl.textColor = isToday ? ACCENT : MUTED;
    dl.lineLimit = 1;
    const evs = day.events || [];
    if (evs.length === 0) {
      const none = row.addText('일정 없음');
      none.font = Font.systemFont(small ? 10 : 11);
      none.textColor = MUTED;
      none.lineLimit = 1;
    } else {
      const summary = evs.map((e) => (e.allDay ? e.title : \`\${e.start} \${e.title}\`)).join(' · ');
      const txt = row.addText(summary);
      txt.font = Font.semiboldSystemFont(small ? 10 : 11.5);
      txt.textColor = TEXT;
      txt.lineLimit = 1;
    }
    row.addSpacer();
    w.addSpacer(family === 'large' ? 5 : 3);
  }
  w.addSpacer();
}

function renderTodo(w, data, family) {
  const todos = data.todos || [];
  const small = family === 'small';
  const max = family === 'large' ? 10 : family === 'medium' ? 4 : 4;
  addHeader(w, '오늘 할 일', \`\${todos.length}개 남음\`, small);
  if (todos.length === 0) {
    const e = w.addText('남은 할 일이 없어요 🎉');
    e.font = Font.systemFont(12);
    e.textColor = MUTED;
  } else {
    for (const td of todos.slice(0, max)) {
      addTodoRow(w, td, small);
      w.addSpacer(small ? 3 : 4);
    }
    if (todos.length > max) {
      const m = w.addText(\`+\${todos.length - max}개 더\`);
      m.font = Font.systemFont(10);
      m.textColor = MUTED;
    }
  }
  w.addSpacer();
}

function renderCombined(w, data, family) {
  const events = data.events || [];
  const todos = data.todos || [];
  const small = family === 'small';
  addHeader(w, fmtDateHeader(data.date), \`일정 \${events.length} · 할일 \${todos.length}\`, small);

  if (small) {
    const items = events.slice(0, 3);
    if (items.length === 0 && todos.length === 0) {
      const empty = w.addText('오늘 일정이 없어요');
      empty.font = Font.systemFont(12);
      empty.textColor = MUTED;
    } else {
      for (const ev of items) { addEventRow(w, ev, true, false); w.addSpacer(4); }
      for (const td of todos.slice(0, Math.max(0, 3 - items.length))) { addTodoRow(w, td, true); w.addSpacer(3); }
    }
    w.addSpacer();
    return;
  }

  if (family === 'medium') {
    const cols = w.addStack();
    cols.layoutHorizontally();
    cols.spacing = 10;

    const left = cols.addStack();
    left.layoutVertically();
    left.spacing = 4;
    const lh = left.addText('오늘 일정');
    lh.font = Font.boldSystemFont(10);
    lh.textColor = MUTED;
    if (events.length === 0) {
      const e = left.addText('일정 없음'); e.font = Font.systemFont(11); e.textColor = MUTED;
    } else {
      for (const ev of events.slice(0, 3)) addEventRow(left, ev, true, false);
      if (events.length > 3) { const m = left.addText(\`+\${events.length - 3}개 더\`); m.font = Font.systemFont(10); m.textColor = MUTED; }
    }
    left.addSpacer();

    const div = cols.addStack();
    div.size = new Size(1, 92);
    div.backgroundColor = LINE;

    const right = cols.addStack();
    right.layoutVertically();
    right.spacing = 4;
    const rh = right.addText('할 일');
    rh.font = Font.boldSystemFont(10);
    rh.textColor = MUTED;
    if (todos.length === 0) {
      const e = right.addText('모두 완료 🎉'); e.font = Font.systemFont(11); e.textColor = MUTED;
    } else {
      for (const td of todos.slice(0, 4)) addTodoRow(right, td, true);
      if (todos.length > 4) { const m = right.addText(\`+\${todos.length - 4}개 더\`); m.font = Font.systemFont(10); m.textColor = MUTED; }
    }
    right.addSpacer();
    return;
  }

  // Large 통합
  const eh = w.addText('오늘 일정');
  eh.font = Font.boldSystemFont(11);
  eh.textColor = MUTED;
  w.addSpacer(4);
  if (events.length === 0) {
    const e = w.addText('등록된 일정이 없어요'); e.font = Font.systemFont(12); e.textColor = MUTED;
  } else {
    for (const ev of events.slice(0, 5)) { addEventRow(w, ev, false, true); w.addSpacer(4); }
  }
  w.addSpacer(6);
  const hr = w.addStack(); hr.size = new Size(300, 1); hr.backgroundColor = LINE;
  w.addSpacer(6);
  const th = w.addText('미완료 할 일');
  th.font = Font.boldSystemFont(11);
  th.textColor = MUTED;
  w.addSpacer(4);
  if (todos.length === 0) {
    const e = w.addText('남은 할 일이 없어요 🎉'); e.font = Font.systemFont(12); e.textColor = MUTED;
  } else {
    for (const td of todos.slice(0, 5)) { addTodoRow(w, td, true); w.addSpacer(3); }
  }
  w.addSpacer();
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
  const mode = String(args.widgetParameter || '').trim().toLowerCase();

  if (mode === 'today' || mode === '오늘' || mode === '일정') renderToday(w, data, family);
  else if (mode === 'week' || mode === '주간') renderWeek(w, data, family);
  else if (mode === 'todo' || mode === '할일') renderTodo(w, data, family);
  else renderCombined(w, data, family);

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
