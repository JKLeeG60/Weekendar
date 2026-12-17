import React, { useEffect, useRef, useState } from 'react'
import { popup } from '../lib/bus'
import { useStore } from '../lib/store'
import { dueState, goesTo } from '../lib/attend'
import { useUI } from '../lib/ui'
import { isMultiDay, occurrencesOn, spanLabel } from '../lib/events'
import { addDays, fmtHead, parse, todayStr } from '../lib/date'
import type { Occurrence, Todo } from '../lib/types'
import { Rich, t } from '../lib/i18n'
import { WeekGoalSection } from './WeekGoals'
import { MemoPane } from './Memo'
/** 할 일 목록 안에서는 변수 이름 t(할 일)와 겹치므로 tr 로 부른다 */
const tr = t
import { MiniCalendar } from './MiniCalendar'
import { Avatar, Icon } from './ui'
import { GestureRow, useEventActions } from './DayDrop'
import { endDayDrag, moveDayDrag, startDayDrag } from '../lib/dayDrag'

export function DayAgenda({ embedded }: { embedded?: boolean } = {}) {
  const { db, me, updateEvent, addEvent, absences } = useStore()
  const { selected, setSelected, openModal, showToast } = useUI()
  const act = useEventActions()
  const [cal, setCal] = useState(false)
  // 내 일정 + 초대받아 가는 회의 (불참은 빼고)
  const all = occurrencesOn(db.events.filter((e) => goesTo(e, me?.id)), selected)
  const allDay = all.filter((o) => isMultiDay(o))
  const mine = all.filter((o) => !isMultiDay(o))
  const today = todayStr()
  const isToday = selected === today

  return (
      <section className="panel-half">
        {embedded ? (
          <div className="panel-head compact">
            <h3 className="section-label big">{t('내 일정')}</h3>
            <button className="icon-btn accent" onClick={() => openModal({ type: 'event', date: selected })} aria-label={t('일정 추가')} title={t('일정 추가 (N)')}>
              <Icon name="plus" />
            </button>
          </div>
        ) : (
        <div className="panel-head">
          <div className="datenav">
            <button className="icon-btn" onClick={() => setSelected(addDays(selected, -1))} aria-label={t('전날')}><Icon name="chevL" /></button>
            <div className="datebtn-wrap">
              <button className="datebtn" onClick={() => setCal((v) => !v)} aria-haspopup="dialog" aria-expanded={cal}>
                {fmtHead(selected)}
              </button>
              {cal && (
                <MiniCalendar
                  selected={selected}
                  onPick={(d) => { setSelected(d); setCal(false) }}
                  onClose={() => setCal(false)}
                />
              )}
            </div>
            <button className="icon-btn" onClick={() => setSelected(addDays(selected, 1))} aria-label={t('다음날')}><Icon name="chevR" /></button>
            {/* 오늘이면 빨간 뱃지, 다른 날이면 오늘 방향 화살표 버튼(누르면 바로 오늘로 이동) */}
            {isToday ? (
              <span className="today-tag">{t('오늘')}</span>
            ) : (
              <button type="button" className="today-go" onClick={() => setSelected(today)} title={t('오늘로 이동')}>
                {selected < today ? `${t('오늘')} →` : `← ${t('오늘')}`}
              </button>
            )}
          </div>
          <button className="icon-btn accent" onClick={() => openModal({ type: 'event', date: selected })} aria-label={t('일정 추가')} title={t('일정 추가 (N)')}>
            <Icon name="plus" />
          </button>
        </div>
        )}
        {allDay.length > 0 && (
          <div className="allday">
            <span className="allday-label">{t('종일')}</span>
            <div className="allday-list">
              {allDay.map((o) => (
                <button key={o.id} className="allday-item" data-cat={o.category} data-base={o.baseId} style={o.extColor ? ({ ['--cc' as string]: o.extColor } as React.CSSProperties) : undefined} onClick={() => openModal({ type: 'detail', occ: o })}>
                  <b>{o.title}</b>{o.endDate! > o.date && <small>{spanLabel(o)}</small>}
                </button>
              ))}
            </div>
          </div>
        )}
        <Timeline
          occs={mine}
          date={selected}
          // 초대받은 회의 · 휴가·출장 신청으로 생긴 일정은 끌어 옮기지 않는다 (부재 관리에서 바꿈)
          fixed={(o) => o.ownerId !== me?.id || absences.some((a) => a.eventId === o.baseId && a.status === 'approved')}
          onAdd={(t) => openModal({ type: 'event', date: selected, start: t })}
          onAddRange={(st, en) => openModal({ type: 'event', date: selected, draft: { start: st, end: en } })}
          onOpen={(o) => openModal({ type: 'detail', occ: o })}
          onMoveDay={(o, day) => act.moveEvent(o.baseId, selected, day)}
          onChange={(o, start, end) => {
            updateEvent(o.baseId, { start, end })
            showToast(t('{range}로 옮겼어요', { range: `${start}–${end}` }) + (o.repeat !== 'none' ? t(' (반복 일정 전체)') : ''))
          }}
          onDropTodo={(todoId, start, end) => {
            const t = db.todos.find((x) => x.id === todoId)
            if (!t) return
            // 할 일은 비공개라, 할 일에서 만든 일정도 기본은 '나만 보기'
            addEvent({ title: t.text, date: selected, start, end, place: '', category: 'work', repeat: 'none', shared: false })
            popup({ id: 'tb_' + Date.now(), title: tr('할 일을 일정으로 잡았어요'), text: `${start}–${end} ${t.text} · ${tr('나만 보기')}`, tag: tr('일정 추가'), icon: 'cal' })
          }}
        />
      </section>
  )
}

type PanelTab = 'agenda' | 'todo' | 'memo'
const TAB_KEY = 'weekendar-panel-tab'
const readTab = (): PanelTab => {
  try {
    const v = localStorage.getItem(TAB_KEY)
    return v === 'agenda' || v === 'todo' || v === 'memo' ? v : 'agenda'
  } catch { return 'agenda' }
}

export function PersonalPanel() {
  const { db, me } = useStore()
  const { selected, setSelected } = useUI()
  const [tab, setTabState] = useState<PanelTab>(readTab)
  const [cal, setCal] = useState(false)
  const setTab = (v: PanelTab) => {
    setTabState(v)
    try { localStorage.setItem(TAB_KEY, v) } catch { /* 무시 */ }
  }
  // 검색 결과 등에서 메모를 열면 자동으로 메모 탭으로 전환
  useEffect(() => {
    const h = () => setTab('memo')
    window.addEventListener('wk:memo-open', h)
    return () => window.removeEventListener('wk:memo-open', h)
  }, [])

  const today = todayStr()
  const isToday = selected === today
  const carry = me?.todoCarry !== false
  const todoLeft = db.todos.filter((x) => {
    if (x.ownerId !== me?.id || x.done) return false
    if (x.assignedBy && x.assignedBy !== me?.id) return true
    return x.date === selected || (carry && x.date < selected)
  }).length

  return (
    <aside className="panel panel-tabbed">
      <div className="panel-topbar">
        <div className="datenav panel-date">
          <button className="icon-btn" onClick={() => setSelected(addDays(selected, -1))} aria-label={t('전날')}><Icon name="chevL" size={16} /></button>
          <div className="datebtn-wrap">
            <button className="datebtn" onClick={() => setCal((v) => !v)} aria-haspopup="dialog" aria-expanded={cal}>
              {fmtHead(selected)}
            </button>
            {cal && (
              <MiniCalendar
                selected={selected}
                onPick={(d) => { setSelected(d); setCal(false) }}
                onClose={() => setCal(false)}
              />
            )}
          </div>
          <button className="icon-btn" onClick={() => setSelected(addDays(selected, 1))} aria-label={t('다음날')}><Icon name="chevR" size={16} /></button>
          {isToday ? (
            <span className="today-tag">{t('오늘')}</span>
          ) : (
            <button type="button" className="today-go" onClick={() => setSelected(today)} title={t('오늘로 이동')}>
              {selected < today ? `${t('오늘')} →` : `← ${t('오늘')}`}
            </button>
          )}
        </div>
        <div className="panel-tabs" role="tablist" aria-label={t('개인 패널 메뉴')}>
          <button type="button" role="tab" aria-selected={tab === 'agenda'} className={'panel-tab' + (tab === 'agenda' ? ' on' : '')} onClick={() => setTab('agenda')}>
            {t('일정')}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'todo'} className={'panel-tab' + (tab === 'todo' ? ' on' : '')} onClick={() => setTab('todo')}>
            {t('할 일')}
            {todoLeft > 0 && <span className="panel-tab-badge">{todoLeft}</span>}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'memo'} className={'panel-tab' + (tab === 'memo' ? ' on' : '')} onClick={() => setTab('memo')}>
            {t('메모')}
          </button>
        </div>
      </div>
      {tab === 'agenda' && <DayAgenda embedded />}
      {tab === 'todo' && <Todos />}
      {tab === 'memo' && <MemoPane />}
    </aside>
  )
}

/** 접어 둔 상위 할 일 (나에게만, 이 기기에) */
const FOLD_KEY = 'weekendar-todo-fold'
const readFold = (): string[] => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') } catch { return [] } }

/** 배정받은 업무의 마감 글: "11.28.(금) 18:00 마감 · D-1" */
function dueText(a: Todo, st: ReturnType<typeof dueState>) {
  if (!a.dueDate) return ''
  const when = ` · ${fmtHead(a.dueDate)}${a.dueTime ? ' ' + a.dueTime : ''} ${t('마감')}`
  const tail = st.kind === 'late' ? t('{n}일 지남', { n: st.days }) : st.kind === 'today' ? t('오늘') : st.kind === 'soon' ? `D-${st.days}` : ''
  return when + (tail ? ' · ' + tail : '')
}

export function Todos() {
  const { db, me, addTodo, toggleTodo, setStars, arrangeTodos, moveTodo, userOf, tableMembers, ackAssigned } = useStore()
  const { selected, openModal, isMobile, showToast } = useUI()
  const act = useEventActions()
  const [text, setText] = useState('')
  const carry = me?.todoCarry !== false
  const [fold, setFold] = useState<string[]>(readFold)
  const toggleFold = (id: string) => {
    const next = fold.includes(id) ? fold.filter((x) => x !== id) : [...fold, id]
    setFold(next)
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)) } catch { /* 저장 못 해도 화면에서는 접힘 */ }
  }

  // 순서: 직접 정한 순서(position)가 먼저, 아직 안 정한 것은 예전처럼 중요 → 만든 순
  const idx = new Map(db.todos.map((x, i) => [x.id, i]))
  const key = (x: Todo) => x.position ?? 100000 + (x.priority ? 0 : 50000) + (idx.get(x.id) ?? 0)
  // 별이 많은 할 일이 위 (직접 정한 순서보다 먼저)
  const byOrder = (a: Todo, b: Todo) => Number(a.done) - Number(b.done) || starsOf(b) - starsOf(a) || key(a) - key(b)
  const list = db.todos
    // 넘기기 설정이 켜져 있으면 지난 날의 못 끝낸 할 일도 함께 보여준다
    .filter((t) => t.ownerId === me?.id && (t.date === selected || (carry && t.date < selected && !t.done)))
    // 배정받은 업무는 위의 "배정받은 업무"에 따로 보여 준다
    .filter((t) => !(t.assignedBy && t.assignedBy !== me?.id))
  // 업무 배정: 받은 것 (안 끝난 것 + 오늘 끝낸 것) · 내가 맡긴 것 (안 끝난 것 + 최근 7일 안에 끝난 것)
  const today = todayStr()
  const dueOrder = (a: Todo, b: Todo) => Number(a.done) - Number(b.done) || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || (a.dueTime ?? '').localeCompare(b.dueTime ?? '')
  const received = db.todos
    .filter((t) => t.ownerId === me?.id && t.assignedBy && t.assignedBy !== me?.id && (!t.done || t.date === selected))
    .sort(dueOrder)
  const given = db.todos
    .filter((t) => t.assignedBy === me?.id && t.ownerId !== me?.id && (!t.done || (!t.assignerAck && t.date >= addDays(today, -7))))
    .sort(dueOrder)
  const shown = new Set(list.map((x) => x.id))
  // 지난 날에서 넘어온 (못 끝낸) 할 일은 아래에 따로 묶는다
  const carried = (x: Todo) => !x.done && x.date < selected
  // 상위가 안 보이는 하위 할 일은 맨 위 단계에 보여 준다
  // 순서: 오늘 미완료 → 지난 할 일(미완료) → 완료한 할 일
  const topAll = list.filter((x) => !x.parentId || !shown.has(x.parentId)).sort(byOrder)
  const top = [...topAll.filter((x) => !x.done && !carried(x)), ...topAll.filter(carried), ...topAll.filter((x) => x.done)]
  const firstCarried = top.find(carried)?.id
  const carriedN = top.filter(carried).length
  const firstDone = top.find((x) => x.done)?.id
  const doneN = top.filter((x) => x.done).length
  // 지난 할 일 날짜: 어제 · 그제 · 그 전은 날짜 (아이폰 미리 알림처럼)
  const sinceLabel = (d: string) => { const n = Math.round((parse(selected).getTime() - parse(d).getTime()) / 86400000); return n === 1 ? tr('어제') : n === 2 ? tr('그제') : fmtHead(d) }
  const kidsOf = (id: string) => list.filter((x) => x.parentId === id && shown.has(id)).sort(byOrder)
  const left = list.filter((t) => !t.done).length + received.filter((t) => !t.done).length
  // 지난 날에서 넘어온 할 일을 끝내면 끝낸 날로 옮긴다 (안 그러면 '안 끝난 것만 넘기기' 때문에 화면에서 사라짐)
  const check = (t: Todo) => {
    const old = t.date < selected || list.some((k) => k.parentId === t.id && k.date < selected)
    if (!t.done && old) moveTodo(t.id, selected)
    toggleTodo(t.id)
  }

  // ── 끌어 놓기: 할 일 위에 놓으면 그 하위로, 위·아래 가장자리에 놓으면 순서만 ──
  const [dragId, setDragId] = useState<string | null>(null)
  const dragRef = useRef<string | null>(null)
  const [hint, setHint] = useState<{ id: string; zone: 'before' | 'after' | 'into' } | null>(null)
  const zoneOf = (el: HTMLElement, clientY: number, target: Todo, srcId = dragRef.current ?? dragId): 'before' | 'after' | 'into' => {
    const r = el.getBoundingClientRect()
    const y = clientY - r.top
    // 위·아래 끝 8px 만 '사이에 놓기', 나머지는 '하위로 넣기' (가운데만 되면 너무 좁아 순서만 바뀌기 쉽다)
    const edge = Math.min(8, r.height * 0.25)
    const d = db.todos.find((x) => x.id === srcId)
    // 하위로 넣을 수 있는 경우: 대상이 맨 위 단계, 끄는 것은 하위가 없는 것 (한 단계까지)
    const canInto = !!d && !target.parentId && target.id !== d.id && !db.todos.some((x) => x.parentId === d.id)
    if (canInto && y > edge && y < r.height - edge) return 'into'
    return y < r.height / 2 ? 'before' : 'after'
  }
  /** 손가락 아래의 할 일과 놓을 자리 (휴대폰에서 꾹 눌러 끌 때) */
  const fingerOver = (x: number, y: number) => {
    const srcId = dragRef.current ?? dragId
    const li = document.elementFromPoint(x, y)?.closest('.todos .todo-li') as HTMLElement | null
    const target = li && list.find((v) => v.id === li.dataset.tid)
    if (!li || !target || target.id === srcId) { if (hint) setHint(null); return }
    const zone = zoneOf(li, y, target, srcId)
    if (hint?.id !== target.id || hint.zone !== zone) setHint({ id: target.id, zone })
  }
  function drop(target: Todo, zone: 'before' | 'after' | 'into', srcId = dragRef.current ?? dragId) {
    const d = db.todos.find((x) => x.id === srcId)
    if (!d || d.id === target.id) return
    const hasKids = db.todos.some((x) => x.parentId === d.id)
    let parent: string | null
    let sibs: Todo[]
    let at: number
    const targetKids = kidsOf(target.id).filter((x) => x.id !== d.id)
    if (zone === 'into') {
      parent = target.id
      sibs = targetKids
      at = sibs.length
    } else if (zone === 'after' && !target.parentId && targetKids.length && !fold.includes(target.id)) {
      // 펼친 상위 할 일 바로 아래에 놓으면 첫 번째 하위로
      parent = target.id
      sibs = targetKids
      at = 0
    } else {
      parent = target.parentId && shown.has(target.parentId) ? target.parentId : null
      sibs = (parent ? kidsOf(parent) : top).filter((x) => x.id !== d.id)
      at = sibs.findIndex((x) => x.id === target.id) + (zone === 'after' ? 1 : 0)
    }
    if (parent && hasKids) { showToast(t('하위 할 일이 있는 할 일은 다른 할 일의 하위로 넣을 수 없어요')); return }
    const order = [...sibs.slice(0, at), d, ...sibs.slice(at)]
    arrangeTodos(order.map((x, i) => ({ id: x.id, parentId: x.id === d.id ? parent : x.parentId ?? null, position: i })))
    if (parent && d.parentId !== parent) showToast(t('‘{name}’의 하위 할 일로 넣었어요', { name: target.parentId ? db.todos.find((x) => x.id === parent)?.text ?? '' : target.text }))
  }

  return (
    <section className="panel-half todo">
      {/* 휴대폰: 할 일 탭만 따로 보이므로 날짜 줄 (날짜를 누르면 작은 달력) */}
      {isMobile && <TodoDateBar />}
      <WeekGoalSection />
      <div className="panel-head">
        <h3 className="section-label big">{t('할 일')}</h3>
        <span className="count">{t('{n}개 남음', { n: left })}</span>
      </div>
      <div className="panel-scroll">
        <form
          className="todo-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (!text.trim()) return
            addTodo(text.trim(), selected)
            setText('')
          }}
        >
          <Icon name="plus" size={16} />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('새로운 할 일')} aria-label={t('새로운 할 일')} data-todo-input />
        </form>
        {/* 배정받은 업무: 맨 위, 마감·배정한 사람·메모와 함께 */}
        {received.length > 0 && (
          <div className="asg-sec">
            <div className="asg-h">{t('배정받은 업무')} <span>{received.filter((x) => !x.done).length}</span></div>
            {received.map((a) => {
              const st = dueState(a, today)
              const by = tableMembers.find((m) => m.userId === a.assignedBy)?.role === 'leader' ? t('{name} 팀장 배정', { name: userOf(a.assignedBy!).name }) : t('{name}님 배정', { name: userOf(a.assignedBy!).name })
              return (
                <div key={a.id} className={'asg-card ' + st.kind}>
                  <button className="check" role="checkbox" aria-checked={a.done} onClick={() => check(a)} aria-label={a.text}>
                    {a.done && <Icon name="check" size={13} />}
                  </button>
                  <div className="asg-body">
                    <b>{a.text}</b>
                    <small><em>{by}</em>{dueText(a, st)}</small>
                    {a.note && <p>{a.note}</p>}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {/* 내가 배정한 업무: 진행 상황 (누르면 고치거나 취소) */}
        {given.length > 0 && (
          <div className="asg-mine">
            <div className="asg-h"><span className="t">{t('내가 배정한 업무')}</span><span className="c">{t('완료 {a} / {b}', { a: given.filter((x) => x.done).length, b: given.length })}</span></div>
            {given.map((g) => {
              const st = dueState(g, today)
              return (
                <div key={g.id} className={'asg-row-wrap' + (st.kind === 'done' ? ' done' : '')}>
                  <button className={'asg-row ' + st.kind} onClick={() => openModal({ type: 'assign', todoId: g.id })}>
                    <Avatar uid={g.ownerId} name={userOf(g.ownerId).name} size={26} />
                    <span className="asg-body"><b>{g.text}</b><small>{userOf(g.ownerId).name}{g.dueDate ? ' · ' + fmtHead(g.dueDate) + (g.dueTime ? ' ' + g.dueTime : '') : ''}</small></span>
                    <span className="asg-st">{st.kind === 'done' ? t('완료') : st.kind === 'late' ? t('{n}일 지남', { n: st.days }) : st.kind === 'today' ? t('오늘 마감') : t('진행 중')}</span>
                  </button>
                  {/* 완료된 업무: 팀장이 확인하면 내 목록에서 사라진다 (팀원 할 일은 그대로) */}
                  {st.kind === 'done' && (
                    <button className="asg-ack" onClick={() => { ackAssigned(g.id); showToast(t('확인했어요. 목록에서 치웠어요')) }} aria-label={t('완료 확인하고 치우기')} title={t('완료 확인하고 치우기')}>
                      <Icon name="check" size={14} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {list.length === 0 && received.length === 0 && (
          <div className="empty-guide">
            <span className="eg-icon"><Icon name="check" size={18} /></span>
            <strong>{t('오늘 할 일이 없어요')}</strong>
            <small><Rich text={t('위 칸에 할 일을 적어 보세요. <mbr>적은 할 일을 타임라인으로 끌어다 놓으면 일정이 돼요.')} /></small>
          </div>
        )}
        <ul className={'todos' + (dragId ? ' sorting' : '')}>
          {top.map((p) => [p, ...(fold.includes(p.id) ? [] : kidsOf(p.id))]).flat().map((t, i, rows) => {
            const kids = kidsOf(t.id)
            const isChild = !!t.parentId && shown.has(t.parentId)
            // 마지막 하위 할 일이면 연결선을 아래로 잇지 않는다
            const isLast = isChild && rows[i + 1]?.parentId !== t.parentId
            const h = hint?.id === t.id ? hint.zone : null
            return (
            <React.Fragment key={t.id}>
            {t.id === firstCarried && <li className="todo-carried-h" aria-hidden>{tr('지난 할 일 · {n}', { n: carriedN })}</li>}
            {t.id === firstDone && <li className="todo-carried-h" aria-hidden>{tr('완료 · {n}', { n: doneN })}</li>}
            <li
              className={'todo-li' + (isChild ? ' child' + (isLast ? ' last' : '') : '') + (h ? ' drop-' + h : '') + (dragId === t.id ? ' drag-src' : '')}
              data-tid={t.id}
              onDragOver={(e) => {
                const srcId = dragRef.current
                if (!srcId || srcId === t.id) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                const z = zoneOf(e.currentTarget, e.clientY, t, srcId)
                if (hint?.id !== t.id || hint.zone !== z) setHint({ id: t.id, zone: z })
              }}
              onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setHint((x) => (x?.id === t.id ? null : x)) }}
              onDrop={(e) => {
                const srcId = dragRef.current || e.dataTransfer.getData('text/weekendar-todo')
                if (!srcId) return
                e.preventDefault()
                drop(t, zoneOf(e.currentTarget, e.clientY, t, srcId), srcId)
                dragRef.current = null
                setHint(null)
                setDragId(null)
                endDayDrag(false)
              }}
            >
            {isChild && <span className="todo-tree" aria-hidden />}
            <GestureRow
              className={'todo-item' + (t.done ? ' done' : '')}
              onDelete={() => act.removeTodo(t)}
              // 휴대폰: 왼쪽으로 밀면 수정·삭제, 오른쪽으로 밀면 고정
              onEdit={isMobile ? () => openModal({ type: 'todoEdit', id: t.id }) : undefined}
              // 오른쪽으로 밀면: 작은 빈 별 3칸 (누른 칸까지 채움, 같은 칸을 다시 누르면 지움)
              lead={isMobile ? { width: 118, render: (close) => <StarPick value={starsOf(t)} onPick={(n) => { setStars(t.id, n); close() }} /> } : undefined}
              drag={!t.done ? {
                label: t.text,
                onDrop: (d) => act.moveTodo(t.id, d),
                // 휴대폰: 꾹 눌러 끌다가 다른 할 일 위에 놓으면 하위로, 사이에 놓으면 순서 바꾸기
                onStart: () => { dragRef.current = t.id; setDragId(t.id) },
                onMove: fingerOver,
                onEnd: (dropped) => {
                  const target = hint && list.find((x) => x.id === hint.id)
                  if (dropped && target) drop(target, hint.zone, dragRef.current)
                  dragRef.current = null
                  setHint(null)
                  setDragId(null)
                },
              } : undefined}
              bodyProps={{
                draggable: !t.done && !isMobile,
                onDragStart: (e) => {
                  dragRef.current = t.id
                  e.dataTransfer.setData('text/weekendar-todo', t.id)
                  e.dataTransfer.setData('text/plain', t.id)
                  e.dataTransfer.effectAllowed = 'copyMove'
                  // dragstart 도중 DOM 스타일이 즉시 바뀌면 일부 브라우저에서 드래그가 취소되므로 다음 프레임에 반영
                  requestAnimationFrame(() => { if (dragRef.current === t.id) setDragId(t.id) })
                  // 위쪽에 날짜 띠: 날짜에 놓으면 그날로 옮기기, 타임라인에 놓으면 일정으로
                  startDayDrag({ label: t.text, native: true, anchor: document.querySelector('.timeline-scroll'), onDrop: (d) => act.moveTodo(t.id, d) })
                },
                onDragEnd: () => { dragRef.current = null; setDragId(null); setHint(null); endDayDrag(false) },
                title: !t.done && !isMobile ? tr('다른 할 일 위에 놓으면 하위 할 일, 사이에 놓으면 순서 바꾸기 · 타임라인에 놓으면 일정, 위 날짜에 놓으면 그날로 옮겨져요') : undefined,
              }}
            >
              <button className="check" role="checkbox" aria-checked={t.done} onClick={() => check(t)} aria-label={t.text}>
                {t.done && <Icon name="check" size={13} />}
              </button>
              <span className="todo-text">
                {/* 별점: 한 글자 칸 안에 아래에서 위로 쌓기 */}
                {starsOf(t) > 0 && <StarStack n={starsOf(t)} />}
                {t.text}
                {carried(t) && (
                  <small className="todo-since">{sinceLabel(t.date)}</small>
                )}
                {kids.length > 0 && (
                  <button
                    className={'todo-fold' + (fold.includes(t.id) ? ' folded' : '')}
                    onClick={() => toggleFold(t.id)}
                    aria-expanded={!fold.includes(t.id)}
                    aria-label={fold.includes(t.id) ? tr('하위 할 일 펼치기') : tr('하위 할 일 접기')}
                  >
                    <span>{kids.filter((k) => k.done).length}/{kids.length}</span>
                    <Icon name="chevD" size={11} />
                  </button>
                )}
                {h === 'into' && <span className="todo-into">{tr('하위 할 일로')}</span>}
              </span>
              {!t.done && !isMobile && (
                <button
                  className="icon-btn tiny to-event"
                  onClick={() => openModal({ type: 'event', date: selected, title: t.text, shared: false })}
                  aria-label={tr('일정으로 잡기')}
                  title={tr('일정으로 잡기')}
                >
                  <Icon name="cal" size={14} />
                </button>
              )}
              {/* 데스크톱: 누를 때마다 별 0 → 1 → 2 → 3 → 0 */}
              {!isMobile && (
                <button className={'icon-btn tiny flag star-btn' + (starsOf(t) ? ' on' : '')} onClick={() => setStars(t.id, (starsOf(t) + 1) % 4)} aria-label={tr('별 {n}개', { n: starsOf(t) })} title={tr('별 {n}개 · 누르면 바뀌어요', { n: starsOf(t) })}>
                  <Icon name="star" size={14} />
                </button>
              )}
              <button className="icon-btn tiny del" onClick={() => act.removeTodo(t)} aria-label={tr('삭제')}>
                <Icon name="x" size={14} />
              </button>
            </GestureRow>
            </li>
            </React.Fragment>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

/** 휴대폰 할 일 탭 위: ‹ 날짜 › (날짜를 누르면 작은 달력) */
function TodoDateBar() {
  const { selected, setSelected } = useUI()
  const [cal, setCal] = useState(false)
  const today = todayStr()
  return (
    <div className="todo-datebar">
      <div className="datenav">
        <button className="icon-btn" onClick={() => setSelected(addDays(selected, -1))} aria-label={t('전날')}><Icon name="chevL" /></button>
        <div className="datebtn-wrap">
          <button className="datebtn" onClick={() => setCal((v) => !v)} aria-haspopup="dialog" aria-expanded={cal}>{fmtHead(selected)}</button>
          {cal && <MiniCalendar selected={selected} onPick={(d) => { setSelected(d); setCal(false) }} onClose={() => setCal(false)} />}
        </div>
        <button className="icon-btn" onClick={() => setSelected(addDays(selected, 1))} aria-label={t('다음날')}><Icon name="chevR" /></button>
        {selected === today ? (
          <span className="today-tag">{t('오늘')}</span>
        ) : (
          <button type="button" className="today-go" onClick={() => setSelected(today)} title={t('오늘로 이동')}>
            {selected < today ? `${t('오늘')} →` : `← ${t('오늘')}`}
          </button>
        )}
      </div>
    </div>
  )
}

/* ───────── 애플 캘린더식 하루 타임라인 ───────── */
const HOUR_H = 3.6 // rem
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** 겹치는 일정을 나란히 배치하기 위한 열 계산 */
function layout(occs: Occurrence[]) {
  const items = occs.map((o) => ({ o, s: mins(o.start), e: Math.max(mins(o.end), mins(o.start) + 20), col: 0, cols: 1 }))
  let group: typeof items = []
  let groupEnd = -1
  const flush = () => {
    const n = Math.max(1, ...group.map((g) => g.col + 1))
    group.forEach((g) => (g.cols = n))
    group = []
  }
  for (const it of items) {
    if (group.length && it.s >= groupEnd) { flush(); groupEnd = -1 }
    const used = new Set(group.filter((g) => g.e > it.s).map((g) => g.col))
    let c = 0
    while (used.has(c)) c++
    it.col = c
    group.push(it)
    groupEnd = Math.max(groupEnd, it.e)
  }
  flush()
  return items
}

type Drag = { id: string; mode: 'move' | 'resize'; y0: number; s0: number; e0: number; s: number; e: number; active: boolean }
const SNAP = 15

function Timeline({ occs, date, onAdd, onAddRange, onOpen, onChange, onDropTodo, onMoveDay, fixed }: {
  occs: Occurrence[]; date: string
  /** 빈 곳을 끌어서 고른 시간으로 일정 추가 (PC: 누른 채 끌기, 휴대폰: 길게 눌러 끌기) */
  onAddRange?: (start: string, end: string) => void
  /** 끌어서 옮길 수 없는 일정 (초대받은 회의: 만든 사람만 옮긴다) */
  fixed?: (o: Occurrence) => boolean
  /** 끌어서 위 날짜 띠에 놓으면 그날로 옮기기 */
  onMoveDay: (o: Occurrence, day: string) => void
  onAdd: (t: string) => void
  onOpen: (o: Occurrence) => void
  onChange: (o: Occurrence, start: string, end: string) => void
  onDropTodo: (todoId: string, start: string, end: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const tlRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  dragRef.current = drag
  const suppressClick = useRef(false)
  const holdTimer = useRef<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  // 빈 곳 끌어서 새 일정: a = 처음 누른 시각, b = 지금 시각 (분)
  const [mk, setMk] = useState<{ a: number; b: number; y0: number; x0?: number; active: boolean } | null>(null)
  const mkRef = useRef(mk)
  mkRef.current = mk
  const mkTimer = useRef<number | null>(null)

  const items = layout(occs)
  const first = Math.min(8, ...items.map((i) => Math.floor(i.s / 60)))
  const last = Math.max(19, ...items.map((i) => Math.ceil(i.e / 60)))
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  const now = new Date()
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const showNow = date === todayStr() && nowMin >= first * 60 && nowMin <= last * 60
  const topOf = (m: number) => ((m - first * 60) / 60) * HOUR_H
  const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize)
  const pxToMin = (px: number) => (px / remPx() / HOUR_H) * 60
  const minAt = (clientY: number) => {
    const r = tlRef.current!.getBoundingClientRect()
    return pxToMin(clientY - r.top) + first * 60
  }
  const snap = (m: number) => Math.round(m / SNAP) * SNAP

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const target = items.length ? Math.min(...items.map((i) => i.s)) - 40 : 8 * 60
    el.scrollTop = Math.max(0, (topOf(target) - 0.9) * remPx()) // 0.9rem: 맨 위 시각 글자가 잘리지 않도록
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, occs.length])

  // 터치로 끄는 중에는 화면 스크롤을 막는다
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const h = (e: TouchEvent) => { if (dragRef.current?.active || mkRef.current?.active) e.preventDefault() }
    el.addEventListener('touchmove', h, { passive: false })
    return () => el.removeEventListener('touchmove', h)
  }, [])

  function begin(e: React.PointerEvent, o: Occurrence, s: number, eMin: number, mode: Drag['mode']) {
    if (e.button !== 0) return
    e.stopPropagation()
    const d: Drag = { id: o.id, mode, y0: e.clientY, s0: s, e0: eMin, s, e: eMin, active: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    if (e.pointerType === 'touch') {
      // 터치는 길게 눌러야 끌기 시작 (그냥 쓸면 스크롤)
      holdTimer.current = window.setTimeout(() => {
        setDrag({ ...d, active: true })
        navigator.vibrate?.(10)
        if (mode === 'move') startDayDrag({ label: o.title, x: e.clientX, y: e.clientY, anchor: ref.current, onDrop: (day) => onMoveDay(o, day) })
      }, 350)
      setDrag(d)
    } else {
      setDrag(d)
    }
  }
  function move(e: React.PointerEvent) {
    const d = dragRef.current
    if (!d) return
    const dy = e.clientY - d.y0
    if (!d.active) {
      if (e.pointerType === 'touch') {
        if (Math.abs(dy) > 8) { cancelHold(); setDrag(null) } // 스크롤하려는 것
        return
      }
      if (Math.abs(dy) < 4) return
    }
    const dm = snap(pxToMin(dy))
    if (d.mode === 'move') {
      // 처음 움직일 때 위쪽에 날짜 띠를 띄우고, 이후 손가락/마우스 위치를 알려 준다
      if (!d.active && e.pointerType !== 'touch') {
        const o = occs.find((x) => x.id === d.id)
        if (o) startDayDrag({ label: o.title, x: e.clientX, y: e.clientY, anchor: ref.current, onDrop: (day) => onMoveDay(o, day) })
      }
      moveDayDrag(e.clientX, e.clientY)
      const len = d.e0 - d.s0
      const s = Math.min(Math.max(0, d.s0 + dm), 24 * 60 - len)
      setDrag({ ...d, active: true, s, e: s + len })
    } else {
      const e2 = Math.min(Math.max(d.s0 + SNAP, d.e0 + dm), 24 * 60)
      setDrag({ ...d, active: true, e: e2 })
    }
  }
  function cancelHold() {
    if (holdTimer.current) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
  }
  function end(o: Occurrence) {
    cancelHold()
    const d = dragRef.current
    setDrag(null)
    if (!d) return
    if (d.active) {
      suppressClick.current = true
      setTimeout(() => (suppressClick.current = false), 0)
      // 날짜 띠 위에서 놓았으면 그날로 옮기고, 아니면 시간만 바꾼다
      if (endDayDrag()) return
      if (d.s !== d.s0 || d.e !== d.e0) onChange(o, hhmm(d.s), hhmm(Math.min(d.e, 23 * 60 + 59)))
    }
  }

  // ── 빈 곳 끌어서 새 일정 ──
  const mkRange = (m: { a: number; b: number }) => {
    let st = Math.min(m.a, m.b), en = Math.max(m.a, m.b)
    if (en - st < SNAP) en = st + SNAP
    return { st: Math.max(0, st), en: Math.min(en, 23 * 60 + 59) }
  }
  function mkDown(e: React.PointerEvent) {
    if (!onAddRange || e.button !== 0 || (e.target as HTMLElement).closest('.tl-event')) return
    const a = Math.min(23 * 60 + 30, Math.max(0, Math.floor(minAt(e.clientY) / SNAP) * SNAP))
    const m = { a, b: a + SNAP, y0: e.clientY, x0: e.clientX, active: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    if (e.pointerType === 'touch') {
      // 터치: 길게 누르면 30분 상자가 생기고, 그대로 끌어 길이를 정한다
      mkTimer.current = window.setTimeout(() => {
        setMk({ ...m, b: a + 30, active: true })
        navigator.vibrate?.(10)
      }, 350)
    }
    setMk(m)
  }
  function mkMove(e: React.PointerEvent) {
    const m = mkRef.current
    if (!m) return
    const dy = e.clientY - m.y0
    if (!m.active) {
      if (e.pointerType === 'touch') {
        // 스크롤하거나 옆으로 밀어 날짜를 넘기려는 것 (꾹 누르기 전에 움직이면 취소)
        if (Math.abs(dy) > 8 || Math.abs(e.clientX - (m.x0 ?? e.clientX)) > 8) { if (mkTimer.current) window.clearTimeout(mkTimer.current); setMk(null) }
        return
      }
      if (Math.abs(dy) < 6) return
    }
    // 아래로 끌면 끝이, 위로 끌면 시작이 따라온다 (15분 단위)
    const cur = minAt(e.clientY)
    const b = Math.round(cur / SNAP) * SNAP
    setMk({ ...m, active: true, b: Math.max(0, Math.min(24 * 60, b)) })
  }
  function mkUp() {
    if (mkTimer.current) window.clearTimeout(mkTimer.current)
    mkTimer.current = null
    const m = mkRef.current
    setMk(null)
    if (!m?.active || !onAddRange) return
    suppressClick.current = true
    setTimeout(() => (suppressClick.current = false), 0)
    const { st, en } = mkRange(m)
    onAddRange(hhmm(st), hhmm(en))
  }
  const mkShow = mk?.active ? mkRange(mk) : null

  return (
    <div className="panel-scroll timeline-scroll" ref={ref}>
      <div
        ref={tlRef}
        className={'timeline' + (drag?.active ? ' dragging' : '') + (dropAt !== null ? ' dropping' : '') + (mk?.active ? ' making' : '')}
        style={{ height: `${(last - first + 1) * HOUR_H}rem` }}
        onPointerDown={mkDown}
        onPointerMove={mkMove}
        onPointerUp={mkUp}
        onPointerCancel={() => { if (mkTimer.current) window.clearTimeout(mkTimer.current); setMk(null) }}
        onClick={(e) => {
          if (suppressClick.current) return
          const m = minAt(e.clientY)
          onAdd(hhmm(Math.min(23 * 60, Math.max(0, Math.floor(m / 30) * 30))))
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('text/weekendar-todo')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDropAt(Math.min(23 * 60, Math.max(0, snap(minAt(e.clientY) - 15))))
        }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDropAt(null) }}
        onDrop={(e) => {
          const id = e.dataTransfer.getData('text/weekendar-todo')
          if (!id) return
          e.preventDefault()
          const s = dropAt ?? snap(minAt(e.clientY))
          setDropAt(null)
          onDropTodo(id, hhmm(s), hhmm(Math.min(s + 60, 23 * 60 + 59)))
        }}
      >
        {hours.map((h) => (
          <div key={h} className="hour" style={{ top: `${(h - first) * HOUR_H}rem`, height: `${HOUR_H}rem` }}>
            <span className="hour-label">{String(h).padStart(2, '0')}:00</span>
          </div>
        ))}
        {showNow && (
          <div className="now-line" style={{ top: `${topOf(nowMin)}rem` }}>
            <span>{hhmm(nowMin)}</span>
          </div>
        )}
        {/* 끌어서 만드는 새 일정 상자 */}
        {mkShow && (
          <div className="tl-new" style={{ top: `${topOf(mkShow.st)}rem`, height: `${Math.max(((mkShow.en - mkShow.st) / 60) * HOUR_H, 0.9)}rem` }}>
            <span>{hhmm(mkShow.st)}–{hhmm(mkShow.en)} {t('새 일정')}</span>
          </div>
        )}
        {dropAt !== null && (
          <div className="drop-ghost" style={{ top: `${topOf(dropAt)}rem`, height: `${HOUR_H}rem` }}>
            <span>{hhmm(dropAt)}–{hhmm(Math.min(dropAt + 60, 23 * 60 + 59))} {t('여기에 일정으로')}</span>
          </div>
        )}
        {items.map(({ o, s, e, col, cols }) => {
          const live = drag?.id === o.id && drag.active ? drag : null
          const ss = live ? live.s : s
          const ee = live ? live.e : e
          const h = Math.max(((ee - ss) / 60) * HOUR_H, 1.5)
          const compact = h < 2.6
          return (
            <button
              key={o.id}
              className={'tl-event' + (o.shared ? ' shared' : '') + (compact ? ' compact' : '') + (live ? ' lifted' : '') + (drag?.id === o.id && !drag.active ? ' holding' : '')}
              data-cat={o.category}
              data-base={o.baseId}
              style={{
                top: `${topOf(ss)}rem`,
                height: `${h}rem`,
                left: live ? '3.6rem' : `calc(3.6rem + (100% - 3.8rem) * ${col / cols})`,
                width: live ? 'calc(100% - 3.8rem)' : `calc((100% - 3.8rem) / ${cols} - 0.2rem)`,
                ...(o.extColor ? ({ ['--cc' as string]: o.extColor } as React.CSSProperties) : {}),
              }}
              onPointerDown={(ev) => { if (!fixed?.(o)) begin(ev, o, s, e, 'move') }}
              onPointerMove={move}
              onPointerUp={() => end(o)}
              onPointerCancel={() => { cancelHold(); setDrag(null); endDayDrag(false) }}
              onClick={(ev) => { ev.stopPropagation(); if (!suppressClick.current) onOpen(o) }}
              title={`${o.start}–${o.end} ${o.title} · ${t('끌어서 시간 이동, 아래 끝을 끌어서 길이 조절')}`}
            >
              <span className="tl-title">
                {o.title}
                {o.shared && <Icon name="users" size={13} />}
                {o.remind !== undefined && o.remind !== null && <Icon name="bell" size={12} />}
              </span>
              <span className="tl-sub">
                {live ? `${hhmm(ss)}–${hhmm(Math.min(ee, 23 * 60 + 59))}` : `${o.start}–${o.end}`}{o.place ? ` · ${o.place}` : ''}{o.repeat !== 'none' ? ' · ' + t('반복') : ''}
              </span>
              <span
                className="tl-resize"
                aria-hidden="true"
                onPointerDown={(ev) => { if (!fixed?.(o)) begin(ev, o, s, e, 'resize') }}
              />
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 할 일 별점 (예전 중요 표시는 별 1개) */
export const starsOf = (t: Todo) => t.stars ?? (t.priority ? 1 : 0)

/** 할 일 줄: 한 글자 칸 안에 작은 별을 아래에서 위로 n개 */
export function StarStack({ n }: { n: number }) {
  return (
    <span className="todo-stars" aria-label={t('별 {n}개', { n })}>
      {[3, 2, 1].map((i) => <i key={i} className={i <= n ? 'on' : ''}>★</i>)}
    </span>
  )
}

/** 별 3칸 고르기 (밀었을 때 · 수정 창). 같은 칸을 다시 누르면 0 */
export function StarPick({ value, onPick }: { value: number; onPick: (n: number) => void }) {
  return (
    <span className="star-pick" role="radiogroup" aria-label={t('별점')}>
      {[1, 2, 3].map((i) => (
        <button key={i} type="button" role="radio" aria-checked={value === i} className={i <= value ? 'on' : ''} onClick={() => onPick(value === i ? 0 : i)} aria-label={t('별 {n}개', { n: i })}>
          <Icon name="star" size={17} />
        </button>
      ))}
    </span>
  )
}
