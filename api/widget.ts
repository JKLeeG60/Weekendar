// 아이폰 Scriptable 홈 화면 위젯 통합 API
// - GET /widget/<토큰>.js   : 최신 애플 네이티브 스타일 위젯 실행 코드 반환 (자동 업데이트용)
// - GET /widget/<토큰>.json : 오늘 일정·주간 일정·할 일 JSON 반환 (?toggle=<todoId> 시 완료 토글 후 반환)
const URL_ = process.env.VITE_SUPABASE_URL || 'https://lgloslfmoetlojuaqage.supabase.co'
const KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_O1eG2Jw3q3BKdAtpba8Khw_ayIyJCMj'

function buildWidgetRuntimeCode(feedUrl: string, appUrl: string): string {
  return `// Weekendar 아이폰·아이패드 홈 화면 위젯 런타임 (서버 자동 업데이트)
const FEED_URL = ${JSON.stringify(feedUrl)};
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

const BG       = Color.dynamic(new Color('#ffffff'), new Color('#1c1c1e'));
const SUB_BG   = Color.dynamic(new Color('#f2f2f7'), new Color('#2c2c2e'));
const TEXT     = Color.dynamic(new Color('#1d1d1f'), new Color('#f5f5f7'));
const MUTED    = Color.dynamic(new Color('#6e6e73'), new Color('#98989d'));
const FAINT    = Color.dynamic(new Color('#aeaeb2'), new Color('#636366'));
const ACCENT   = Color.dynamic(new Color('#007aff'), new Color('#0a84ff'));
const RED      = Color.dynamic(new Color('#ff3b30'), new Color('#ff453a'));
const STAR_C   = Color.dynamic(new Color('#ff9f0a'), new Color('#ffd60a'));
const CARRY_C  = Color.dynamic(new Color('#cc7700'), new Color('#ff9f0a'));
const CARRY_BG = Color.dynamic(new Color('#fff3e0'), new Color('#362612'));
const LINE     = Color.dynamic(new Color('#e5e5ea'), new Color('#38383a'));
const PILL_BG  = Color.dynamic(new Color('#edf4ff'), new Color('#172a45'));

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
function catOf(ev) {
  if (ev && ev.extColor) {
    return { bar: ev.extColor, bgL: '#f2f2f7', bgD: '#242428', txtL: ev.extColor, txtD: ev.extColor };
  }
  return CAT[ev && ev.category] || CAT.meeting;
}
function dynColor(l, d) { return Color.dynamic(new Color(l), new Color(d)); }

async function loadFeed(toggleId) {
  const url = toggleId ? \`\${FEED_URL}?toggle=\${encodeURIComponent(toggleId)}\` : FEED_URL;
  const req = new Request(url);
  req.timeoutInterval = 12;
  return await req.loadJSON();
}

function addHairline(parent) {
  const hr = parent.addStack();
  hr.layoutHorizontally();
  hr.backgroundColor = LINE;
  hr.setPadding(0.5, 0, 0, 0);
  hr.addSpacer();
}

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

function addEventChip(parent, ev, style, allowTwoLines) {
  const c = catOf(ev);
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

function renderToday(w, data, family, modeParam) {
  const p = parseISO(data.date);
  const events = data.events || [];
  const openTodos = (data.todos || []).filter((x) => !x.done);
  const small = family === 'small';
  const medium = family === 'medium';

  addAppleHeader(w, \`\${p.m}월 · \${p.dowFull}\`, \`\${p.d}일 오늘\`, \`\${events.length}건\`, RED, family);

  if (events.length === 0) {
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
      addEventChip(evCardSafe(w), ev, 'card', false);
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

function evCardSafe(w) { return w; }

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

export default async function handler(req: any, res: any) {
  const raw = String((req.query && req.query.token) || '')
  const isCode = raw.endsWith('.js') || req.query?.code === '1'
  const token = raw.replace(/\.(json|js)$/, '')
  if (!/^[a-f0-9]{32,128}$/.test(token)) {
    res.status(404).json({ error: 'Not found' })
    return
  }

  // .js 요청: Scriptable 자동 로더가 최신 위젯 UI 코드를 받아갈 때 사용
  if (isCode) {
    const proto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim()
    const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || 'weekendar.vercel.app').split(',')[0].trim()
    const origin = `${proto}://${host}`
    const code = buildWidgetRuntimeCode(`${origin}/widget/${token}.json`, origin)
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
    res.setHeader('Cache-Control', 'public, max-age=60')
    res.status(200).send(code)
    return
  }

  const toggleId = typeof req.query?.toggle === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.toggle)
    ? req.query.toggle
    : null
  const dateParam = typeof req.query?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
    ? req.query.date
    : null

  try {
    if (toggleId) {
      await fetch(`${URL_}/rest/v1/rpc/widget_toggle_todo`, {
        method: 'POST',
        headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: token, p_todo_id: toggleId }),
      })
    }
    const r = await fetch(`${URL_}/rest/v1/rpc/widget_feed`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(dateParam ? { p_token: token, p_date: dateParam } : { p_token: token }),
    })
    if (!r.ok) {
      res.status(502).json({ error: 'Widget feed unavailable' })
      return
    }
    const data = await r.json()
    if (!data) {
      res.status(404).json({ error: 'Not found' })
      return
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', toggleId ? 'no-store' : 'private, max-age=30')
    res.status(200).json(data)
  } catch {
    res.status(502).json({ error: 'Widget feed unavailable' })
  }
}
