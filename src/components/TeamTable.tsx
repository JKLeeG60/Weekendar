import React, { useEffect, useRef, useState } from 'react'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { isMultiDay, occurrencesOn, spanLabel } from '../lib/events'
import { addDays, fmtHead, holidayLabel, holidayName, isWeekend, mondayOf, parse, setWeekendFolded, todayStr, weekDays, weekendShown } from '../lib/date'
import { useWeekendFold } from '../lib/weekendFold'
import { t } from '../lib/i18n'
import { useEventActions } from './DayDrop'
import { CATEGORY_LABEL, isAbsence, type ChangeRequest, type EventItem, type Member, type Occurrence } from '../lib/types'
import { Avatar, Icon } from './ui'
import { inRowOf, inviteOf } from '../lib/attend'
import { AbsenceGroupPill, groupAbsences } from './AbsencePill'
import { changedActive, confirmStatus, needsMyConfirm } from '../lib/confirm'
import { dayOff, KIND_LABEL, leaveName, offHides, waitingOn } from '../lib/absence'

const MAX_CHIPS = 5

/** 여러 날 일정 막대: 이번 주 표에서 어느 칸부터 몇 칸을 차지하는지, 몇 번째 줄(lane)인지 */
type Span = { e: EventItem; from: number; to: number; lane: number; cutL: boolean; cutR: boolean }
function spansOf(events: EventItem[], days: string[]): { spans: Span[]; lanes: number } {
  const first = days[0], last = days[days.length - 1]
  const raw = events
    .filter((e) => isMultiDay(e) && e.date <= last && e.endDate! >= first)
    .map((e) => {
      const from = days.findIndex((d) => d >= e.date)
      let to = -1
      days.forEach((d, i) => { if (d <= e.endDate!) to = i })
      return { e, from, to, cutL: e.date < days[from], cutR: e.endDate! > days[to] }
    })
    .filter((s) => s.from >= 0 && s.to >= s.from)
    .sort((a, b) => a.from - b.from || b.to - a.to)
  const laneEnd: number[] = [] // 줄마다 마지막으로 차지한 칸
  const spans = raw.map((s) => {
    let lane = laneEnd.findIndex((end) => end < s.from)
    if (lane < 0) { lane = laneEnd.length; laneEnd.push(s.to) } else laneEnd[lane] = s.to
    return { ...s, lane }
  })
  return { spans, lanes: laneEnd.length }
}

export function TeamTable() {
  const { db, me, myMember, tableMembers, userOf, solo, online, absences, canManage } = useStore()
  const { selected, setSelected, openModal, dayFocus, setDayFocus } = useUI()
  const wrapRef = useRef<HTMLDivElement>(null)
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const dayFocusRef = useRef(dayFocus)
  dayFocusRef.current = dayFocus
  const [slide, setSlide] = useState<'prev' | 'next' | null>(null)
  const slideTimer = useRef<number | undefined>(undefined)

  // 데스크톱 트랙패드·매직마우스 좌우 스와이프(wheel deltaX) 및 터치 스와이프로 지난주/다음 주(일일 보기에서는 전날/다음날) 이동
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    let accX = 0
    let lockUntil = 0
    let resetH: number | undefined
    const goWeek = (dir: 1 | -1) => {
      if (dayFocusRef.current) {
        const next = addDays(dayFocusRef.current, dir)
        setDayFocus(next)
        setSelected(next)
      } else {
        setSelected(addDays(selectedRef.current, dir * 7))
      }
      setSlide(dir > 0 ? 'next' : 'prev')
      window.clearTimeout(slideTimer.current)
      slideTimer.current = window.setTimeout(() => setSlide(null), 220)
    }
    const onWheel = (e: WheelEvent) => {
      // 세로 스크롤이나 미세한 흔들림은 그대로 둔다
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.4 || Math.abs(e.deltaX) < 2) return
      // 표가 가로로 넘쳐 스크롤 중이면 양 끝에 닿았을 때만 주 이동
      const scrollable = el.scrollWidth > el.clientWidth + 4
      if (scrollable) {
        const atLeft = el.scrollLeft <= 1
        const atRight = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
        if ((e.deltaX < 0 && !atLeft) || (e.deltaX > 0 && !atRight)) return
      }
      // 맥 브라우저 뒤로/앞으로 가기 제스처 차단
      e.preventDefault()
      const now = Date.now()
      if (now < lockUntil) return
      accX += e.deltaX
      window.clearTimeout(resetH)
      resetH = window.setTimeout(() => { accX = 0 }, 180)
      if (Math.abs(accX) >= 70) {
        const dir: 1 | -1 = accX > 0 ? 1 : -1
        accX = 0
        lockUntil = now + 520
        goWeek(dir)
      }
    }
    let touchX = 0, touchY = 0
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      touchX = e.touches[0].clientX
      touchY = e.touches[0].clientY
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (!touchX || e.changedTouches.length !== 1) return
      const dx = e.changedTouches[0].clientX - touchX
      const dy = e.changedTouches[0].clientY - touchY
      touchX = 0
      if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) goWeek(dx < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    return () => {
      window.clearTimeout(resetH)
      window.clearTimeout(slideTimer.current)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchend', onTouchEnd)
    }
  }, [setSelected, setDayFocus])
  // 토·일 접기 (나만): 팀이 토·일을 표시할 때만 쓸 수 있다 (일일 보기에서는 숨김)
  const fold = useWeekendFold()
  const canFold = !dayFocus && weekendShown() && !solo
  const folded = canFold && fold
  const days = dayFocus ? [dayFocus] : weekDays(selected)
  const weekend = [5, 6].map((i) => addDays(mondayOf(selected), i))
  const act = useEventActions()
  // 내 일정 끌어서 다른 요일로: 끌고 있는 일정과 놓을 칸
  const dragging = useRef<{ baseId: string; from: string } | null>(null)
  const [overDay, setOverDay] = useState<string | null>(null)
  const dragProps = (o: Occurrence, from: string | ((e: React.DragEvent) => string)) =>
    o.ownerId === me?.id
      ? {
          draggable: true,
          onDragStart: (e: React.DragEvent) => {
            dragging.current = { baseId: o.baseId, from: typeof from === 'function' ? from(e) : from }
            e.dataTransfer.setData('text/weekendar-event', o.baseId)
            e.dataTransfer.effectAllowed = 'move'
          },
          onDragEnd: () => { dragging.current = null; setOverDay(null) },
        }
      : {}
  const dropProps = (m: Member, d: string) =>
    m.userId === me?.id
      ? {
          onDragOver: (e: React.DragEvent) => {
            if (!dragging.current) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            if (overDay !== d) setOverDay(d)
          },
          onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOverDay(null) },
          onDrop: (e: React.DragEvent) => {
            const g = dragging.current
            if (!g) return
            e.preventDefault()
            dragging.current = null
            setOverDay(null)
            act.moveEvent(g.baseId, g.from, d)
          },
        }
      : {}
  const today = todayStr()
  // 혼자 쓸 때는 내 일정을 모두 보여 준다 (팀에 공유할 사람이 없음)
  // 회의에 초대됐거나 내가 만든 회의, 그리고 내가 연결한 외부 캘린더 일정은 내 줄에 함께 보인다 (팀원에게는 비공개 유지)
  const shared = solo ? db.events : db.events.filter((e) => e.shared || (e.ownerId === me?.id && !!e.extColor) || (!!e.attendees?.length && inRowOf(e, me?.id)))
  // 참석자 명단 (마우스를 올리면 보이는 설명)
  const attTip = (o: Occurrence) => [
    `${userOf(o.ownerId).name} · ${t('주최')}`,
    ...(o.attendees ?? []).map((a) => `${userOf(a.userId).name} · ${a.status === 'accepted' ? t('참석') : a.status === 'declined' ? t('불참') : t('응답 대기')}`),
  ].join('\n')
  // 참석자 줄에서의 응답 표시
  const invClass = (o: Occurrence, rowUser: string) => {
    if (o.ownerId === rowUser) return ''
    const a = inviteOf(o, rowUser)
    return a?.status === 'pending' ? ' inv-wait' : a?.status === 'declined' ? ' inv-no' : ''
  }

  // 요청 대기 표시: 요청자 본인과 팀장에게만 보인다
  const myPending: ChangeRequest[] = db.requests.filter(
    (r) => r.status === 'pending' && (r.requesterId === me?.id || r.leaderId === me?.id),
  )
  const markOf = (o: Occurrence): ChangeRequest | undefined =>
    myPending.find((r) => r.type !== 'add' && r.eventId === o.baseId)

  // 팀장이 바꾼 일정 표시: 팀원에게는 "확인 필요/변경", 팀장 본인에게는 "✅ 확인한 수/전체"
  const changeInfo = (baseId: string, day: string) => {
    const e = db.events.find((x) => x.id === baseId)
    if (!e || !changedActive(e, day, today)) return null
    const need = needsMyConfirm(db, e, me?.id, day, today)
    const st = e.ownerId === me?.id ? confirmStatus(db, e) : null
    return { need, st }
  }
  const changeTag = (ci: ReturnType<typeof changeInfo>) =>
    !ci ? null : ci.need ? <span className="wait-tag">{t('확인 필요')}</span>
      : ci.st && ci.st.all.length > 0 ? <span className={'chg-tag' + (ci.st.waiting.length === 0 ? ' all' : '')} title={t('확인 {a} / {b}명', { a: ci.st.done.length, b: ci.st.all.length })}>✅ {ci.st.done.length}/{ci.st.all.length}</span>
      : <span className="chg-tag">{t('변경')}</span>

  const eventsOf = (userId: string, day: string): Occurrence[] =>
    occurrencesOn(shared.filter((e) => inRowOf(e, userId)), day)
  // 칸 안에 넣을 일정 (여러 날 일정은 막대로 따로 그림)
  const dayEventsOf = (userId: string, day: string): Occurrence[] => eventsOf(userId, day).filter((o) => !isMultiDay(o))
  // 휴가·반차는 칸 맨 위 표시로 보여 주고, 출장은 일정 내용을 그대로 막대·칩으로 보여 준다 (혼자 쓸 때는 모두 그대로)
  const isOff = (o: EventItem, rowUser: string) => !solo && o.ownerId === rowUser && (o.category === 'leave' || o.category === 'halfday')

  function onCell(m: Member, day: string) {
    if (m.userId === me?.id) openModal({ type: 'event', date: day })
    else if (canManage(m.userId)) openModal({ type: 'event', date: day, ownerId: m.userId })
    else if (m.role === 'leader' && myMember?.role === 'member' && !userOf(m.userId).virtual) openModal({ type: 'request', mode: 'add', date: day })
  }
  const clickable = (m: Member) =>
    m.userId === me?.id || canManage(m.userId) || (m.role === 'leader' && myMember?.role === 'member' && !userOf(m.userId).virtual)

  if (days.length === 0) {
    return <div className="empty-week">{t('이번 주는 표시할 평일이 없어요. (공휴일 제외)')}</div>
  }

  return (
    <div className="table-wrap" ref={wrapRef}>
      <table className={'team-table' + (dayFocus ? ' day-focus' : '') + (slide ? ' wk-slide-' + slide : '')}>
        <colgroup>
          <col style={{ width: '11rem' }} />
          {days.map((d) => <col key={d} />)}
          {folded && <col className='fold-col' />}
        </colgroup>
        <thead>
          <tr>
            <th className="corner">{solo ? '' : t('구성원')}</th>
            {days.map((d) => (
              <th
                key={d}
                className={'day day-btn' + (d === today ? ' today' : '') + (holidayName(d) ? ' holiday' : '') + (parse(d).getDay() === 6 ? ' sat' : parse(d).getDay() === 0 ? ' sun' : '')}
                onClick={() => {
                  if (dayFocus === d) setDayFocus(null)
                  else { setDayFocus(d); setSelected(d) }
                }}
                title={dayFocus === d ? t('다시 누르면 주간 일정으로 돌아가요') : t('누르면 이 날 일정만 크게 봐요')}
              >
                <span>{fmtHead(d)}</span>
                {holidayName(d) && <small className="hol-name">{holidayLabel(d)}</small>}
                {dayFocus === d && <small className="day-focus-hint">{t('다시 누르면 주간 일정으로')}</small>}
                {/* 금·토 사이: 토·일 접기 (나만) */}
                {canFold && parse(d).getDay() === 6 && (
                  <button className="wk-handle" onClick={(e) => { e.stopPropagation(); setWeekendFolded(true) }} aria-label={t('토·일 접기')} title={t('토·일 접기 (내 화면만)')}><Icon name="chevL" size={14} /></button>
                )}
              </th>
            ))}
            {folded && (
              <th className="day fold-head">
                <button className="wk-fold-btn" onClick={() => setWeekendFolded(false)} aria-label={t('토·일 펼치기')} title={t('토·일 펼치기')}>
                  <span>{t('토·일')}</span>
                  <span className="wk-handle in"><Icon name="chevR" size={14} /></span>
                </button>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {tableMembers.map((m) => {
            const u = userOf(m.userId)
            const mine = m.userId === me?.id
            const { spans } = spansOf(shared.filter((e) => inRowOf(e, m.userId) && !isOff(e, m.userId)), days)
            return (
              <tr key={m.userId} className={mine && !solo ? 'mine' : ''} style={{ height: `${100 / tableMembers.length}%` }}>
                <th className="who" scope="row">
                  {/* 이름을 누르면 팀원 메뉴 (월간 일정·1:1 대화·메일) */}
                  <button
                    className={'who-wrap' + (mine ? '' : ' who-btn')}
                    onClick={(e) => { if (!mine) openModal({ type: 'member', userId: m.userId, x: e.clientX, y: e.clientY }) }}
                    title={mine ? undefined : t('{name}님 메뉴', { name: u.name })}
                    style={mine ? { cursor: 'default' } : undefined}
                  >
                    <Avatar uid={m.userId} name={u.name} size={32} online={!solo && online.includes(m.userId)} />
                    <div>
                      <div className="who-name">
                        {u.name}
                        {m.role === 'leader' && <span className="badge">{t('팀장')}</span>}
                        {u.virtual && <span className="vtag">{t('가상')}</span>}
                      </div>
                      <div className="who-title">{solo ? t('나') : m.role === 'leader' ? '' : m.title || t('직급 미지정')}</div>
                    </div>
                  </button>
                </th>
                {days.map((d, di) => {
                  const evs = dayEventsOf(m.userId, d).filter((o) => !isOff(o, m.userId))
                  const off = solo ? null : dayOff(shared, m.userId, d)
                  const wait = solo ? [] : waitingOn(absences, m.userId, d)
                  const reqs = myPending.filter((r) => r.type === 'add' && r.leaderId === m.userId && (r.payload.endDate && r.payload.endDate >= r.payload.date ? r.payload.date <= d && d <= r.payload.endDate : r.payload.date === d))
                  type Entry = { start: string; ev?: Occurrence; req?: ChangeRequest }
                  const entries: Entry[] = [
                    ...evs.map((ev) => ({ start: ev.start, ev })),
                    ...reqs.map((req) => ({ start: req.payload.start, req })),
                  ].sort((a, b) => a.start.localeCompare(b.start))
                  const shown = dayFocus ? entries : entries.slice(0, MAX_CHIPS)
                  const rest = entries.length - shown.length
                  const roomy = !!dayFocus || entries.length <= 2
                  // 그날 실제로 지나가는 종일·여러 날 막대까지만 위쪽 여백 확보 (막대 없는 날은 첫 줄부터 바로 표시)
                  const dayLanes = spans.reduce((a, s) => (s.from <= di && di <= s.to ? Math.max(a, s.lane + 1) : a), 0)
                  return (
                    <td
                      key={d}
                      {...dropProps(m, d)}
                      style={dayLanes ? ({ ['--lanes' as string]: dayLanes } as React.CSSProperties) : undefined}
                      data-drop-label={mine && overDay === d ? t('{date}로 옮기기', { date: fmtHead(d) }) : undefined}
                      className={'cell' + (clickable(m) ? ' clickable' : '') + (d === today ? ' today' : '') + (holidayName(d) ? ' holiday' : '') + (isWeekend(d) ? ' weekend' : '') + (mine && overDay === d ? ' drop-on' : '')
                        + (off?.leave ? ' off-leave' : off?.half ? ' off-' + off.side : '') + (off?.trip ? ' off-trip' : '')}
                      onClick={() => {
                        onCell(m, d)
                      }}
                      title={clickable(m) ? (mine ? t('클릭해서 내 일정 추가') : canManage(m.userId) ? t('클릭해서 {name}님 일정 추가', { name: u.name }) : t('클릭해서 팀장에게 일정 요청')) : undefined}
                    >
                      {spans.filter((s) => s.from === di).map((s) => {
                        const n = s.to - s.from + 1
                        const o: Occurrence = { ...s.e, baseId: s.e.id }
                        const ci = changeInfo(s.e.id, days[s.from])
                        return (
                          <button
                            key={s.e.id}
                            {...(s.e.ownerId === m.userId ? dragProps(o, (e) => {
                              // 막대의 어느 날을 잡았는지
                              const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                              return days[di + Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)))]
                            }) : {})}
                            className={'span-bar' + (s.cutL ? ' cut-l' : '') + (s.cutR ? ' cut-r' : '') + (ci?.need ? ' need-confirm' : '') + invClass(o, m.userId)}
                            data-cat={s.e.category}
                            style={{
                              top: `calc(0.35rem + ${s.lane} * var(--bar-step))`,
                              width: `calc(${n} * 100% + ${n - 1}px - ${0.7 - (s.cutL ? 0.35 : 0) - (s.cutR ? 0.35 : 0)}rem)`,
                              ...(s.e.extColor ? ({ ['--cc' as string]: s.e.extColor } as React.CSSProperties) : {}),
                            }}
                            title={`${spanLabel(s.e)} ${s.e.title}${s.e.place ? ' · ' + s.e.place : ''}`}
                            onClick={(ev) => { ev.stopPropagation(); openModal({ type: 'detail', occ: o }) }}
                          >
                            <span className="span-tag">{t(CATEGORY_LABEL[s.e.category])}</span>
                            <span className="span-title">{s.e.title}</span>
                            <span className="span-range">{s.e.endDate! > s.e.date ? spanLabel(s.e) : t('종일')}</span>
                            {changeTag(ci)}
                            {invClass(o, m.userId) === ' inv-wait' && <span className="wait-tag inv">{t('응답 대기')}</span>}
                          </button>
                        )
                      })}
                      <div className="cell-inner">
                        {(off?.leave || off?.half || wait.length > 0) && (
                          <div className="off-tags">
                            {off?.leave && <button className="off-tag leave" onClick={(ev) => { ev.stopPropagation(); openModal({ type: 'detail', occ: off.leave! }) }}>🌴 {leaveName(off.leave)}</button>}
                            {off?.half && <button className="off-tag half" onClick={(ev) => { ev.stopPropagation(); openModal({ type: 'detail', occ: off.half! }) }}>{t(off.half.title)}</button>}
                            {wait.map((a) => (
                              <span key={a.id} className="off-tag wait" data-kind={a.kind === 'trip' ? 'trip' : a.kind === 'am' || a.kind === 'pm' ? 'half' : 'leave'} title={t('승인 대기 중')}>
                                {a.kind === 'trip' ? t('출장') : t(KIND_LABEL[a.kind])} · {t('대기')}
                              </span>
                            ))}
                          </div>
                        )}
                        {shown.map((en) => {
                          if (en.req) {
                            const r = en.req
                            return (
                              <ReqGhost
                                key={r.id}
                                r={r}
                                className={'chip ghost' + (roomy ? ' roomy' : '')}
                                title={`${t('팀장 동의 대기 중')} · ${r.payload.start}–${r.payload.end} ${r.payload.title}`}
                              >
                                <span className="chip-time">{r.payload.endDate && r.payload.endDate >= r.payload.date ? t('종일') : r.payload.start}</span>
                                <span className="chip-title">{r.payload.title}</span>
                                <span className="wait-tag">{t('대기')}</span>
                                {roomy && r.payload.place && <span className="chip-place">{r.payload.place}</span>}
                              </ReqGhost>
                            )
                          }
                          const o = en.ev!
                          const mk = markOf(o)
                          const ci = changeInfo(o.baseId, d)
                          return (
                            <button
                              key={o.id + o.date}
                              {...(o.ownerId === m.userId ? dragProps(o, d) : {})}
                              className={'chip' + (roomy ? ' roomy' : '') + (mk ? ' marked' : '') + (ci?.need ? ' need-confirm' : '') + invClass(o, m.userId) + (offHides(off, o) ? ' off-dim' : '')}
                              data-cat={o.category}
                              data-base={o.baseId}
                              data-date={d}
                              style={o.extColor ? ({ ['--cc' as string]: o.extColor } as React.CSSProperties) : undefined}
                              title={`${o.start}–${o.end} ${o.title}${o.place ? ' · ' + o.place : ''}`}
                              onClick={(ev) => {
                                ev.stopPropagation()
                                openModal({ type: 'detail', occ: o })
                              }}
                            >
                              <span className="chip-time">{o.start}</span>
                              <span className="chip-title">{o.title}</span>
                              {mk && <span className="wait-tag">{mk.type === 'edit' ? t('수정 요청') : t('삭제 요청')}</span>}
                              {changeTag(ci)}
                              {invClass(o, m.userId) === ' inv-wait' && <span className="wait-tag inv">{t('응답 대기')}</span>}
                              {roomy && (o.place || !!o.attendees?.length) && (
                                <span className="chip-place">
                                  {o.place}
                                  {!!o.attendees?.length && <span className="chip-att" data-tip={attTip(o)}><Icon name="users" size={11} />{t('{n}명', { n: o.attendees.filter((a) => a.status !== 'declined').length + 1 })}</span>}
                                </span>
                              )}
                            </button>
                          )
                        })}
                        {rest > 0 && (
                          <button
                            className="more"
                            onClick={(ev) => {
                              ev.stopPropagation()
                              openModal({ type: 'day', userId: m.userId, date: d })
                            }}
                          >
                            {t('+{n}개 더보기', { n: rest })}
                          </button>
                        )}
                      </div>
                    </td>
                  )
                })}
                {/* 접은 토·일: 그 사람의 주말 일정 수만 점으로 */}
                {folded && (() => {
                  const n = weekend.reduce((s, d) => s + eventsOf(m.userId, d).length, 0)
                  return (
                    <td className="cell fold-cell" onClick={() => setWeekendFolded(false)} title={n ? t('주말 일정 {n}개 · 눌러서 펼치기', { n }) : t('토·일 펼치기')}>
                      <span className="fold-dots">{Array.from({ length: Math.min(3, n) }, (_, i) => <i key={i} />)}{n > 3 && <em>+</em>}</span>
                    </td>
                  )
                })()}
              </tr>
            )
          })}
        </tbody>
        {!solo && <tfoot>
          <tr>
            <th className="who absent-label" scope="row">{t('부재자')}</th>
            {days.map((d) => {
              const absent = tableMembers.flatMap((m) => {
                const o = eventsOf(m.userId, d).find((x) => isAbsence(x.category))
                return o ? [{ m, o }] : []
              })
              const absGroups = groupAbsences(absent.map(({ m, o }) => ({ name: userOf(m.userId).name, o })))
              const waits = tableMembers.flatMap((m) => waitingOn(absences, m.userId, d).filter(() => !absent.some((x) => x.m.userId === m.userId)))
              return (
                <td key={d} className={'cell absent' + (d === today ? ' today' : '') + (holidayName(d) ? ' holiday' : '')}>
                  <div className="cell-inner row">
                    {absent.length === 0 && waits.length === 0 && <span className="none">–</span>}
                    {absGroups.map((g) => (
                      <AbsenceGroupPill key={g.category} category={g.category} entries={g.entries} />
                    ))}
                    {/* 승인 대기 중인 휴가·출장 (점선) */}
                    {waits.map((a) => (
                      <span key={a.id} className="pill abs-pill wait" data-cat={a.kind === 'trip' ? 'trip' : a.kind === 'am' || a.kind === 'pm' ? 'halfday' : 'leave'} title={t('승인 대기 중')}>
                        {userOf(a.userId).name}<em>{a.kind === 'trip' ? t('출장') : t(KIND_LABEL[a.kind])} · {t('대기')}</em>
                      </span>
                    ))}
                  </div>
                </td>
              )
            })}
            {folded && <td className="cell fold-cell" onClick={() => setWeekendFolded(false)} />}
          </tr>
        </tfoot>}
      </table>
    </div>
  )
}

/** 팀장에게 온 일정 요청(점선 칸): 누르면 주간 목표처럼 아래가 열리고 왼쪽 요청자 · 오른쪽 승인 · 반려 (휴가 승인과 같은 말)
 *  요청한 팀원 화면에서는 열리지 않는다 */
export function ReqGhost({ r, className, title, as = 'div', children }: {
  r: ChangeRequest; className: string; title?: string; as?: 'div' | 'li'; children: React.ReactNode
}) {
  const { me, userOf, decideRequest } = useStore()
  const { showToast } = useUI()
  const leader = r.leaderId === me?.id
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLElement | null>(null)
  // 칸 밖을 누르면 닫는다
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', off)
    return () => document.removeEventListener('pointerdown', off)
  }, [open])
  const go = (ok: boolean) => (e: React.MouseEvent) => {
    e.stopPropagation()
    setOpen(false)
    decideRequest(r.id, ok)
    showToast(ok ? t('요청을 승인했어요') : t('요청을 반려했어요'))
  }
  const Tag = as
  return (
    <Tag
      ref={(el: HTMLElement | null) => { box.current = el }}
      className={className + (leader ? ' req-tap' : '') + (open ? ' open' : '')}
      data-cat={r.payload.category ?? 'meeting'}
      title={open ? undefined : title}
      onClick={(e: React.MouseEvent) => { e.stopPropagation(); if (leader) setOpen((v) => !v) }}
      aria-expanded={leader ? open : undefined}
    >
      {children}
      {leader && (
        <div className="req-menu" aria-hidden={!open}>
          <div>
            <div className="req-row">
              <span className="req-by">{t('{name} 요청', { name: userOf(r.requesterId).name })}</span>
              <span className="req-acts">
                <button tabIndex={open ? 0 : -1} className="req-no" onClick={go(false)}>{t('반려')}</button>
                <button tabIndex={open ? 0 : -1} className="req-ok" onClick={go(true)}>{t('승인')}</button>
              </span>
            </div>
          </div>
        </div>
      )}
    </Tag>
  )
}
