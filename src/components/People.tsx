import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { markMonthTip, shouldShowMonthTip } from './Tutorial'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { dowHeads, fmtMonthDay, holidayLabel, holidayName, monthGrid, monthTitle, parse, todayStr } from '../lib/date'
import { isMultiDay, occurrencesOn } from '../lib/events'
import { dedupeTeamOccurrences, dedupeTeamSpans, goesTo, inRowOf, whoSummary } from '../lib/attend'
import { canPromptInstall, isIOS, isStandalone, onInstallChange, promptInstall } from '../lib/install'
import { CATEGORY_LABEL, type EventItem, type Occurrence } from '../lib/types'
import { Rich, t } from '../lib/i18n'
import { Avatar, Icon, Modal } from './ui'

/* ─────────── 팀원 메뉴: 월간 일정 보기 / 1:1 대화 / 메일 보내기 ─────────── */
export function MemberMenu({ userId, x, y }: { userId: string; x?: number; y?: number }) {
  const { userOf, tableMembers, me, isLeader, isAdmin, solo } = useStore()
  const { closeModal, openModal, openDM } = useUI()
  const u = userOf(userId)
  const m = tableMembers.find((x) => x.userId === userId)
  const mine = userId === me?.id
  // 업무 배정: 팀장·관리자가 다른 팀원에게
  const canAssign = (isLeader || isAdmin) && !solo && !mine && m?.role !== 'pending'
  const role = m?.role === 'leader' ? t('팀장') : m?.title || ''
  // 누른 자리 옆에 말풍선처럼 (휴대폰 팀 주간표도 이름 오른쪽에)
  const at = x !== undefined && y !== undefined ? { x, y } : undefined
  return (
    <Modal title={u.name} onClose={closeModal} width={280} at={at} className="member-menu">
      <div className="mm-who">
        <Avatar uid={userId} name={u.name} size={36} />
        <div>
          <b>{role}{mine ? (role ? ' · ' : '') + t('나') : ''}</b>
          <small>{u.email}</small>
        </div>
      </div>
      <div className="mm-list">
        <button className="mm-item" onClick={() => openModal({ type: 'profile', userId })}>
          <Icon name="user" size={18} /> {mine ? t('내 프로필') : t('프로필 보기')}
        </button>
        {canAssign && (
          <button className="mm-item accent" onClick={() => openModal({ type: 'assign', userIds: [userId] })}>
            <Icon name="assign" size={18} /> {t('업무 배정')}
          </button>
        )}
        <button className="mm-item" onClick={() => openModal({ type: 'month', userId })}>
          <Icon name="cal" size={18} /> {mine ? t('내 월간 일정 보기') : t('월간 일정 보기')}
        </button>
        {!mine && (
          <button className="mm-item" onClick={() => openDM(userId)}>
            <Icon name="chat" size={18} /> {t('1:1 대화')}
          </button>
        )}
        {!mine && u.email && (
          <button className="mm-item" onClick={() => openModal({ type: 'mail', userId })}>
            <Icon name="mail" size={18} /> {t('메일 보내기')}
          </button>
        )}
      </div>
    </Modal>
  )
}

/* ─────────── 월간 일정 ─────────── */
type Bar = { e: EventItem; whoIds: string[]; lane: number; timed?: Occurrence }

/** 한 주(7칸) 안에서 여러 날 일정이 겹치지 않게 줄(lane)을 나눈다 */
function barsOfWeek(spans: { e: EventItem; whoIds: string[]; timed?: Occurrence }[], week: string[], priority?: (x: { e: EventItem; whoIds: string[]; timed?: Occurrence }) => number): Bar[] {
  const inWeek = spans
    .filter(({ e }) => e.date <= week[6] && e.endDate! >= week[0])
    .sort((a, b) => (priority?.(b) ?? 0) - (priority?.(a) ?? 0) || a.e.date.localeCompare(b.e.date) || b.e.endDate!.localeCompare(a.e.endDate!) || a.e.start.localeCompare(b.e.start))
  // 각 줄이 차지한 날짜 구간 목록을 관리해, 우선 배치된 뒤쪽 날짜 막대와 겹치지 않는 앞쪽 막대도 첫 줄(0번)에 바로 배치
  const lanes: [string, string][][] = []
  return inWeek.map(({ e, whoIds, timed }) => {
    const s = e.date < week[0] ? week[0] : e.date
    const end = e.endDate! > week[6] ? week[6] : e.endDate!
    let lane = lanes.findIndex((segs) => segs.every(([a, b]) => b < s || a > end))
    if (lane < 0) { lane = lanes.length; lanes.push([]) }
    lanes[lane].push([s, end])
    return { e, whoIds, lane, timed }
  })
}

/** 데스크탑: 팀 표 자리에 들어가는 월간 보기 (창이 아님) */
export function MonthView({ userId, date }: { userId: string; date?: string }) {
  return <MonthModal userId={userId} date={date} embedded />
}

export function MonthModal({ userId: firstUser, date: firstDate, embedded }: { userId: string; date?: string; embedded?: boolean }) {
  const { db, me, myMember, userOf, tableMembers, canManage, solo } = useStore()
  const { closeModal, openLayer, openModal, setSelected, selected, isMobile, monthView, setMonthView } = useUI()
  // 창일 때는 월간 일정 위에 겹쳐 열고, 팀 표 자리(월간 보기)일 때는 보통 창으로 연다
  const open = embedded ? openModal : openLayer
  const today = todayStr()
  // 처음 월간 일정을 열면 사용법을 한 번 보여준다
  useEffect(() => {
    if (!me || !shouldShowMonthTip(me.id)) return
    markMonthTip(me.id)
    open({ type: 'monthTip' })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [ymLocal, setYmLocal] = useState(() => {
    const d = parse(firstDate ?? selected)
    return { y: d.getFullYear(), m: d.getMonth() }
  })
  // 월간 보기(팀 표 자리)에서는 보고 있는 달을 화면 상태에 두어, 위쪽 제목 아래 '‹ 2026년 11월 ›'과 함께 쓴다
  const ym = embedded ? monthView?.ym ?? ymLocal : ymLocal
  const setYm = (f: { y: number; m: number } | ((v: { y: number; m: number }) => { y: number; m: number })) => {
    const next = typeof f === 'function' ? f(ym) : f
    if (embedded && monthView) setMonthView({ ...monthView, ym: next })
    else setYmLocal(next)
  }
  const [pick, setPick] = useState(firstDate ?? selected)
  // 위쪽 사진(또는 팀 전체)을 누르면 그 월간 일정으로 바꿔 본다
  const [userId, setUserId] = useState(firstUser)
  useEffect(() => { setUserId(firstUser) }, [firstUser])
  const pickUser = (next: string) => {
    setUserId(next)
    if (embedded && monthView) setMonthView({ ...monthView, userId: next })
  }
  const [moreOpen, setMoreOpen] = useState(false)
  // '+N' 메뉴: 바깥을 누르면 닫는다
  useEffect(() => {
    if (!moreOpen) return
    const h = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.mo-more-wrap')) setMoreOpen(false) }
    window.addEventListener('pointerdown', h)
    return () => window.removeEventListener('pointerdown', h)
  }, [moreOpen])
  // 월간 보기: 사진 줄은 위쪽 제목 줄의 왼편 빈자리(#tb-left)에 넣는다
  const [host, setHost] = useState<HTMLElement | null>(null)
  useEffect(() => { if (embedded) setHost(document.getElementById('tb-left')) }, [embedded])
  const isAll = userId === 'all' && !solo
  const mine = userId === me?.id
  const nameOf = (id: string) => userOf(id).name
  // 나 → 팀장 → 팀원 순서
  const people = [...tableMembers.filter((x) => x.userId === me?.id), ...tableMembers.filter((x) => x.userId !== me?.id)]
  const teamIds = useMemo(() => new Set(tableMembers.map((x) => x.userId)), [tableMembers])
  const leaderIds = useMemo(() => new Set(tableMembers.filter((x) => x.role === 'leader').map((x) => x.userId)), [tableMembers])
  const isLeaderTrip = (cat: EventItem['category'], whoIds: string[]) => cat === 'trip' && whoIds.some((id) => leaderIds.has(id))

  // 팀 전체: 팀원 공유 일정(+ 내 일정·초대받은 회의) / 개인: 본인이 주최하거나 참석하는 일정
  const evs = useMemo(() => {
    if (isAll) return db.events.filter((e) => teamIds.has(e.ownerId) && (e.ownerId === me?.id || e.shared || (!!e.attendees?.length && inRowOf(e, me?.id))))
    return db.events.filter((e) => goesTo(e, userId) && (mine || e.shared || (!!e.attendees?.length && inRowOf(e, me?.id))))
  }, [db.events, isAll, teamIds, userId, mine, me?.id])
  const spans = useMemo(() => {
    const raw = evs.filter(isMultiDay)
    return isAll ? dedupeTeamSpans(raw, teamIds) : raw.map((e) => ({ e, whoIds: [e.ownerId] }))
  }, [evs, isAll, teamIds])
  const timed = useMemo(() => evs.filter((e) => !isMultiDay(e)), [evs])

  let days = monthGrid(ym.y, ym.m)
  if (parse(days[35]).getMonth() !== ym.m) days = days.slice(0, 35)
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7))
  const inMonth = (d: string) => parse(d).getMonth() === ym.m
  const move = (n: number) => setYm(({ y, m }) => ({ y: m + n < 0 ? y - 1 : m + n > 11 ? y + 1 : y, m: (m + n + 12) % 12 }))
  const goToday = () => {
    const d = parse(today)
    setYm({ y: d.getFullYear(), m: d.getMonth() })
    setPick(today)
  }
  // 쓰인 카테고리만 아래 설명에

  // 일정을 누르면 월간 일정은 그대로 두고 그 위에 상세를 보여 준다
  const openOcc = (o: Occurrence) => open({ type: 'detail', occ: o })

  // 일정 추가: 팀 전체·내 달력은 내 일정 추가, 가상 팀원은 바로 추가, 팀장 달력은 팀원이 요청
  const leaderCal = !isAll && tableMembers.find((x) => x.userId === userId)?.role === 'leader' && myMember?.role === 'member' && !userOf(userId).virtual
  const manage = !isAll && canManage(userId) // 가상 팀원: 관리자·팀장이 바로 추가
  const canAdd = isAll || mine || manage || leaderCal
  const addLabel = isAll || mine || manage ? t('일정 추가') : t('일정 요청')
  const add = (d: string) => {
    // 월간 일정은 뒤에 그대로 두고 그 위에 추가 창을 연다 (저장하거나 닫으면 월간 일정만 남는다)
    if (isAll || mine) open({ type: 'event', date: d })
    else if (manage) open({ type: 'event', date: d, ownerId: userId })
    else open({ type: 'request', mode: 'add', date: d })
  }
  const goWeek = (d: string) => {
    setSelected(d)
    if (embedded) setMonthView(null)
    else closeModal()
  }
  // 월간 보기: 칸을 누르면 그 날을 골라 오른쪽 칸이 그날로 바뀌고, 고른 칸을 한 번 더 누르면 일정 추가
  const pickOrAdd = (d: string) => {
    if (!embedded) { add(d); return }
    if (selected === d && canAdd) add(d)
    else setSelected(d)
  }

  const head = (
    <div className="mo-top">
      <button className="icon-btn" onClick={() => move(-1)} aria-label={t('이전 달')}><Icon name="chevL" /></button>
      <strong>{monthTitle(ym.y, ym.m)}</strong>
      <button className="icon-btn" onClick={() => move(1)} aria-label={t('다음 달')}><Icon name="chevR" /></button>
      <button className="btn small ghost" onClick={goToday}>{t('오늘')}</button>
    </div>
  )
  // 사진 한 개 (나 / 팀장 / 직급 표시 포함)
  const personBtn = (p: (typeof people)[number]) => {
    const name = userOf(p.userId).name
    return (
      <button
        key={p.userId}
        role="tab"
        aria-selected={p.userId === userId}
        className={'mo-person' + (p.userId === userId ? ' on' : '')}
        onClick={() => { pickUser(p.userId); setMoreOpen(false) }}
        title={p.userId === me?.id ? `${name} (${t('나')})` : name}
      >
        <Avatar uid={p.userId} name={name} size={30} />
        {/* 사진 아래 작은 표시: 나 / 팀장 / 직급 */}
        <span className="mo-tag">{p.userId === me?.id ? t('나') : p.role === 'leader' ? t('팀장') : p.title || ''}</span>
      </button>
    )
  }
  // 월간 보기(위쪽 왼편): 팀 전체 + 사람 4명(총 5개)까지, 넘치면 '+N' 을 눌러 나머지를 고른다
  const MAX = solo ? 5 : 4
  let shown = people
  let rest: typeof people = []
  if (embedded && people.length > MAX) {
    const idx = people.findIndex((p) => p.userId === userId)
    shown = idx >= MAX ? [...people.slice(0, MAX - 1), people[idx]] : people.slice(0, MAX)
    rest = people.filter((p) => !shown.includes(p))
  }
  const title = (
    <span className="mo-title">
      <span className="mo-title-text">{t('월간 일정')}</span>
      <span className="mo-people" role="tablist" aria-label={t('누구의 일정')}>
        {!solo && (
          <button
            role="tab"
            aria-selected={isAll}
            className={'mo-person' + (isAll ? ' on' : '')}
            onClick={() => { pickUser('all'); setMoreOpen(false) }}
            title={t('팀 전체')}
          >
            <span className="avatar mo-all-av"><Icon name="users" size={16} /></span>
            <span className="mo-tag">{t('팀 전체')}</span>
          </button>
        )}
        {shown.map(personBtn)}
        {rest.length > 0 && (
          <span className="mo-more-wrap">
            <button className={'mo-person mo-others' + (moreOpen ? ' open' : '')} onClick={() => setMoreOpen(!moreOpen)} aria-expanded={moreOpen} aria-label={t('다른 팀원 {n}명', { n: rest.length })} title={t('다른 팀원 {n}명', { n: rest.length })}>
              <span className="mo-plus-dot">+{rest.length}</span>
              <span className="mo-tag">{t('더 보기')}</span>
            </button>
            {moreOpen && (
              <div className="mo-pop" role="menu">
                {rest.map((p) => {
                  const name = userOf(p.userId).name
                  return (
                    <button key={p.userId} role="menuitem" className="mo-pop-item" onClick={() => { pickUser(p.userId); setMoreOpen(false) }}>
                      <Avatar uid={p.userId} name={name} size={26} />
                      <span>{name}</span>
                      <small>{p.role === 'leader' ? t('팀장') : p.title || ''}</small>
                    </button>
                  )
                })}
              </div>
            )}
          </span>
        )}
      </span>
    </span>
  )

  /* 폰: 달력(점) + 고른 날의 목록 */
  if (isMobile) {
    const rawList = occurrencesOn(evs, pick)
    const list = isAll ? dedupeTeamOccurrences(rawList, teamIds) : rawList.map((occ) => ({ occ, whoIds: [occ.ownerId] }))
    return (
      <Modal title={title} onClose={closeModal} className="month-modal">
        {head}
        <div className="mo-mgrid">
          {dowHeads().map((d, i) => <span key={i} className={'mo-w' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '')}>{d}</span>)}
          {days.map((d) => {
            const rawOcc = occurrencesOn(evs, d)
            const occ = isAll ? dedupeTeamOccurrences(rawOcc, teamIds).map((x) => x.occ) : rawOcc
            const red = parse(d).getDay() === 0 || !!holidayName(d)
            const blue = !red && parse(d).getDay() === 6 // 토요일 (공휴일이면 빨강 우선)
            return (
              <button
                key={d}
                className={'mo-d' + (inMonth(d) ? '' : ' out') + (red ? ' red' : '') + (blue ? ' blue' : '') + (d === today ? ' today' : '') + (d === pick ? ' sel' : '')}
                onClick={() => setPick(d)}
              >
                <span className="n">{parse(d).getDate()}</span>
                <span className="dots">{occ.slice(0, 3).map((o) => <i key={o.id} data-cat={o.category} />)}</span>
              </button>
            )
          })}
        </div>
        <h4 className="mo-day">{fmtMonthDay(pick)}{holidayName(pick) ? ` · ${holidayLabel(pick)}` : ''}</h4>
        {list.length === 0 ? (
          <p className="m-none">{t('일정 없음')}</p>
        ) : (
          <ul className="mo-list">
            {list.map(({ occ: o, whoIds }) => (
              <li key={o.id}>
                <button className="m-item" data-cat={o.category} onClick={() => openOcc(o)}>
                  {isMultiDay(o) ? <span className="m-time allday-time">{t('종일')}</span> : <span className="m-time">{o.start}<small>{o.end}</small></span>}
                  <span className="m-main"><b>{o.title}</b>{o.place && <small>{o.place}</small>}</span>
                  {isAll
                    ? <span className="mcal-owner">{whoSummary(whoIds, nameOf)}</span>
                    : <span className="cat-tag" data-cat={o.category}>{t(CATEGORY_LABEL[o.category])}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        <button className="btn ghost mo-week" onClick={() => goWeek(pick)}>{t('이 주 팀 표 보기')}</button>
      </Modal>
    )
  }

  /* 데스크탑: 칸마다 일정 (창 또는 팀 표 자리) */
  const body = (
    <>
      {!embedded && head}
      <div className="mo-grid">
        {dowHeads().map((d, i) => <span key={i} className={'mo-w' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '')}>{d}</span>)}
        {weeks.map((week) => {
          const isLeaveCat = (c: EventItem['category']) => c === 'leave' || c === 'halfday'
          // 시간 지정 팀장 출장(★)도 종일 막대와 함께 최상단 레인(lane 0)에 우선 배치
          const dayItemsMap = new Map(week.map((d) => {
            const rawOcc = occurrencesOn(timed, d)
            const list = isAll ? dedupeTeamOccurrences(rawOcc, teamIds) : rawOcc.map((occ) => ({ occ, whoIds: [occ.ownerId] }))
            return [d, list] as const
          }))
          const weekLeaderTimed = week.flatMap((d) =>
            (dayItemsMap.get(d) ?? [])
              .filter(({ occ, whoIds }) => isLeaderTrip(occ.category, whoIds))
              .map(({ occ, whoIds }) => ({ e: { ...occ, date: d, endDate: d } as EventItem, whoIds, timed: occ })),
          )
          const bars = barsOfWeek(
            [...spans.filter((x) => !isLeaveCat(x.e.category)), ...weekLeaderTimed],
            week,
            (x) => (isLeaderTrip(x.e.category, x.whoIds) ? 1 : 0),
          )
          const leaveBars = barsOfWeek(spans.filter((x) => isLeaveCat(x.e.category)), week)
          return week.map((d, di) => {
            const allItems = dayItemsMap.get(d) ?? []
            const items = allItems.filter(({ occ, whoIds }) => !isLeaveCat(occ.category) && !isLeaderTrip(occ.category, whoIds))
            const leaveItems = allItems.filter(({ occ }) => isLeaveCat(occ.category))
            const red = di === 0 || !!holidayName(d)
            const blue = !red && di === 6 // 토요일 (공휴일이면 빨강 우선)
            // 그날 실제로 표시되는 종일·여러 날 막대의 마지막 줄까지만 빈 칸을 채워, 막대가 없는 날은 첫 줄부터 바로 표시
            const dayLanes = bars.filter((x) => x.e.date <= d && x.e.endDate! >= d).reduce((a, b) => Math.max(a, b.lane + 1), 0)
            const leaveLanes = leaveBars.filter((x) => x.e.date <= d && x.e.endDate! >= d).reduce((a, b) => Math.max(a, b.lane + 1), 0)
            const room = Math.max(1, 3 - dayLanes - leaveLanes - leaveItems.length)
            const hasLeave = leaveLanes > 0 || leaveItems.length > 0
            return (
              <div
                key={d}
                className={'mo-cell' + (inMonth(d) ? '' : ' out') + (di === 0 || di === 6 ? ' wkend' : '') + (canAdd ? ' addable' : '') + (embedded && d === selected ? ' picked' : '')}
                // 창: 칸을 누르면 그 날에 일정 추가 / 월간 보기: 누르면 그 날을 고르고, 한 번 더 누르면 추가
                onClick={canAdd || embedded ? (e) => { if (!(e.target as HTMLElement).closest('button')) pickOrAdd(d) } : undefined}
                title={embedded ? (d === selected && canAdd ? t('{date}에 {what}', { date: fmtMonthDay(d), what: addLabel }) : t('이 날 보기')) : canAdd ? t('{date}에 {what}', { date: fmtMonthDay(d), what: addLabel }) : undefined}
              >
                <button className={'mo-num' + (red ? ' red' : '') + (blue ? ' blue' : '') + (d === today ? ' today' : '')} onClick={() => goWeek(d)} title={t('그 주 팀 표로 이동')}>
                  {parse(d).getDate() === 1 || !inMonth(d) ? fmtShort(d) : parse(d).getDate()}
                </button>
                {holidayName(d) && <small className="mo-hol">{holidayLabel(d)}</small>}
                {Array.from({ length: dayLanes }, (_, lane) => {
                  const b = bars.find((x) => x.lane === lane && x.e.date <= d && x.e.endDate! >= d)
                  if (!b) return <div key={'l' + lane} className="mo-bar empty" />
                  if (b.timed) {
                    const o = b.timed
                    return (
                      <button
                        key={'lt' + o.id}
                        className="mo-chip"
                        data-cat={o.category}
                        onClick={() => openOcc(o)}
                        title={isAll ? `${o.start}–${o.end} ${o.title} (${b.whoIds.map(nameOf).join(', ')})` : `${o.start}–${o.end} ${o.title}`}
                      >
                        <span className="mo-leader-star" aria-label={t('팀장')}>★</span>
                        <i>{o.start}</i>
                        <span className="mo-chip-t">{o.title}</span>
                        {isAll && <small className="mo-chip-who">{whoSummary(b.whoIds, nameOf)}</small>}
                      </button>
                    )
                  }
                  const startInWeek = b.e.date === d || di === 0
                  if (!startInWeek) return <div key={'l' + lane} className="mo-bar empty" />
                  const endDay = b.e.endDate! > week[6] ? week[6] : b.e.endDate!
                  const endDi = week.indexOf(endDay)
                  const spanN = Math.max(1, endDi - di + 1)
                  const cutL = b.e.date < week[0]
                  const cutR = b.e.endDate! > week[6]
                  const whoTxt = isAll ? whoSummary(b.whoIds, nameOf) : ''
                  const inset = (cutL ? 0 : 0.3) + (cutR ? 0 : 0.3)
                  return (
                    <div key={'l' + lane} className="mo-bar-slot">
                      <button
                        className={'mo-bar' + (cutL ? '' : ' s') + (cutR ? '' : ' e')}
                        data-cat={b.e.category}
                        style={{
                          left: cutL ? 0 : '0.3rem',
                          width: `calc(${spanN} * 100% + ${spanN - 1}px - ${inset}rem)`,
                          ...(b.e.extColor ? ({ ['--cc' as string]: b.e.extColor } as React.CSSProperties) : {}),
                        }}
                        onClick={() => openOcc({ ...b.e, baseId: b.e.id })}
                        title={isAll ? `${b.e.title} (${b.whoIds.map(nameOf).join(', ')})` : b.e.title}
                      >
                        {isLeaderTrip(b.e.category, b.whoIds) && <span className="mo-leader-star" aria-label={t('팀장')}>★</span>}
                        <span className="mo-chip-t">{isAll ? `${b.e.title} · ${whoTxt}` : `${b.e.title} · ${t('종일')}`}</span>
                      </button>
                    </div>
                  )
                })}
                {items.slice(0, room).map(({ occ: o, whoIds }) => (
                  <button
                    key={o.id}
                    className="mo-chip"
                    data-cat={o.category}
                    style={o.extColor ? ({ ['--cc' as string]: o.extColor } as React.CSSProperties) : undefined}
                    onClick={() => openOcc(o)}
                    title={isAll ? `${o.start}–${o.end} ${o.title} (${whoIds.map(nameOf).join(', ')})` : `${o.start}–${o.end} ${o.title}`}
                  >
                    {isLeaderTrip(o.category, whoIds) && <span className="mo-leader-star" aria-label={t('팀장')}>★</span>}
                    <i>{o.start}</i>
                    <span className="mo-chip-t">{o.title}</span>
                    {isAll && <small className="mo-chip-who">{whoSummary(whoIds, nameOf)}</small>}
                  </button>
                ))}
                {items.length > room && (
                  <button className="mo-more" onClick={() => goWeek(d)}>{t('+{n}개 더', { n: items.length - room })}</button>
                )}
                {hasLeave && (
                  <div className="mo-leave-bottom">
                    {Array.from({ length: leaveLanes }, (_, lane) => {
                      const b = leaveBars.find((x) => x.lane === lane && x.e.date <= d && x.e.endDate! >= d)
                      if (!b) return <div key={'lv' + lane} className="mo-bar empty" />
                      const startInWeek = b.e.date === d || di === 0
                      if (!startInWeek) return <div key={'lv' + lane} className="mo-bar empty" />
                      const endDay = b.e.endDate! > week[6] ? week[6] : b.e.endDate!
                      const endDi = week.indexOf(endDay)
                      const spanN = Math.max(1, endDi - di + 1)
                      const cutL = b.e.date < week[0]
                      const cutR = b.e.endDate! > week[6]
                      const whoTxt = isAll ? whoSummary(b.whoIds, nameOf) : ''
                      const inset = (cutL ? 0 : 0.3) + (cutR ? 0 : 0.3)
                      return (
                        <div key={'lv' + lane} className="mo-bar-slot">
                          <button
                            className={'mo-bar' + (cutL ? '' : ' s') + (cutR ? '' : ' e')}
                            data-cat={b.e.category}
                            style={{ left: cutL ? 0 : '0.3rem', width: `calc(${spanN} * 100% + ${spanN - 1}px - ${inset}rem)` }}
                            onClick={() => openOcc({ ...b.e, baseId: b.e.id })}
                            title={isAll ? `${b.e.title} (${b.whoIds.map(nameOf).join(', ')})` : b.e.title}
                          >
                            <span className="mo-chip-t">{isAll ? `${b.e.title} · ${whoTxt}` : `${b.e.title} · ${t('종일')}`}</span>
                          </button>
                        </div>
                      )
                    })}
                    {leaveItems.map(({ occ: o, whoIds }) => (
                      <button
                        key={o.id}
                        className="mo-chip"
                        data-cat={o.category}
                        onClick={() => openOcc(o)}
                        title={isAll ? `${o.start}–${o.end} ${o.title} (${whoIds.map(nameOf).join(', ')})` : `${o.start}–${o.end} ${o.title}`}
                      >
                        <span className="mo-chip-t">{o.title}</span>
                        {isAll && <small className="mo-chip-who">{whoSummary(whoIds, nameOf)}</small>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        })}
      </div>
    </>
  )
  if (embedded) {
    return (
      <section className="month-view" aria-label={t('월간 일정')}>
        {host ? createPortal(title, host) : <div className="mv-head">{title}</div>}
        {body}
      </section>
    )
  }
  return (
    <Modal title={title} onClose={closeModal} width={1040} className="month-modal">
      {body}
    </Modal>
  )
}

/** 달이 바뀌는 칸: "12. 1." (영어: "Dec 1") */
function fmtShort(d: string) {
  return fmtMonthDay(d).replace(/\s*\(.*\)$/, '').replace(/^[A-Z][a-z]{2}, /, '')
}

/* ─────────── 메일 보내기 ─────────── */
export function MailModal({ userId }: { userId: string }) {
  const { userOf, team, me } = useStore()
  const { closeModal, showToast } = useUI()
  const u = userOf(userId)
  const subject = team ? `[${team.name}] ` : ''
  // Gmail 작성 화면 (받는 사람·제목을 미리 채움). 보내는 것은 사용자가 Gmail에서 직접
  // authuser: 지금 로그인한 계정으로 열기 (로그인이 필요하면 아이디가 미리 채워짐)
  const who = me?.email ? `authuser=${encodeURIComponent(me.email)}&` : ''
  const gmail = `https://mail.google.com/mail/?${who}view=cm&fs=1&to=${encodeURIComponent(u.email)}&su=${encodeURIComponent(subject)}`
  const mailto = `mailto:${u.email}?subject=${encodeURIComponent(subject)}`
  // 휴대폰: 웹 주소로는 Gmail 앱이 받는 사람을 받지 못하므로 앱으로 직접 연다
  //  · 아이폰: Gmail 앱 주소 (앱이 없으면 1.5초 뒤 기본 메일 앱으로)
  //  · 안드로이드: mailto (대개 Gmail 이 받는 사람을 채운 채로 열림)
  const ios = isIOS()
  const android = /Android/i.test(navigator.userAgent)
  const openGmail = (e: React.MouseEvent) => {
    if (!ios && !android) { closeModal(); return } // PC: 링크 그대로 (웹 Gmail 새 창)
    e.preventDefault()
    closeModal()
    if (android) { window.location.href = mailto; return }
    const timer = window.setTimeout(() => { if (document.visibilityState === 'visible') window.location.href = mailto }, 1500)
    document.addEventListener('visibilitychange', () => window.clearTimeout(timer), { once: true })
    window.location.href = `googlegmail:///co?to=${encodeURIComponent(u.email)}&subject=${encodeURIComponent(subject)}`
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(u.email)
      showToast(t('메일 주소를 복사했어요'))
    } catch {
      showToast(t('복사하지 못했어요. 주소를 길게 눌러 복사해주세요'))
    }
  }
  return (
    <Modal title={t('{name}님에게 메일 보내기', { name: u.name })} onClose={closeModal} width={380}>
      <p className="hint mail-hint">{t('내 메일 작성 화면이 새로 열려요. 받는 사람은 미리 채워져 있어요.')}</p>
      <div className="mail-to">
        <small>{t('받는 사람')}</small>
        <span>{u.name} &lt;{u.email}&gt;</span>
      </div>
      <div className="mail-actions">
        <a className="btn primary" href={gmail} target="_blank" rel="noopener noreferrer" onClick={openGmail} data-autofocus>
          <Icon name="mail" size={16} /> {t('Gmail로 쓰기')}
        </a>
        <a className="btn ghost" href={mailto} onClick={closeModal}>{t('기본 메일 앱으로 쓰기')}</a>
        <button className="btn ghost" onClick={copy}><Icon name="copy" size={14} /> {t('주소 복사')}</button>
      </div>
    </Modal>
  )
}

/* ─────────── 홈 화면에 추가 ─────────── */

/** 프로필 메뉴에 "홈 화면에 추가"를 보여줄지 (이미 앱으로 열었으면 숨김) */
export function useInstallable(): boolean {
  const { isMobile } = useUI()
  const [, bump] = useState(0)
  useEffect(() => onInstallChange(() => bump((n) => n + 1)), [])
  if (isStandalone()) return false
  // 버튼 한 번에 설치 가능하거나, 폰 화면(아이폰 안내)일 때
  return canPromptInstall() || isMobile || isIOS()
}

/** "홈 화면에 추가"를 눌렀을 때: 바로 설치 창, 안 되면 안내 */
export async function startInstall(openGuide: () => void, done: (msg: string) => void) {
  if (canPromptInstall()) {
    const ok = await promptInstall()
    if (ok) done(t('홈 화면에 Weekendar를 추가했어요'))
    return
  }
  openGuide()
}

export function InstallModal() {
  const { closeModal } = useUI()
  const ios = isIOS()
  return (
    <Modal title={t('홈 화면에 Weekendar 추가')} onClose={closeModal} width={420}>
      <p className="hint install-lead">
        {ios ? t('아이폰은 Safari에서 직접 추가해야 해요. 세 번만 누르면 돼요.') : t('브라우저 메뉴에서 추가할 수 있어요.')}
      </p>
      <ol className="install-steps">
        {ios ? (
          <>
            <li><span className="no">1</span><span><Rich text={t('Safari의 <b>공유</b> 버튼을 눌러요 (안 보이면 ⋯ 버튼을 먼저)')} /></span><span className="ico"><Icon name="share" size={20} /></span></li>
            <li><span className="no">2</span><span><Rich text={t('목록에서 <b>홈 화면에 추가</b>를 눌러요')} /></span><span className="ico"><Icon name="addBox" size={20} /></span></li>
            <li><span className="no">3</span><span><Rich text={t('오른쪽 위 <b>추가</b>를 누르면 끝!')} /></span><span className="ico txt">{t('추가')}</span></li>
          </>
        ) : (
          <>
            <li><span className="no">1</span><span><Rich text={t('브라우저의 <b>⋮ 메뉴</b>를 눌러요')} /></span><span className="ico txt">⋮</span></li>
            <li><span className="no">2</span><span><Rich text={t('<b>홈 화면에 추가</b> 또는 <b>앱 설치</b>를 눌러요')} /></span><span className="ico"><Icon name="install" size={20} /></span></li>
          </>
        )}
      </ol>
      <p className="hint">{t('홈 화면 아이콘으로 열면 앱처럼 전체 화면으로 열리고, 휴대폰 알림도 받을 수 있어요.')}</p>
    </Modal>
  )
}
