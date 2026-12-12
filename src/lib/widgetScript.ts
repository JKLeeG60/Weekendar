/**
 * 아이폰·아이패드 Scriptable 홈 화면 위젯 생성기 (Apple Native 캘린더·미리알림 스타일)
 * - 풀블리드 단일 배경 + 0.5pt 풀폭 구분선 + 정중앙 날짜 배지 + SF Symbol 체크박스
 * - 지원 크기: small(2×2) · medium(4×2) · large(4×4) · extraLarge(iPad)
 * - 지원 모드(Parameter): today(오늘 일정) · week(주간 일정, 주말엔 다음 주) · todo(할 일) · 비움(통합)
 * - 할 일 행 탭 → DB 완료 토글 후 위젯 즉시 갱신
 */
export function buildScriptableCode(widgetUrl: string, appUrl: string): string {
  return `// Weekendar 아이폰·아이패드 홈 화면 위젯 (Apple Native Style)
// ★ 위젯 스택(위아래 슬라이드):
//   같은 크기 위젯 3개를 겹쳐 놓고 Parameter 에 today / week / todo 입력
// ★ 할 일 체크: 위젯에서 할 일 항목을 누르면 바로 완료 체크/해제됩니다!

const FEED_URL = ${JSON.stringify(widgetUrl)};
const APP_URL = ${JSON.stringify(appUrl)};
const SCRIPT_NAME = Script.name();

const CAT = {
  meeting:  { bar: '#0a84ff', bgL: '#eef5ff', bgD: '#16273d', txtL: '#0062cc', txtD: '#70b8ff' },
  work:     { bar: '#5e5ce6', bgL: '#f1f0ff', bgD: '#21203e', txtL: '#4846c9', txtD: '#a8a7ff' },
  personal: { bar: '#30d158', bgL: '#edfbf1', bgD: '#152d1d', txtL: '#1d8338', txtD: '#6ce38a' },
  leave:    { bar: '#ff9f0a', bgL: '#fff6e6', bgD: '#342611', txtL: '#b26500', txtD: '#ffc462' },
  halfday:  { bar: '#ff9f0a', bgL: '#fff6e6', bgD: '#342611', txtL: '#b26500', txtD: '#ffc462' },
  outside:  { bar: '#32ade6', bgL: '#ebf8ff', bgD: '#132b36', txtL: '#0e74a3', txtD: '#7ed5ff' },
  trip:     { bar: '#bf5af2', bgL: '#f8eeff', bgD: '#2d1a3b', txtL: '#892cc7', txtD: '#dc9fff' },
  training: { bar: '#30b0c7', bgL: '#eaf8fb', bgD: '#132d33', txtL: '#157688', txtD: '#72d8ea' },
};

const BG      = Color.dynamic(new Color('#ffffff'), new Color('#1c1c1e'));
const SUB_BG  = Color.dynamic(new Color('#f2f2f7'), new Color('#2c2c2e'));
const TEXT    = Color.dynamic(new Color('#1d1d1f'), new Color('#f5f5f7'));
const MUTED   = Color.dynamic(new Color('#6e6e73'), new Color('#98989d'));
const FAINT   = Color.dynamic(new Color('#aeaeb2'), new Color('#636366'));
const ACCENT  = Color.dynamic(new Color('#007aff'), new Color('#0a84ff'));
const RED     = Color.dynamic(new Color('#ff3b30'), new Color('#ff453a'));
const RED_BG  = Color.dynamic(new Color('#ffeceb'), new Color('#3a1816'));
const STAR_C  = Color.dynamic(new Color('#ff9f0a'), new Color('#ffd60a'));
const CARRY_C = Color.dynamic(new Color('#cc7700'), new Color('#ff9f0a'));
const CARRY_BG = Color.dynamic(new Color('#fff3e0'), new Color('#362612'));
const LINE    = Color.dynamic(new Color('#e5e5ea'), new Color('#38383a'));
const PILL_BG = Color.dynamic(new Color('#edf4ff'), new Color('#172a45'));

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const DOW_FULL = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const w = new Date(y, m - 1, d).getDay();
  return { y, m, d, dow: DOW[w], dowFull: DOW_FULL[w] };
}
function fmtHead(iso) {
  const p = parseISO(iso);
  return \`\${p.m}. \${p.d}.(\${p.dow})\`;
}
function fmtDotMD(iso) {
  const [, m, d] = iso.split('-').map(Number);
  return \`\${m}. \${d}.\`;
}
function catOf(c) { return CAT[c] || CAT.meeting; }
function dynColor(l, d) { return Color.dynamic(new Color(l), new Color(d)); }

async function loadFeed(toggleId) {
  const url = toggleId ? \`\${FEED_URL}?toggle=\${encodeURIComponent(toggleId)}\` : FEED_URL;
  const req = new Request(url);
  req.timeoutInterval = 12;
  return await req.loadJSON();
}

/** 가로 100% 풀폭 0.5pt 헤어라인 구분선 (위젯 크기 무관하게 늘 정확히 맞음) */
function addHairline(parent) {
  const hr = parent.addStack();
  hr.layoutHorizontally();
  hr.backgroundColor = LINE;
  hr.setPadding(0.5, 0, 0, 0);
  hr.addSpacer();
}

/** 정중앙 정렬 텍스트 줄 (VStack 내부 중앙 정렬 보장) */
function addCenteredText(parent, str, font, color) {
  const r = parent.addStack();
  r.layoutHorizontally();
  r.addSpacer();
  const t = r.addText(str);
  t.font = font;
  t.textColor = color;
  t.lineLimit = 1;
  r.addSpacer();
  return t;
}

/** 애플 네이티브 스타일 상단 헤더 (Eyebrow + 굵은 제목 + 우측 카운트 배지) */
function addAppleHeader(w, eyebrow, titleTxt, pillTxt, eyebrowColor, family) {
  const small = family === 'small';
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();

  const left = head.addStack();
  left.layoutVertically();
  left.spacing = 1;

  if (eyebrow) {
    const eb = left.addText(eyebrow);
    eb.font = Font.boldSystemFont(small ? 9.5 : 11);
    eb.textColor = eyebrowColor || RED;
    eb.lineLimit = 1;
  }
  const tl = left.addText(titleTxt);
  tl.font = Font.boldSystemFont(small ? 15 : family === 'medium' ? 17 : 19);
  tl.textColor = TEXT;
  tl.lineLimit = 1;

  head.addSpacer();

  if (pillTxt) {
    const p = head.addStack();
    p.backgroundColor = PILL_BG;
    p.cornerRadius = 99;
    p.setPadding(small ? 2 : 3, small ? 6 : 8, small ? 2 : 3, small ? 6 : 8);
    const pt = p.addText(pillTxt);
    pt.font = Font.semiboldSystemFont(small ? 9.5 : 10.5);
    pt.textColor = ACCENT;
    pt.lineLimit = 1;
  }

  w.addSpacer(small ? 6 : 8);
  addHairline(w);
  w.addSpacer(small ? 6 : 8);
}

/** 일정 칩: style = 'mini' | 'row' | 'card' */
function addEventChip(parent, ev, style, allowTwoLines) {
  const c = catOf(ev.category);
  const chip = parent.addStack();
  chip.layoutHorizontally();
  chip.centerAlignContent();
  chip.spacing = style === 'mini' ? 4 : 7;
  chip.backgroundColor = dynColor(c.bgL, c.bgD);
  chip.cornerRadius = style === 'mini' ? 6 : 8;
  chip.setPadding(
    style === 'mini' ? 3 : style === 'row' ? 5 : 7,
    style === 'mini' ? 5 : 8,
    style === 'mini' ? 3 : style === 'row' ? 5 : 7,
    style === 'mini' ? 5 : 8
  );

  const bar = chip.addStack();
  bar.size = new Size(style === 'mini' ? 2.5 : 3, style === 'card' ? 28 : allowTwoLines ? 24 : 15);
  bar.backgroundColor = new Color(c.bar);
  bar.cornerRadius = 2;

  const col = chip.addStack();
  col.layoutVertically();
  col.spacing = 1.5;

  if (style === 'card') {
    const tl = col.addText(ev.title);
    tl.font = Font.semiboldSystemFont(13);
    tl.textColor = TEXT;
    tl.lineLimit = allowTwoLines ? 2 : 1;

    const meta = col.addStack();
    meta.layoutHorizontally();
    meta.centerAlignContent();
    meta.spacing = 5;
    const timeStr = ev.allDay ? '종일' : \`\${ev.start} – \${ev.end || ''}\`.replace(/ – $/, '');
    const tm = meta.addText(timeStr);
    tm.font = Font.mediumMonospacedSystemFont(10.5);
    tm.textColor = dynColor(c.txtL, c.txtD);
    tm.lineLimit = 1;
    if (ev.place) {
      const pl = meta.addText(\`· \${ev.place}\`);
      pl.font = Font.mediumSystemFont(10.5);
      pl.textColor = MUTED;
      pl.lineLimit = 1;
    }
  } else if (style === 'row') {
    const r = col.addStack();
    r.layoutHorizontally();
    r.topAlignContent();
    r.spacing = 5;
    const tm = r.addText(ev.allDay ? '종일' : ev.start);
    tm.font = Font.semiboldMonospacedSystemFont(10.5);
    tm.textColor = dynColor(c.txtL, c.txtD);
    tm.lineLimit = 1;

    const tl = r.addText(ev.title);
    tl.font = Font.semiboldSystemFont(12);
    tl.textColor = TEXT;
    tl.lineLimit = allowTwoLines ? 2 : 1;
  } else {
    const tl = col.addText(ev.title);
    tl.font = Font.semiboldSystemFont(10);
    tl.textColor = TEXT;
    tl.lineLimit = 1;
  }

  chip.addSpacer();
}

/** Weekendar 스타일 둥근 네모 체크박스 할 일 행 (탭하면 완료 토글) */
function addTodoRow(parent, td, compact, modeParam) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = compact ? 7 : 9;
  row.setPadding(compact ? 3.5 : 5.5, 0, compact ? 3.5 : 5.5, 0);

  if (td.id) {
    const q = \`toggle=\${encodeURIComponent(td.id)}&mode=\${encodeURIComponent(modeParam || '')}\`;
    row.url = \`scriptable:///run/\${encodeURIComponent(SCRIPT_NAME)}?\${q}\`;
  }

  // Weekendar .check 와 동일한 둥근 네모 체크박스 (미완료: 빈 둥근 네모, 완료: 회색 채워진 네모 체크)
  const sym = SFSymbol.named(td.done ? 'checkmark.square.fill' : 'square');
  sym.applyFont(Font.systemFont(compact ? 14 : 17));
  const ic = row.addImage(sym.image);
  ic.imageSize = new Size(compact ? 15 : 18, compact ? 15 : 18);
  ic.tintColor = FAINT;

  if (td.stars > 0 && !td.done) {
    const st = row.addText('★'.repeat(td.stars));
    st.font = Font.boldSystemFont(compact ? 8.5 : 10);
    st.textColor = STAR_C;
  }

  const txt = row.addText(td.title);
  txt.font = Font.mediumSystemFont(compact ? 11.5 : 13.5);
  txt.textColor = td.done ? FAINT : TEXT;
  txt.lineLimit = 1;

  row.addSpacer();

  // Weekendar .carry 와 동일한 주황 알약 이월 배지
  if (td.overdue && !td.done) {
    const tag = row.addStack();
    tag.backgroundColor = CARRY_BG;
    tag.cornerRadius = 99;
    tag.setPadding(1.5, 6, 1.5, 6);
    const dt = tag.addText(fmtHead(td.dueDate));
    dt.font = Font.semiboldMonospacedSystemFont(compact ? 8.5 : 9.5);
    dt.textColor = CARRY_C;
  }
}

/** 정중앙 날짜 배지 (월 / 14) */
function addDateBadge(parent, dow, d, isToday, sizePx = 38) {
  const db = parent.addStack();
  db.layoutVertically();
  db.centerAlignContent();
  db.size = new Size(sizePx, sizePx);
  db.backgroundColor = isToday ? RED : SUB_BG;
  db.cornerRadius = 10;
  db.spacing = 0;

  addCenteredText(db, dow, Font.semiboldSystemFont(9.5), isToday ? Color.white() : MUTED);
  addCenteredText(db, String(d), Font.boldSystemFont(14), isToday ? Color.white() : TEXT);
}

/* ═════════ 1) 오늘 일정 (Parameter: today) ═════════ */
function renderToday(w, data, family, modeParam) {
  const p = parseISO(data.date);
  const events = data.events || [];
  const openTodos = (data.todos || []).filter((x) => !x.done);
  const small = family === 'small';
  const medium = family === 'medium';

  addAppleHeader(w, \`\${p.m}월 · \${p.dowFull}\`, \`\${p.d}일 오늘\`, \`\${events.length}건\`, RED, family);

  if (events.length === 0) {
    // 빈 상태: 애플 기본 캘린더처럼 아이콘 + 안내, 큰 위젯은 아래에 남은 할 일 미리보기 배치
    const emptyBox = w.addStack();
    emptyBox.layoutVertically();
    emptyBox.spacing = 4;
    if (!small) emptyBox.addSpacer(medium ? 4 : 16);

    const icRow = emptyBox.addStack();
    icRow.layoutHorizontally();
    icRow.addSpacer();
    const sym = SFSymbol.named('calendar.badge.checkmark');
    sym.applyFont(Font.systemFont(small ? 22 : 28));
    const img = icRow.addImage(sym.image);
    img.imageSize = new Size(small ? 24 : 30, small ? 24 : 30);
    img.tintColor = FAINT;
    icRow.addSpacer();

    addCenteredText(emptyBox, '오늘 예정된 일정이 없어요', Font.mediumSystemFont(small ? 11 : 13), MUTED);

    if (family === 'large' && openTodos.length > 0) {
      w.addSpacer(18);
      addHairline(w);
      w.addSpacer(10);
      const th = w.addText(\`남은 할 일 · \${openTodos.length}\`);
      th.font = Font.boldSystemFont(11);
      th.textColor = MUTED;
      w.addSpacer(4);
      for (const [i, td] of openTodos.slice(0, 5).entries()) {
        if (i > 0) addHairline(w);
        addTodoRow(w, td, false, modeParam);
      }
    }
    w.addSpacer();
    return;
  }

  const max = small ? 3 : medium ? 3 : 6;
  for (const [i, ev] of events.slice(0, max).entries()) {
    if (i > 0) w.addSpacer(small ? 4 : 6);
    addEventChip(w, ev, small ? 'mini' : medium ? 'row' : 'card', events.length <= 3);
  }
  if (events.length > max) {
    w.addSpacer(4);
    const m = w.addText(\`+\${events.length - max}개 더 보기\`);
    m.font = Font.semiboldSystemFont(10.5);
    m.textColor = ACCENT;
  }
  w.addSpacer();
}

/* ═════════ 2) 주간 일정 (Parameter: week · 주말엔 다음 주 자동) ═════════ */
function renderWeek(w, data, family) {
  const allWeek = data.week || [];
  const today = data.date;
  const isNext = !!data.isNextWeek;
  const small = family === 'small';
  const medium = family === 'medium';
  const days = allWeek.filter((d, i) => i < 5 || (d.events && d.events.length > 0)).slice(0, 5);
  const totalEv = days.reduce((s, d) => s + (d.events ? d.events.length : 0), 0);

  const rangeLabel = days.length >= 2
    ? \`\${fmtDotMD(days[0].date)} – \${fmtDotMD(days[days.length - 1].date)}\`
    : '';
  addAppleHeader(
    w,
    isNext ? \`NEXT WEEK · \${rangeLabel}\` : \`THIS WEEK · \${rangeLabel}\`,
    isNext ? '다음 주 일정' : '주간 일정',
    \`\${totalEv}건\`,
    isNext ? ACCENT : RED,
    family
  );

  // 소(2×2): 5일 콤팩트 리스트
  if (small) {
    for (const [i, day] of days.entries()) {
      if (i > 0) w.addSpacer(4);
      const isToday = day.date === today;
      const { d, dow } = parseISO(day.date);
      const row = w.addStack();
      row.layoutHorizontally();
      row.centerAlignContent();
      row.spacing = 6;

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
    w.addSpacer();
    return;
  }

  // 중(4×2): 월~금 5열 미니 주간 보드
  if (medium) {
    const grid = w.addStack();
    grid.layoutHorizontally();
    grid.spacing = 5;
    for (const day of days) {
      const isToday = day.date === today;
      const { d, dow } = parseISO(day.date);
      const col = grid.addStack();
      col.layoutVertically();
      col.backgroundColor = SUB_BG;
      col.cornerRadius = 10;
      col.setPadding(6, 5, 6, 5);
      col.spacing = 3;

      const dh = col.addStack();
      dh.layoutHorizontally();
      dh.addSpacer();
      const b = dh.addStack();
      b.backgroundColor = isToday ? RED : BG;
      b.cornerRadius = 99;
      b.setPadding(1.5, 5, 1.5, 5);
      const dt = b.addText(\`\${d} \${dow}\`);
      dt.font = Font.boldSystemFont(9.5);
      dt.textColor = isToday ? Color.white() : TEXT;
      dh.addSpacer();

      const evs = day.events || [];
      if (evs.length === 0) {
        col.addSpacer();
        addCenteredText(col, '—', Font.systemFont(10), FAINT);
        col.addSpacer();
      } else {
        for (const ev of evs.slice(0, 2)) addEventChip(col, ev, 'mini', false);
        if (evs.length > 2) addCenteredText(col, \`+\${evs.length - 2}\`, Font.semiboldSystemFont(9), MUTED);
        col.addSpacer();
      }
    }
    return;
  }

  // 대(4×4): 5개 요일 행을 위젯 전체 높이에 균등 배치 (하단 빈 공백 제거!)
  for (const [i, day] of days.entries()) {
    if (i > 0) {
      w.addSpacer();
      addHairline(w);
      w.addSpacer();
    }
    const isToday = day.date === today;
    const { d, dow } = parseISO(day.date);

    const row = w.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.spacing = 10;

    addDateBadge(row, dow, d, isToday, 38);

    const evCol = row.addStack();
    evCol.layoutVertically();
    evCol.spacing = 3;
    const evs = day.events || [];
    if (evs.length === 0) {
      const emptyRow = evCol.addStack();
      emptyRow.layoutHorizontally();
      const none = emptyRow.addText('일정 없음');
      none.font = Font.systemFont(12);
      none.textColor = FAINT;
      emptyRow.addSpacer();
    } else {
      for (const ev of evs.slice(0, 2)) {
        addEventChip(evCol, ev, 'row', evs.length === 1);
      }
      if (evs.length > 2) {
        const more = evCol.addText(\`+\${evs.length - 2}개 더\`);
        more.font = Font.semiboldSystemFont(10);
        more.textColor = ACCENT;
      }
    }
  }
  w.addSpacer();
}

/* ═════════ 3) 할 일 (Parameter: todo) ═════════ */
function renderTodo(w, data, family, modeParam) {
  const todos = data.todos || [];
  const openList = todos.filter((x) => !x.done);
  const doneList = todos.filter((x) => x.done);
  const small = family === 'small';
  const medium = family === 'medium';
  const max = small ? 4 : medium ? 4 : 9;

  const p = parseISO(data.date);
  addAppleHeader(w, \`\${p.m}. \${p.d}.(\${p.dow})\`, '할 일', \`\${openList.length}개 남음\`, ACCENT, family);

  if (todos.length === 0) {
    w.addSpacer();
    addCenteredText(w, '남은 할 일이 없어요 🎉', Font.mediumSystemFont(small ? 11.5 : 13.5), MUTED);
    w.addSpacer();
    return;
  }

  const merged = [...openList, ...doneList].slice(0, max);
  let showedDone = false;
  for (const [i, td] of merged.entries()) {
    if (td.done && !showedDone && openList.length > 0) {
      showedDone = true;
      w.addSpacer(4);
      addHairline(w);
      w.addSpacer(4);
      const dl = w.addText(\`완료 · \${doneList.length}\`);
      dl.font = Font.boldSystemFont(10);
      dl.textColor = FAINT;
      w.addSpacer(2);
    } else if (i > 0 && !small) {
      addHairline(w);
    }
    addTodoRow(w, td, small || medium, modeParam);
  }
  if (todos.length > max) {
    w.addSpacer(4);
    const m = w.addText(\`+\${todos.length - max}개 더\`);
    m.font = Font.semiboldSystemFont(10.5);
    m.textColor = ACCENT;
  }
  w.addSpacer();
}

/* ═════════ 4) 통합 보기 (Parameter 비움) ═════════ */
function renderCombined(w, data, family, modeParam) {
  const p = parseISO(data.date);
  const events = data.events || [];
  const todos = data.todos || [];
  const openTodos = todos.filter((x) => !x.done);
  const small = family === 'small';

  if (family === 'extraLarge') {
    const cols = w.addStack();
    cols.layoutHorizontally();
    cols.spacing = 16;
    const left = cols.addStack();
    left.layoutVertically();
    renderWeek(left, data, 'large');
    const right = cols.addStack();
    right.layoutVertically();
    renderCombined(right, data, 'large', modeParam);
    return;
  }

  addAppleHeader(w, \`\${p.m}월 · \${p.dowFull}\`, \`\${p.d}일\`, \`일정 \${events.length} · 할일 \${openTodos.length}\`, RED, family);

  if (small) {
    const evs = events.slice(0, 2);
    for (const [i, ev] of evs.entries()) {
      if (i > 0) w.addSpacer(3);
      addEventChip(w, ev, 'mini', false);
    }
    for (const td of openTodos.slice(0, Math.max(1, 3 - evs.length))) {
      w.addSpacer(2);
      addTodoRow(w, td, true, modeParam);
    }
    if (evs.length === 0 && openTodos.length === 0) {
      w.addSpacer();
      addCenteredText(w, '오늘 일정이 없어요', Font.mediumSystemFont(11.5), MUTED);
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
      const e = left.addText('일정 없음'); e.font = Font.systemFont(11.5); e.textColor = FAINT;
    } else {
      for (const ev of events.slice(0, 3)) addEventChip(left, ev, 'row', false);
    }
    left.addSpacer();

    const vdiv = cols.addStack();
    vdiv.size = new Size(0.5, 86);
    vdiv.backgroundColor = LINE;

    const right = cols.addStack();
    right.layoutVertically();
    right.spacing = 2;
    const rh = right.addText(\`할 일 · \${openTodos.length}\`);
    rh.font = Font.boldSystemFont(10);
    rh.textColor = MUTED;
    if (openTodos.length === 0) {
      const e = right.addText('모두 완료 🎉'); e.font = Font.systemFont(11.5); e.textColor = FAINT;
    } else {
      for (const td of openTodos.slice(0, 4)) addTodoRow(right, td, true, modeParam);
    }
    right.addSpacer();
    return;
  }

  // Large (4×4): 상단 오늘 일정 + 구분선 + 하단 할 일
  const eh = w.addText('오늘 일정');
  eh.font = Font.boldSystemFont(11);
  eh.textColor = MUTED;
  w.addSpacer(5);
  if (events.length === 0) {
    const e = w.addText('등록된 일정이 없어요');
    e.font = Font.systemFont(12.5);
    e.textColor = FAINT;
  } else {
    for (const [i, ev] of events.slice(0, 3).entries()) {
      if (i > 0) w.addSpacer(5);
      addEventChip(w, ev, 'card', false);
    }
  }

  w.addSpacer(12);
  addHairline(w);
  w.addSpacer(10);

  const th = w.addText(\`할 일 · \${openTodos.length}\`);
  th.font = Font.boldSystemFont(11);
  th.textColor = MUTED;
  w.addSpacer(4);
  if (todos.length === 0) {
    const e = w.addText('남은 할 일이 없어요 🎉');
    e.font = Font.systemFont(12.5);
    e.textColor = FAINT;
  } else {
    for (const [i, td] of todos.slice(0, 6).entries()) {
      if (i > 0) addHairline(w);
      addTodoRow(w, td, false, modeParam);
    }
  }
  w.addSpacer();
}

async function createWidget(toggleId, forcedMode) {
  const family = config.widgetFamily || 'large';
  const w = new ListWidget();
  w.backgroundColor = BG;
  w.url = APP_URL;
  const pad = family === 'small' ? 12 : 16;
  w.setPadding(pad, pad, pad, pad);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  let data;
  try {
    data = await loadFeed(toggleId);
  } catch (e) {
    addCenteredText(w, 'Weekendar 일정을 불러오지 못했어요', Font.mediumSystemFont(12), MUTED);
    return w;
  }

  const rawMode = forcedMode !== undefined ? forcedMode : String(args.widgetParameter || '');
  const mode = rawMode.trim().toLowerCase();

  if (mode === 'today' || mode === '오늘' || mode === '일정') renderToday(w, data, family, rawMode);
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
