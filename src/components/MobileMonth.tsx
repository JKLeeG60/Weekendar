import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { dowHeads, fmtMonthDay, holidayLabel, holidayName, monthGrid, parse, todayStr } from '../lib/date'
import { isMultiDay, occurrencesOn } from '../lib/events'
import { dedupeTeamOccurrences, goesTo, inRowOf, whoSummary } from '../lib/attend'
import { getLang, t } from '../lib/i18n'
import { CATEGORY_LABEL } from '../lib/types'
import { Avatar, Icon } from './ui'

const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const RANGE = 12 // 지금 달 앞뒤로 몇 달씩 이어 붙일지

type YM = { y: number; m: number }
const shift = ({ y, m }: YM, n: number): YM => { const k = y * 12 + m + n; return { y: Math.floor(k / 12), m: ((k % 12) + 12) % 12 } }
const key = ({ y, m }: YM) => `${y}-${m}`
const monthName = (m: number) => (getLang() === 'en' ? MONTH_EN[m] : `${m + 1}월`)

/**
 * 휴대폰 팀 월간표: 팀 주간표 탭을 한 번 더 누르면 나온다.
 * - 위아래로 스크롤하면 달이 끊김 없이 이어진다 (아이폰 캘린더처럼)
 * - 옆으로 밀면 팀 전체 · 나 · 팀원 순서로 사람이 바뀐다 (Mobile.tsx 가 who 를 바꿈)
 * - 큰 제목 오른쪽 알약이 지금 누구 달력인지 보여 준다
 * - 날짜를 누르면 아래에서 그날 일정이 올라온다
 */
export function MobileMonth({ who, dir, toWeek, people, onWho }: {
  who: string; dir: 1 | -1 | 0; toWeek: (d: string) => void
  /** 고를 수 있는 사람 순서 (팀 전체 · 나 · 팀원) · 고르면 그 사람 달력으로 */
  people: string[]; onWho: (id: string) => void
}) {
  const { db, me, tableMembers, userOf, solo, canManage } = useStore()
  const { selected, openModal } = useUI()
  const today = todayStr()
  const anchor = useRef<YM>({ y: parse(selected).getFullYear(), m: parse(selected).getMonth() }).current
  const months = useMemo(() => Array.from({ length: RANGE * 2 + 1 }, (_, i) => shift(anchor, i - RANGE)), [anchor])
  const [title, setTitle] = useState<YM>(anchor)
  const [pick, setPick] = useState<string | null>(null)
  // 오른쪽 위 알약을 누르면 아래로 펼쳐지는 사람 목록
  const [drop, setDrop] = useState(false)
  const pillRef = useRef<HTMLButtonElement>(null)
  const [pillW, setPillW] = useState(0)
  useLayoutEffect(() => { if (drop && pillRef.current) setPillW(pillRef.current.offsetWidth) }, [drop, who])
  useEffect(() => {
    if (!drop) return
    const off = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.mcal-pick')) setDrop(false) }
    document.addEventListener('pointerdown', off)
    return () => document.removeEventListener('pointerdown', off)
  }, [drop])
  useEffect(() => { setDrop(false) }, [who])
  const scroller = useRef<HTMLDivElement>(null)

  const mine = who === me?.id
  const canAdd = who === 'all' || mine || canManage(who)
  const ids = useMemo(() => new Set(tableMembers.map((x) => x.userId)), [tableMembers])
  const leaderIds = useMemo(() => new Set(tableMembers.filter((x) => x.role === 'leader').map((x) => x.userId)), [tableMembers])
  // 팀 전체: 팀원 공유 일정(+ 내 일정·초대받은 회의) / 개인: 주최자 또는 참석자 일정
  const evs = useMemo(() => {
    if (who === 'all') return db.events.filter((e) => ids.has(e.ownerId) && (e.ownerId === me?.id || e.shared || (!!e.attendees?.length && inRowOf(e, me?.id))))
    return db.events.filter((e) => goesTo(e, who) && (mine || e.shared || (!!e.attendees?.length && inRowOf(e, me?.id))))
  }, [db.events, who, me?.id, ids, mine])

  // 처음에는 고른 날의 달이 맨 위에 오게
  useLayoutEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-ym="${key(anchor)}"]`)
    if (el && scroller.current) scroller.current.scrollTop = el.offsetTop
  }, [anchor])

  // 스크롤하면 맨 위 큰 제목이 지금 보이는 달로 바뀐다
  const onScroll = () => {
    const box = scroller.current
    if (!box) return
    const top = box.scrollTop + 40
    let cur = months[0]
    for (const s of box.querySelectorAll<HTMLElement>('[data-ym]')) {
      if (s.offsetTop <= top) { const [y, m] = s.dataset.ym!.split('-').map(Number); cur = { y, m } } else break
    }
    if (key(cur) !== key(title)) setTitle(cur)
  }
  const goToday = () => {
    const d = parse(today)
    const el = scroller.current?.querySelector<HTMLElement>(`[data-ym="${d.getFullYear()}-${d.getMonth()}"]`)
    if (el) scroller.current!.scrollTo({ top: el.offsetTop, behavior: 'smooth' })
  }
  const isNow = title.y === parse(today).getFullYear() && title.m === parse(today).getMonth()

  // 사람이 바뀌면 아래 시트는 닫는다
  useEffect(() => { setPick(null) }, [who])
  // 시트가 열린 동안: 다른 날짜를 누르면 시트는 그대로 두고 내용만 바뀌고, 날짜·시트 밖을 누르면 닫힌다
  useEffect(() => {
    if (!pick) return
    const off = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      if (el.closest('.mcal-sheet, button.mcal-d, .modal, dialog')) return
      setPick(null)
    }
    document.addEventListener('pointerdown', off)
    return () => document.removeEventListener('pointerdown', off)
  }, [pick])

  // 요일 머리: 일요일부터 (일 빨강, 토 파랑)
  const heads = dowHeads()

  // 지금 누구 달력인지 (큰 제목 오른쪽 알약)
  const mem = tableMembers.find((x) => x.userId === who)
  const role = mem ? (mem.role === 'leader' ? t('팀장') : mem.title || '') : ''
  const whoLabel = who === 'all' ? t('팀 전체') : mine ? t('내 일정') : role ? `${userOf(who).name} · ${role}` : userOf(who).name

  const nameOf = (id: string) => userOf(id).name
  const rawList = pick ? occurrencesOn(evs, pick) : []
  const list = who === 'all' ? dedupeTeamOccurrences(rawList, ids) : rawList.map((occ) => ({ occ, whoIds: [occ.ownerId] }))

  return (
    <div className="mcal">
      <div className="mcal-head">
        <h2>{monthName(title.m)}<small>{title.y}</small></h2>
        {!isNow && <button className="mcal-today" onClick={goToday}>{t('오늘')}</button>}
        {!solo && (
          <div className="mcal-pick">
            <button ref={pillRef} key={who} className={'mcal-who' + (who === 'all' ? ' all' : mine ? ' me' : '')} data-dir={dir} aria-live="polite"
              aria-haspopup="listbox" aria-expanded={drop} onClick={() => setDrop((v) => !v)}>
              {who === 'all' ? <span className="mcal-who-ic"><Icon name="users" size={12} /></span> : <Avatar uid={who} name={userOf(who).name} size={20} />}
              <span className="mcal-who-t">{whoLabel}</span>
              <Icon name="chevD" size={11} />
            </button>
            {drop && (
              <div className="mcal-drop" role="listbox" aria-label={t('누구 달력 볼지 고르기')} style={pillW ? { width: pillW } : undefined}>
                {people.map((id) => (
                  <button key={id} role="option" aria-selected={id === who} className={'mcal-opt' + (id === who ? ' on' : '')} onClick={() => { setDrop(false); if (id !== who) onWho(id) }}>
                    {id === 'all' ? <span className="mcal-who-ic"><Icon name="users" size={12} /></span> : <Avatar uid={id} name={userOf(id).name} size={20} />}
                    <span className="mcal-who-t">{id === 'all' ? t('팀 전체') : id === me?.id ? t('내 일정') : userOf(id).name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="mcal-wd">{heads.map((d, i) => <span key={i} className={i === 0 ? 'sun' : i === 6 ? 'sat' : ''}>{d}</span>)}</div>

      {/* 옆으로 밀면 이 부분이 움직인다 (m-scroll) */}
      <div className="m-scroll mcal-scroll" ref={scroller} onScroll={onScroll}>
        {months.map((ym) => {
          // 일요일 시작 칸: 그 달 날짜만, 앞뒤는 빈칸
          const all = monthGrid(ym.y, ym.m).filter((d) => parse(d).getMonth() === ym.m)
          const lead = parse(all[0]).getDay()
          const cells: (string | null)[] = [...Array(lead).fill(null), ...all]
          while (cells.length % 7) cells.push(null)
          return (
            <section key={key(ym)} data-ym={key(ym)} className="mcal-month">
              <h3 style={{ paddingLeft: `calc(${(lead / 7) * 100}% + 0.35rem)` }}>
                {monthName(ym.m)}{ym.m === 0 && <small>{ym.y}</small>}
              </h3>
              <div className="mcal-grid">
                {Array.from({ length: cells.length / 7 }, (_, wi) => cells.slice(wi * 7, wi * 7 + 7)).map((week, wi) => {
                  const validDays = week.filter((x): x is string => !!x)
                  const firstDay = validDays[0] ?? ''
                  const lastDay = validDays[validDays.length - 1] ?? ''
                  // 2일 이상 이어지는 일정은 주 단위 연속 막대로 배치 (휴가·반차는 하단 유지)
                  const rawSpans = firstDay
                    ? evs.filter((e) => isMultiDay(e) && e.endDate! > e.date && e.category !== 'leave' && e.category !== 'halfday' && e.date <= lastDay && e.endDate! >= firstDay)
                    : []
                  const dedupSpans: { e: typeof evs[number]; whoIds: string[] }[] = []
                  if (who === 'all') {
                    const seen = new Map<string, { e: typeof evs[number]; whoIds: string[] }>()
                    for (const e of rawSpans) {
                      const k = `${e.title}|${e.date}|${e.endDate}|${e.category}`
                      const hit = seen.get(k)
                      if (hit) { if (!hit.whoIds.includes(e.ownerId)) hit.whoIds.push(e.ownerId) }
                      else { const item = { e, whoIds: [e.ownerId] }; seen.set(k, item); dedupSpans.push(item) }
                    }
                  } else {
                    for (const e of rawSpans) dedupSpans.push({ e, whoIds: [e.ownerId] })
                  }
                  const isLeaderTrip = (cat: string, whoIds: string[]) => cat === 'trip' && whoIds.some((id) => leaderIds.has(id))
                  dedupSpans.sort((a, b) =>
                    Number(isLeaderTrip(b.e.category, b.whoIds)) - Number(isLeaderTrip(a.e.category, a.whoIds))
                    || a.e.date.localeCompare(b.e.date)
                    || b.e.endDate!.localeCompare(a.e.endDate!),
                  )
                  type MBar = { e: typeof evs[number]; whoIds: string[]; from: number; to: number; lane: number }
                  const laneBusy: [number, number][][] = []
                  const weekBars: MBar[] = []
                  for (const s of dedupSpans) {
                    const from = week.findIndex((x) => !!x && x >= s.e.date)
                    let to = -1
                    week.forEach((x, idx) => { if (x && x <= s.e.endDate!) to = idx })
                    if (from < 0 || to < from) continue
                    let lane = laneBusy.findIndex((iv) => iv.every(([a, b]) => b < from || a > to))
                    if (lane < 0) { lane = laneBusy.length; laneBusy.push([[from, to]]) }
                    else laneBusy[lane].push([from, to])
                    if (lane < 2) weekBars.push({ ...s, from, to, lane })
                  }
                  const spanBaseIds = new Set(weekBars.map((b) => b.e.id))

                  return week.map((d, di) => {
                    if (!d) return <span key={`x${wi}-${di}`} className="mcal-d empty" />
                    const rawOcc = occurrencesOn(evs, d)
                    const occ = who === 'all' ? dedupeTeamOccurrences(rawOcc, ids) : rawOcc.map((o) => ({ occ: o, whoIds: [o.ownerId] }))
                    const dayBars = weekBars.filter((b) => b.from <= di && di <= b.to)
                    const dayLanes = dayBars.reduce((a, b) => Math.max(a, b.lane + 1), 0)
                    const mainOcc = occ
                      .filter(({ occ: o }) => o.category !== 'leave' && o.category !== 'halfday' && !spanBaseIds.has(o.baseId))
                      .sort((a, b) => Number(isLeaderTrip(b.occ.category, b.whoIds)) - Number(isLeaderTrip(a.occ.category, a.whoIds)))
                    const leaveOcc = occ.filter(({ occ: o }) => o.category === 'leave' || o.category === 'halfday')
                    const mainRoom = Math.max(0, (leaveOcc.length ? 1 : 2) - dayLanes)
                    const rest = Math.max(0, mainOcc.length - mainRoom) + Math.max(0, leaveOcc.length - 1)
                    return (
                      <button
                        key={d}
                        className={'mcal-d' + (di === 0 || holidayName(d) ? ' red' : di === 6 ? ' blue' : '') + (d === pick ? ' sel' : '')}
                        onClick={() => setPick(pick === d ? null : d)}
                        aria-label={fmtMonthDay(d)}
                      >
                        <span className={'n' + (d === today ? ' today' : '')}>{parse(d).getDate()}</span>
                        {Array.from({ length: dayLanes }, (_, lane) => {
                          const b = dayBars.find((x) => x.lane === lane)
                          if (!b || b.from !== di) return <span key={'b' + lane} className="mcal-bar-slot empty" />
                          const spanN = b.to - b.from + 1
                          const cutL = b.e.date < d
                          const cutR = b.e.endDate! > (week[b.to] ?? d)
                          return (
                            <span key={'b' + lane} className="mcal-bar-slot">
                              <i
                                className={'mcal-bar' + (cutL ? '' : ' s') + (cutR ? '' : ' e')}
                                data-cat={b.e.category}
                                style={{
                                  width: `calc(${spanN} * 100% + ${((spanN - 1) * 0.2).toFixed(2)}rem)`,
                                  ...(b.e.extColor ? ({ ['--cc' as string]: b.e.extColor } as CSSProperties) : {}),
                                }}
                              >
                                {isLeaderTrip(b.e.category, b.whoIds) && <span className="mo-leader-star" aria-label={t('팀장')}>★</span>}
                                {b.e.title}
                              </i>
                            </span>
                          )
                        })}
                        {mainOcc.slice(0, mainRoom).map(({ occ: o, whoIds }) => (
                          <i
                            key={o.id}
                            className="mcal-chip"
                            data-cat={o.category}
                            style={o.extColor ? ({ ['--cc' as string]: o.extColor } as CSSProperties) : undefined}
                          >
                            {o.category === 'trip' && whoIds.some((id) => leaderIds.has(id)) && <span className="mo-leader-star" aria-label={t('팀장')}>★</span>}
                            {o.title}
                          </i>
                        ))}
                        {rest > 0 && <i className="mcal-more">+{rest}</i>}
                        {leaveOcc.length > 0 && (
                          <span className="mcal-leave-bottom">
                            {leaveOcc.slice(0, 1).map(({ occ: o }) => (
                              <i key={o.id} className="mcal-chip" data-cat={o.category}>{o.title}</i>
                            ))}
                          </span>
                        )}
                      </button>
                    )
                  })
                })}
              </div>
            </section>
          )
        })}
      </div>

      {/* 날짜를 누르면: 아래에서 그날 일정이 올라온다 */}
      {pick && (
        <>
          <div className="mcal-sheet" role="dialog" aria-label={fmtMonthDay(pick)}>
            <button className="mcal-grab" onClick={() => setPick(null)} aria-label={t('닫기')} />
            <div className="mcal-sheet-head" key={'h' + pick}>
              <b>{fmtMonthDay(pick)}{!solo && who !== 'all' && !mine ? ` · ${userOf(who).name}` : ''}{holidayName(pick) ? ` · ${holidayLabel(pick)}` : ''}</b>
              <div className="mcal-sheet-acts">
                <button className="mcal-goweek" onClick={() => toWeek(pick)}>{t('주간표')}<Icon name="chevR" size={14} /></button>
                {canAdd && (
                  <button
                    className="mcal-add"
                    onClick={() => openModal({ type: 'event', date: pick, ownerId: who !== 'all' && !mine && canManage(who) ? who : undefined })}
                    aria-label={t('일정 추가')}
                  >
                    <Icon name="plus" size={13} />{t('추가')}
                  </button>
                )}
              </div>
            </div>
            {list.length === 0 ? (
              <p className="m-none mcal-fade" key={'n' + pick}>{t('일정 없음')}</p>
            ) : (
              <ul className="mo-list mcal-fade" key={'l' + pick}>
                {list.map(({ occ: o, whoIds }) => (
                  <li key={o.id}>
                    <button className="m-item" data-cat={o.category} style={o.extColor ? ({ ['--cc' as string]: o.extColor } as CSSProperties) : undefined} onClick={() => openModal({ type: 'detail', occ: o })}>
                      {isMultiDay(o) ? <span className="m-time allday-time">{t('종일')}</span> : <span className="m-time">{o.start}<small>{o.end}</small></span>}
                      <span className="m-main"><b>{o.title}</b>{o.place && <small>{o.place}</small>}</span>
                      {who === 'all'
                        ? <span className="mcal-owner">{whoSummary(whoIds, nameOf)}</span>
                        : <span className="cat-tag" data-cat={o.category}>{t(CATEGORY_LABEL[o.category])}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  )
}
