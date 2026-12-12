/**
 * 아이폰·아이패드 Scriptable 홈 화면 위젯 생성기 (Weekendar 디자인 통일 + 크기별 UX/UI 최적화)
 * - 지원 크기: small(2×2) · medium(4×2) · large(4×4) · extraLarge(iPad)
 * - 지원 모드(Parameter): today(오늘 일정) · week(주간 일정, 주말엔 자동으로 다음 주) · todo(할 일) · 비움(통합)
 * - 할 일 행을 누르면 DB에서 완료 상태를 바로 토글하고 위젯을 갱신
 */
export function buildScriptableCode(widgetUrl: string, appUrl: string): string {
  return `// Weekendar 아이폰·아이패드 홈 화면 위젯 (Scriptable)
// ★ 위젯 스택(위아래 슬라이드):
//   같은 크기 위젯 3개를 겹쳐 놓고 Parameter 에 today / week / todo 입력
// ★ 할 일 체크: 위젯에서 할 일을 누르면 바로 완료 체크/해제됩니다!

const FEED_URL = ${JSON.stringify(widgetUrl)};
const APP_URL = ${JSON.stringify(appUrl)};
const SCRIPT_NAME = Script.name();

const CAT = {
  meeting:  { bar: '#0a84ff', bgL: '#eef5ff', bgD: '#172840', txtL: '#0066d6', txtD: '#6cb4ff' },
  work:     { bar: '#5e5ce6', bgL: '#f1f0ff', bgD: '#222140', txtL: '#4846c9', txtD: '#a5a4ff' },
  personal: { bar: '#30d158', bgL: '#edfbf1', bgD: '#162f1e', txtL: '#1f8a3c', txtD: '#6be38a' },
  leave:    { bar: '#ff9f0a', bgL: '#fff6e6', bgD: '#352712', txtL: '#b86800', txtD: '#ffc25c' },
  halfday:  { bar: '#ff9f0a', bgL: '#fff6e6', bgD: '#352712', txtL: '#b86800', txtD: '#ffc25c' },
  outside:  { bar: '#32ade6', bgL: '#ebf8ff', bgD: '#142c38', txtL: '#0e78a8', txtD: '#7cd4ff' },
  trip:     { bar: '#bf5af2', bgL: '#f8eeff', bgD: '#2f1c3d', txtL: '#8b2fc9', txtD: '#d99bff' },
  training: { bar: '#30b0c7', bgL: '#eaf8fb', bgD: '#142e34', txtL: '#167a8c', txtD: '#70d6e8' },
};

const CANVAS = Color.dynamic(new Color('#f5f5f7'), new Color('#000000'));
const CARD   = Color.dynamic(new Color('#ffffff'), new Color('#1c1c1e'));
const TEXT   = Color.dynamic(new Color('#1d1d1f'), new Color('#f5f5f7'));
const MUTED  = Color.dynamic(new Color('#6e6e73'), new Color('#98989d'));
const FAINT  = Color.dynamic(new Color('#a1a1a6'), new Color('#636366'));
const ACCENT = Color.dynamic(new Color('#007aff'), new Color('#0a84ff'));
const RED    = Color.dynamic(new Color('#ff3b30'), new Color('#ff453a'));
const RED_BG = Color.dynamic(new Color('#ffeceb'), new Color('#3a1816'));
const STAR_C = Color.dynamic(new Color('#ff9f0a'), new Color('#ffd60a'));
const LINE   = Color.dynamic(new Color('#e8e8ed'), new Color('#2c2c2e'));
const PILL   = Color.dynamic(new Color('#e8f2ff'), new Color('#162a45'));

const DOW = ['일', '월', '화', '수', '목', '금', '토'];

function fmtHead(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return \`\${m}. \${d}.(\${DOW[new Date(y, m - 1, d).getDay()]})\`;
}
function fmtShortMD(iso) {
  const [, m, d] = iso.split('-').map(Number);
  return \`\${m}/\${d}\`;
}
function fmtDowDay(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { m, d, dow: DOW[new Date(y, m - 1, d).getDay()] };
}
function catOf(c) { return CAT[c] || CAT.meeting; }
function dynColor(l, d) { return Color.dynamic(new Color(l), new Color(d)); }

async function loadFeed(toggleId) {
  const url = toggleId ? \`\${FEED_URL}?toggle=\${encodeURIComponent(toggleId)}\` : FEED_URL;
  const req = new Request(url);
  req.timeoutInterval = 12;
  return await req.loadJSON();
}

function makeCard(parent, padV = 10, padH = 12, radius = 14) {
  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = CARD;
  box.cornerRadius = radius;
  box.setPadding(padV, padH, padV, padH);
  return box;
}

function addTopBar(w, titleTxt, pillTxt, redBadge, family) {
  const small = family === 'small';
  const top = w.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  top.spacing = small ? 4 : 6;

  const t = top.addText(titleTxt);
  t.font = Font.boldSystemFont(small ? 13 : family === 'medium' ? 15 : 17);
  t.textColor = TEXT;
  t.lineLimit = 1;

  if (redBadge && !small) {
    const tag = top.addStack();
    tag.backgroundColor = RED;
    tag.cornerRadius = 99;
    tag.setPadding(2, 6, 2, 6);
    const tt = tag.addText(redBadge);
    tt.font = Font.boldSystemFont(9.5);
    tt.textColor = Color.white();
  }

  top.addSpacer();

  if (pillTxt) {
    const p = top.addStack();
    p.backgroundColor = PILL;
    p.cornerRadius = 99;
    p.setPadding(small ? 2 : 3, small ? 6 : 8, small ? 2 : 3, small ? 6 : 8);
    const pt = p.addText(pillTxt);
    pt.font = Font.semiboldSystemFont(small ? 9.5 : 10);
    pt.textColor = ACCENT;
    pt.lineLimit = 1;
  }
  w.addSpacer(small ? 6 : 8);
}

function addEventChip(parent, ev, style) {
  // style: 'mini' (소/주간5열) | 'compact' (중/주간카드) | 'full' (대 2줄)
  const c = catOf(ev.category);
  const chip = parent.addStack();
  chip.layoutHorizontally();
  chip.centerAlignContent();
  chip.spacing = style === 'mini' ? 4 : 7;
  chip.backgroundColor = dynColor(c.bgL, c.bgD);
  chip.cornerRadius = style === 'mini' ? 6 : 9;
  chip.setPadding(
    style === 'mini' ? 3 : style === 'compact' ? 4 : 6,
    style === 'mini' ? 5 : 8,
    style === 'mini' ? 3 : style === 'compact' ? 4 : 6,
    style === 'mini' ? 5 : 8
  );

  const bar = chip.addStack();
  bar.size = new Size(style === 'mini' ? 2.5 : 3, style === 'mini' ? 12 : style === 'compact' ? 15 : 22);
  bar.backgroundColor = new Color(c.bar);
  bar.cornerRadius = 2;

  if (style === 'full') {
    const body = chip.addStack();
    body.layoutVertically();
    body.spacing = 1;

    const meta = body.addStack();
    meta.layoutHorizontally();
    meta.centerAlignContent();
    meta.spacing = 5;
    const timeTxt = ev.allDay ? '종일' : \`\${ev.start}–\${ev.end || ''}\`.replace(/–$/, '');
    const tm = meta.addText(timeTxt);
    tm.font = Font.semiboldMonospacedSystemFont(10.5);
    tm.textColor = dynColor(c.txtL, c.txtD);
    tm.lineLimit = 1;
    if (ev.place) {
      const pl = meta.addText(\`· \${ev.place}\`);
      pl.font = Font.mediumSystemFont(10);
      pl.textColor = MUTED;
      pl.lineLimit = 1;
    }
    const tl = body.addText(ev.title);
    tl.font = Font.semiboldSystemFont(12.5);
    tl.textColor = TEXT;
    tl.lineLimit = 1;
  } else {
    if (style === 'compact') {
      const tm = chip.addText(ev.allDay ? '종일' : ev.start);
      tm.font = Font.semiboldMonospacedSystemFont(10);
      tm.textColor = dynColor(c.txtL, c.txtD);
      tm.lineLimit = 1;
    }
    const tl = chip.addText(ev.title);
    tl.font = Font.semiboldSystemFont(style === 'mini' ? 10 : 11.5);
    tl.textColor = TEXT;
    tl.lineLimit = 1;
  }
  chip.addSpacer();
}

function addTodoRow(parent, td, compact, modeParam) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = compact ? 6 : 8;
  row.setPadding(compact ? 3 : 5, 2, compact ? 3 : 5, 2);

  if (td.id) {
    const q = \`toggle=\${encodeURIComponent(td.id)}&mode=\${encodeURIComponent(modeParam || '')}\`;
    row.url = \`scriptable:///run/\${encodeURIComponent(SCRIPT_NAME)}?\${q}\`;
  }

  const sym = SFSymbol.named(td.done ? 'checkmark.circle.fill' : 'circle');
  sym.applyFont(Font.systemFont(compact ? 13 : 16));
  const ic = row.addImage(sym.image);
  ic.imageSize = new Size(compact ? 14 : 17, compact ? 14 : 17);
  ic.tintColor = td.done ? ACCENT : (td.overdue ? RED : FAINT);

  if (td.stars > 0 && !td.done) {
    const st = row.addText('★'.repeat(td.stars));
    st.font = Font.boldSystemFont(compact ? 8.5 : 10);
    st.textColor = STAR_C;
  }

  const txt = row.addText(td.title);
  txt.font = Font.mediumSystemFont(compact ? 11 : 13);
  txt.textColor = td.done ? FAINT : TEXT;
  txt.lineLimit = 1;

  row.addSpacer();

  if (td.overdue && !td.done) {
    const tag = row.addStack();
    tag.backgroundColor = RED_BG;
    tag.cornerRadius = 5;
    tag.setPadding(1, 4.5, 1, 4.5);
    const dt = tag.addText(fmtShortMD(td.dueDate));
    dt.font = Font.semiboldMonospacedSystemFont(compact ? 8.5 : 9.5);
    dt.textColor = RED;
  }
}

/* ── 1) 오늘 일정 (today) ── */
function renderToday(w, data, family) {
  const events = data.events || [];
  const small = family === 'small';
  const medium = family === 'medium';
  const max = small ? 3 : medium ? 3 : 7;
  addTopBar(w, fmtHead(data.date), \`\${events.length}건\`, '오늘', family);

  const card = makeCard(w, small ? 7 : medium ? 8 : 11, small ? 8 : 12, small ? 12 : 14);
  if (events.length === 0) {
    card.addSpacer();
    const e = card.addText('오늘 등록된 일정이 없어요');
    e.font = Font.mediumSystemFont(small ? 11.5 : 13);
    e.textColor = MUTED;
    e.centerAlignText();
    card.addSpacer();
    return;
  }
  for (const [i, ev] of events.slice(0, max).entries()) {
    if (i > 0) card.addSpacer(small ? 4 : 5);
    addEventChip(card, ev, small ? 'mini' : medium ? 'compact' : 'full');
  }
  if (events.length > max) {
    card.addSpacer(3);
    const m = card.addText(\`+\${events.length - max}개 더\`);
    m.font = Font.semiboldSystemFont(10);
    m.textColor = ACCENT;
  }
  card.addSpacer();
}

/* ── 2) 주간 일정 (week) — 주말엔 자동으로 다음 주 표시 ── */
function renderWeek(w, data, family) {
  const allWeek = data.week || [];
  const today = data.date;
  const isNext = !!data.isNextWeek;
  const small = family === 'small';
  const medium = family === 'medium';
  const days = allWeek.filter((d, i) => i < 5 || (d.events && d.events.length > 0)).slice(0, 5);
  const totalEv = days.reduce((s, d) => s + (d.events ? d.events.length : 0), 0);

  const headTitle = isNext ? '다음 주 일정' : '주간 일정';
  addTopBar(w, headTitle, \`\${totalEv}건\`, isNext ? '다음 주' : null, family);

  // 소(2×2): 1개 카드 안에 월~금 5줄 콤팩트 리스트
  if (small) {
    const card = makeCard(w, 6, 8, 12);
    for (const [i, day] of days.entries()) {
      if (i > 0) card.addSpacer(3);
      const isToday = day.date === today;
      const { d, dow } = fmtDowDay(day.date);
      const row = card.addStack();
      row.layoutHorizontally();
      row.centerAlignContent();
      row.spacing = 5;

      const dl = row.addText(\`\${d}(\${dow})\`);
      dl.font = Font.boldSystemFont(10);
      dl.textColor = isToday ? RED : MUTED;

      const evs = day.events || [];
      const txt = row.addText(evs.length ? evs[0].title : '—');
      txt.font = Font.mediumSystemFont(10.5);
      txt.textColor = evs.length ? TEXT : FAINT;
      txt.lineLimit = 1;
      row.addSpacer();
    }
    card.addSpacer();
    return;
  }

  // 중(4×2): Weekendar 주간표처럼 월~금 5열 가로 보드!
  if (medium) {
    const grid = w.addStack();
    grid.layoutHorizontally();
    grid.spacing = 5;
    for (const day of days) {
      const isToday = day.date === today;
      const { d, dow } = fmtDowDay(day.date);
      const col = makeCard(grid, 6, 5, 10);
      col.spacing = 3;

      const dh = col.addStack();
      dh.layoutHorizontally();
      dh.centerAlignContent();
      dh.addSpacer();
      const badge = dh.addStack();
      badge.backgroundColor = isToday ? RED : CANVAS;
      badge.cornerRadius = 99;
      badge.setPadding(1.5, 5, 1.5, 5);
      const dt = badge.addText(\`\${d} \${dow}\`);
      dt.font = Font.boldSystemFont(9.5);
      dt.textColor = isToday ? Color.white() : TEXT;
      dh.addSpacer();

      const evs = day.events || [];
      if (evs.length === 0) {
        col.addSpacer();
        const n = col.addText('—');
        n.font = Font.systemFont(10);
        n.textColor = FAINT;
        n.centerAlignText();
        col.addSpacer();
      } else {
        for (const ev of evs.slice(0, 3)) addEventChip(col, ev, 'mini');
        if (evs.length > 3) {
          const m = col.addText(\`+\${evs.length - 3}\`);
          m.font = Font.semiboldSystemFont(9);
          m.textColor = MUTED;
          m.centerAlignText();
        }
        col.addSpacer();
      }
    }
    return;
  }

  // 대(4×4) / 초대형: 월~금 요일별 날짜 배지 카드 5개 세로 배치
  for (const [i, day] of days.entries()) {
    if (i > 0) w.addSpacer(5);
    const isToday = day.date === today;
    const { d, dow } = fmtDowDay(day.date);
    const card = w.addStack();
    card.layoutHorizontally();
    card.centerAlignContent();
    card.spacing = 10;
    card.backgroundColor = CARD;
    card.cornerRadius = 12;
    card.setPadding(7, 10, 7, 10);

    const db = card.addStack();
    db.layoutVertically();
    db.centerAlignContent();
    db.size = new Size(36, 36);
    db.backgroundColor = isToday ? RED : CANVAS;
    db.cornerRadius = 10;
    const d1 = db.addText(dow);
    d1.font = Font.semiboldSystemFont(9);
    d1.textColor = isToday ? Color.white() : MUTED;
    const d2 = db.addText(String(d));
    d2.font = Font.boldSystemFont(13.5);
    d2.textColor = isToday ? Color.white() : TEXT;

    const evCol = card.addStack();
    evCol.layoutVertically();
    evCol.spacing = 3;
    const evs = day.events || [];
    if (evs.length === 0) {
      const none = evCol.addText('일정 없음');
      none.font = Font.systemFont(11.5);
      none.textColor = FAINT;
    } else {
      for (const ev of evs.slice(0, 2)) addEventChip(evCol, ev, 'compact');
      if (evs.length > 2) {
        const more = evCol.addText(\`+\${evs.length - 2}개 더\`);
        more.font = Font.semiboldSystemFont(9.5);
        more.textColor = ACCENT;
      }
    }
    card.addSpacer();
  }
  w.addSpacer();
}

/* ── 3) 할 일 (todo) ── */
function renderTodo(w, data, family, modeParam) {
  const todos = data.todos || [];
  const openList = todos.filter((x) => !x.done);
  const doneList = todos.filter((x) => x.done);
  const small = family === 'small';
  const medium = family === 'medium';
  const max = small ? 4 : medium ? 4 : 9;
  addTopBar(w, '할 일', \`\${openList.length}개 남음\`, null, family);

  const card = makeCard(w, small ? 7 : medium ? 8 : 10, small ? 8 : 12, small ? 12 : 14);
  if (todos.length === 0) {
    card.addSpacer();
    const e = card.addText('남은 할 일이 없어요 🎉');
    e.font = Font.mediumSystemFont(small ? 11.5 : 13);
    e.textColor = MUTED;
    e.centerAlignText();
    card.addSpacer();
    return;
  }

  const merged = [...openList, ...doneList].slice(0, max);
  let showedDoneSep = false;
  for (const [i, td] of merged.entries()) {
    if (td.done && !showedDoneSep && openList.length > 0) {
      showedDoneSep = true;
      card.addSpacer(4);
      const sep = card.addStack();
      sep.size = new Size(small ? 120 : 280, 1);
      sep.backgroundColor = LINE;
      card.addSpacer(4);
    } else if (i > 0 && !small) {
      const div = card.addStack();
      div.size = new Size(280, 0.5);
      div.backgroundColor = LINE;
    }
    addTodoRow(card, td, small || medium, modeParam);
  }
  if (todos.length > max) {
    card.addSpacer(3);
    const m = card.addText(\`+\${todos.length - max}개 더\`);
    m.font = Font.semiboldSystemFont(10);
    m.textColor = ACCENT;
  }
  card.addSpacer();
}

/* ── 4) 통합 보기 (Parameter 비움) ── */
function renderCombined(w, data, family, modeParam) {
  const events = data.events || [];
  const todos = data.todos || [];
  const openTodos = todos.filter((x) => !x.done);
  const small = family === 'small';

  if (family === 'extraLarge') {
    // 아이패드 초대형: 왼쪽 주간 일정 + 오른쪽 오늘 일정/할 일
    const cols = w.addStack();
    cols.layoutHorizontally();
    cols.spacing = 12;
    const left = cols.addStack();
    left.layoutVertically();
    renderWeek(left, data, 'large');
    const right = cols.addStack();
    right.layoutVertically();
    renderCombined(right, data, 'large', modeParam);
    return;
  }

  addTopBar(w, fmtHead(data.date), \`일정 \${events.length} · 할일 \${openTodos.length}\`, '오늘', family);

  if (small) {
    const card = makeCard(w, 7, 8, 12);
    const evs = events.slice(0, 2);
    for (const [i, ev] of evs.entries()) {
      if (i > 0) card.addSpacer(3);
      addEventChip(card, ev, 'mini');
    }
    for (const td of openTodos.slice(0, Math.max(1, 3 - evs.length))) {
      card.addSpacer(2);
      addTodoRow(card, td, true, modeParam);
    }
    if (evs.length === 0 && openTodos.length === 0) {
      card.addSpacer();
      const e = card.addText('오늘 일정이 없어요');
      e.font = Font.mediumSystemFont(11.5);
      e.textColor = MUTED;
      e.centerAlignText();
    }
    card.addSpacer();
    return;
  }

  if (family === 'medium') {
    const cols = w.addStack();
    cols.layoutHorizontally();
    cols.spacing = 8;

    const lc = makeCard(cols, 8, 9, 12);
    const lh = lc.addText('오늘 일정');
    lh.font = Font.boldSystemFont(10);
    lh.textColor = MUTED;
    lc.addSpacer(4);
    if (events.length === 0) {
      lc.addSpacer();
      const e = lc.addText('일정 없음'); e.font = Font.systemFont(11); e.textColor = FAINT; e.centerAlignText();
      lc.addSpacer();
    } else {
      for (const [i, ev] of events.slice(0, 3).entries()) {
        if (i > 0) lc.addSpacer(3);
        addEventChip(lc, ev, 'compact');
      }
      lc.addSpacer();
    }

    const rc = makeCard(cols, 8, 9, 12);
    const rh = rc.addText(\`할 일 · \${openTodos.length}\`);
    rh.font = Font.boldSystemFont(10);
    rh.textColor = MUTED;
    rc.addSpacer(4);
    if (openTodos.length === 0) {
      rc.addSpacer();
      const e = rc.addText('모두 완료 🎉'); e.font = Font.systemFont(11); e.textColor = FAINT; e.centerAlignText();
      rc.addSpacer();
    } else {
      for (const td of openTodos.slice(0, 4)) addTodoRow(rc, td, true, modeParam);
      rc.addSpacer();
    }
    return;
  }

  // Large (4×4): 상단 오늘 일정 카드 + 하단 할 일 카드
  const evCard = makeCard(w, 10, 12, 14);
  const eh = evCard.addText('오늘 일정');
  eh.font = Font.boldSystemFont(11);
  eh.textColor = MUTED;
  evCard.addSpacer(5);
  if (events.length === 0) {
    const e = evCard.addText('등록된 일정이 없어요');
    e.font = Font.systemFont(12);
    e.textColor = FAINT;
  } else {
    for (const [i, ev] of events.slice(0, 3).entries()) {
      if (i > 0) evCard.addSpacer(5);
      addEventChip(evCard, ev, 'full');
    }
    if (events.length > 3) {
      evCard.addSpacer(3);
      const m = evCard.addText(\`+\${events.length - 3}개 더\`);
      m.font = Font.semiboldSystemFont(10);
      m.textColor = ACCENT;
    }
  }

  w.addSpacer(8);

  const tdCard = makeCard(w, 10, 12, 14);
  const th = tdCard.addText(\`할 일 · \${openTodos.length}\`);
  th.font = Font.boldSystemFont(11);
  th.textColor = MUTED;
  tdCard.addSpacer(4);
  if (todos.length === 0) {
    const e = tdCard.addText('남은 할 일이 없어요 🎉');
    e.font = Font.systemFont(12);
    e.textColor = FAINT;
  } else {
    for (const [i, td] of todos.slice(0, 6).entries()) {
      if (i > 0) {
        const div = tdCard.addStack();
        div.size = new Size(280, 0.5);
        div.backgroundColor = LINE;
      }
      addTodoRow(tdCard, td, false, modeParam);
    }
  }
  tdCard.addSpacer();
}

async function createWidget(toggleId, forcedMode) {
  const family = config.widgetFamily || 'large';
  const w = new ListWidget();
  w.backgroundColor = CANVAS;
  w.url = APP_URL;
  const pad = family === 'small' ? 10 : 12;
  w.setPadding(pad, pad, pad, pad);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  let data;
  try {
    data = await loadFeed(toggleId);
  } catch (e) {
    const err = w.addText('Weekendar 일정을 불러오지 못했어요');
    err.font = Font.mediumSystemFont(12);
    err.textColor = MUTED;
    return w;
  }

  const rawMode = forcedMode !== undefined ? forcedMode : String(args.widgetParameter || '');
  const mode = rawMode.trim().toLowerCase();

  if (mode === 'today' || mode === '오늘' || mode === '일정') renderToday(w, data, family);
  else if (mode === 'week' || mode === '주간') renderWeek(w, data, family);
  else if (mode === 'todo' || mode === '할일') renderTodo(w, data, family, rawMode);
  else renderCombined(w, data, family, rawMode);

  return w;
}

const qp = args.queryParameters || {};
const widget = await createWidget(qp.toggle || null, qp.mode);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (qp.toggle) {
  Script.setWidget(widget);
  App.close();
} else {
  await widget.presentLarge();
}
Script.complete();
`
}
