import { useEffect, useRef, useState, type RefObject } from 'react'
import { useStore } from '../lib/store'
import { inRowOf, inviteOf } from '../lib/attend'
import { useUI } from '../lib/ui'
import { isMultiDay, occurrencesOn, spanLabel } from '../lib/events'
import { addDays, dowLabel, holidayLabel, holidayName, isoWeek, mondayOf, parse, todayStr, weekDays, weekendVisible, weekPill } from '../lib/date'
import { getLang, t } from '../lib/i18n'
import { CATEGORY_LABEL, isAbsence, type ChangeRequest, type Member, type Occurrence } from '../lib/types'
import { MobileMenu, useMenuBadge } from './MobileMenu'
import { DayAgenda, Todos } from './PersonalPanel'
import { MemoTab } from './Memo'
import { Modals } from './Modals'
import { NoticeToasts } from './NoticeToasts'
import { TipLayer } from './Meeting'
import { ChatPanel } from './Chat'
import { Reminders } from './Reminders'
import { Avatar, Icon } from './ui'
import { AbsencePill } from './AbsencePill'
import { dayOff, KIND_LABEL, leaveName, OFF_CATS, offHides, waitingOn } from '../lib/absence'
import { SearchSheet } from './Search'
import { DayDropStrip, GestureRow, Toast, useEventActions } from './DayDrop'
import { MobileMonth } from './MobileMonth'
import { dayDragActive, useDayDrag } from '../lib/dayDrag'

type Tab = 'team' | 'me' | 'todo' | 'memo' | 'chat'

/** 좁은 화면용 레이아웃: 하단 탭 + 요일 탭 중심의 팀 일정 */

export function MobileMain() {
  const [tab, setTab] = useState<Tab>('team')
  // 내 일정 ⇄ 할 일 은 탭 하나: 마지막으로 본 쪽을 기억한다
  const [plan, setPlan] = useState<'me' | 'todo'>('me')
  useEffect(() => { if (tab === 'me' || tab === 'todo') setPlan(tab) }, [tab])
  const [menu, setMenu] = useState(false)
  const menuBadge = useMenuBadge()
  const [pressTab, setPressTab] = useState<Tab | null>(null)
  const { toast, setChatOpen, chatOpen } = useUI()
  const { db, me, chatUnread: teamUnread, chatMentions, dmUnread, solo, refresh, tableMembers } = useStore()
  const bodyRef = useRef<HTMLDivElement>(null)
  // 팀 대화 + 1:1 대화 안 읽은 수
  const chatUnread = teamUnread + dmUnread
  // 대화 탭을 보고 있으면 '대화창 열림'으로 본다 (호출 팝업을 띄우지 않음)
  useEffect(() => {
    setChatOpen(tab === 'chat')
  }, [tab, setChatOpen])
  // 팀원 메뉴에서 "1:1 대화"를 누르면 대화 탭으로
  useEffect(() => {
    if (chatOpen) setTab('chat')
  }, [chatOpen])
  // 검색 결과를 누르면 그 탭으로
  useEffect(() => {
    const h = (e: Event) => setTab((e as CustomEvent<Tab>).detail)
    window.addEventListener('wk:mtab', h)
    return () => window.removeEventListener('wk:mtab', h)
  }, [])
  const { selected, setSelected, searchOpen } = useUI()
  const carry = me?.todoCarry !== false
  const left = db.todos.filter((t) => t.ownerId === me?.id && !t.done && (carry ? t.date <= selected : t.date === selected)).length

  // 팀 탭: 주간표 ↔ 월간표 (팀 탭을 한 번 더 누르면 바뀐다)
  const [teamMode, setTeamMode] = useState<'week' | 'month'>('week')
  const [flip, setFlip] = useState(0) // 바뀔 때마다 늘려서 등장 효과를 다시 건다
  // 월간표에서 옆으로 밀면 바뀌는 사람: 팀 전체 · 나 · 팀원 … (처음은 항상 "나")
  const order = solo ? [me?.id ?? ''] : ['all', ...tableMembers.filter((x) => x.userId === me?.id).map((x) => x.userId), ...tableMembers.filter((x) => x.userId !== me?.id).map((x) => x.userId)]
  const [who, setWho] = useState<{ id: string; dir: 1 | -1 | 0 }>({ id: me?.id ?? 'all', dir: 0 })
  const toMonth = () => { setWho({ id: me?.id ?? 'all', dir: 0 }); setTeamMode('month'); setFlip((n) => n + 1); seeTip() }
  const toWeek = (d?: string) => { if (d) setSelected(d); setTeamMode('week'); setFlip((n) => n + 1) }
  // 처음 한 번만: "한 번 더 누르면 월간으로" 말풍선
  const [tip, setTip] = useState(false)
  const seeTip = () => { setTip(false); try { localStorage.setItem('wk-tip-team-month', '1') } catch { /* 저장 못 해도 괜찮음 */ } }
  useEffect(() => {
    if (tab !== 'team' || teamMode !== 'week' || !me || me.tutorialSeen === false) return
    let seen = true
    try { seen = localStorage.getItem('wk-tip-team-month') === '1' } catch { /* 무시 */ }
    if (seen) return
    const a = setTimeout(() => setTip(true), 800)
    return () => clearTimeout(a)
  }, [tab, teamMode, me])
  useEffect(() => {
    if (!tip) return
    const a = setTimeout(seeTip, 7000)
    return () => clearTimeout(a)
  }, [tip])

  // 옆으로 밀기: 팀 주간표는 평일만 (금 다음은 다음 주 월), 나머지는 하루씩 / 월간표는 한 달씩
  const swipeDay = (dir: 1 | -1) => {
    if (tab === 'team' && teamMode === 'month') {
      const i = order.indexOf(who.id)
      const next = order[i + dir]
      if (next) setWho({ id: next, dir })
      return
    }
    if (tab !== 'team') { setSelected(addDays(selected, dir)); return }
    let d = addDays(selected, dir)
    while (!weekendVisible() && (parse(d).getDay() === 0 || parse(d).getDay() === 6)) d = addDays(d, dir)
    setSelected(d)
  }
  // 월간표 양 끝(팀 전체 / 마지막 팀원)에서는 더 넘어가지 않고 제자리로
  const canGo = (dir: 1 | -1) => !(tab === 'team' && teamMode === 'month' && !order[order.indexOf(who.id) + dir])
  const ptr = useGestures(bodyRef, { pull: tab !== 'chat', swipe: tab !== 'chat', refresh, onSwipe: swipeDay, canGo })

  return (
    <div className="m-app">
      {/* 위쪽 제목 줄은 없다 (아이콘은 ⚙ 탭으로). 시계 자리만 불투명하게 덮어 iOS 홈 화면 앱의 흐림을 막는다 */}
      <div className="m-statusbar" aria-hidden />
      <div className="m-body" ref={bodyRef}>
        {/* 아래로 당겨 새로고침 (대화 탭 제외) */}
        <div className={'m-ptr' + (ptr.busy ? ' busy' : '')} style={{ height: ptr.dist, opacity: Math.min(1, ptr.dist / PTR_GO) }} role="status" aria-label={ptr.busy ? t('새로고침 중') : undefined}>
          <span className="m-ptr-ico" style={{ transform: ptr.busy ? undefined : `rotate(${ptr.dist * 4}deg)` }}><Icon name="refresh" size={18} /></span>
        </div>
        {tab === 'team' && (
          <div key={flip} className={'m-team-wrap' + (flip ? (teamMode === 'month' ? ' to-month' : ' to-week') : '')}>
            {teamMode === 'month' ? <MobileMonth who={who.id} dir={who.dir} toWeek={toWeek} /> : <MobileTeam />}
          </div>
        )}
        {tab === 'me' && <DayAgenda />}
        {tab === 'todo' && <Todos />}
        {tab === 'memo' && <MemoTab />}
        {tab === 'chat' && <ChatPanel />}
      </div>
      {tab !== 'chat' && <Fab goTab={setTab} />}
      {tip && tab === 'team' && (
        <button className={'m-tab-tip' + (solo ? '' : ' five')} onClick={seeTip}>
          {t('한 번 더 누르면 월간으로 볼 수 있어요')}
        </button>
      )}
      {/* 탭: 팀 · 내 일정⇄할 일 · 메모 · 대화 · ⚙ (혼자 쓸 때는 대화 없음) */}
      <nav className={'m-tabs' + (solo ? '' : ' five')} aria-label={t('화면 전환')}>
        {([
          ['team', teamMode === 'month' ? (solo ? '월간표' : '팀 월간표') : solo ? '주간표' : '팀 주간표', teamMode === 'month' ? 'grid' : 'cal'],
          [plan, plan === 'me' ? '내 일정' : '할 일', plan === 'me' ? 'person' : 'list'],
          ['memo', '메모', 'note'],
          ['chat', '대화', 'chat'],
        ] as const).filter(([k]) => !(solo && k === 'chat')).map(([k, label, icon]) => (
          <button
            key={k === 'todo' ? 'me' : k} className={'m-tab' + (tab === k ? ' on' : '') + (pressTab === k ? ' pressing' : '')} aria-current={tab === k}
            // 보고 있는 탭을 한 번 더 누르면: 팀 = 주간표 ↔ 월간표, 내 일정 ↔ 할 일
            onClick={() => {
              if (k === 'team' && tab === 'team') { if (teamMode === 'week') toMonth(); else toWeek() }
              else if ((k === 'me' || k === 'todo') && tab === k) { const n = k === 'me' ? 'todo' : 'me'; setPlan(n); setTab(n) }
              else setTab(k)
            }}
            // 누르는 동안 유리 방울 (아이폰은 :active 가 잘 안 먹어서 직접 표시)
            onPointerDown={() => setPressTab(k)} onPointerUp={() => setPressTab(null)} onPointerCancel={() => setPressTab(null)} onPointerLeave={() => setPressTab(null)}
          >
            <span className="m-tab-ico">
              <Icon name={icon} size={22} />
              {/* 지금 보고 있는 팀 탭: 한 번 더 누르면 바뀐다는 작은 표시 */}
              {(k === 'team' || k === 'me' || k === 'todo') && tab === k && <i className="m-tab-sw" aria-hidden><Icon name="swap" size={9} /></i>}
              {(k === 'me' || k === 'todo') && left > 0 && <b>{left}</b>}
              {k === 'chat' && chatUnread > 0 && <b className={chatMentions > 0 ? 'at' : ''}>{chatMentions > 0 ? '@' : ''}{chatUnread > 99 ? '99+' : chatUnread}</b>}
            </span>
            {t(label)}
          </button>
        ))}
        {/* ⚙: 검색·알림·팀 관리·부재 관리·설정 등 (예전 위쪽 아이콘들) */}
        <button className={'m-tab' + (menu ? ' on' : '')} onClick={() => setMenu((v) => !v)} aria-expanded={menu} aria-label={t('메뉴')}>
          <span className="m-tab-ico">
            <Icon name="gear" size={22} />
            {menuBadge > 0 && <b>{menuBadge > 99 ? '99+' : menuBadge}</b>}
          </span>
          {t('설정')}
        </button>
      </nav>
      {menu && <MobileMenu onClose={() => setMenu(false)} />}
      {searchOpen && <SearchSheet />}
      <Modals />
      {toast && <Toast />}
      <DayDropStrip />
      <NoticeToasts />
      <TipLayer />
      <Reminders />
    </div>
  )
}

function MobileTeam() {
  const { db, me, myMember, tableMembers, userOf, solo, myTeams, online, absences } = useStore()
  const { selected, setSelected, openModal } = useUI()
  const act = useEventActions()
  const days = weekDays(selected)
  const today = todayStr()
  const day = days.includes(selected) ? selected : days[0]
  // 일정을 끌어 다른 주로 넘기는 중이면 위의 주간 달력이 그 주를 보여 준다 (아래 목록은 그대로)
  const dd = useDayDrag()
  const preview = dd.active && !!dd.week
  const mon = preview ? dd.week! : mondayOf(selected)
  const cardDays = preview ? weekDays(dd.week!) : days
  const a = parse(mon)
  const b = parse(addDays(mon, weekendVisible() ? 6 : 4))
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const label = getLang() === 'en'
    ? `${MON[a.getMonth()]} ${a.getDate()} – ${a.getMonth() === b.getMonth() ? '' : MON[b.getMonth()] + ' '}${b.getDate()}`
    : `${a.getMonth() + 1}. ${a.getDate()}.(월) – ${b.getMonth() + 1}. ${b.getDate()}.(금)`

  // 혼자 쓸 때는 내 일정을 모두 보여 준다
  // 회의에 초대됐거나 내가 만든 회의는 "나만 보기"여도 참석자 카드에 보인다
  const shared = solo ? db.events : db.events.filter((e) => e.shared || (!!e.attendees?.length && inRowOf(e, me?.id)))
  const waiting = myTeams.find((x) => x.role === 'pending')
  const myPending: ChangeRequest[] = db.requests.filter(
    (r) => r.status === 'pending' && (r.requesterId === me?.id || r.leaderId === me?.id),
  )
  const eventsOf = (userId: string, d: string): Occurrence[] =>
    occurrencesOn(shared.filter((e) => inRowOf(e, userId)), d)
  // 참석자 카드에서의 응답 표시
  const invClass = (o: Occurrence, rowUser: string) => {
    if (o.ownerId === rowUser) return ''
    const a = inviteOf(o, rowUser)
    return a?.status === 'pending' ? ' inv-wait' : a?.status === 'declined' ? ' inv-no' : ''
  }

  const clickable = (m: Member) =>
    m.userId === me?.id || (m.role === 'leader' && myMember?.role === 'member')
  const onAdd = (m: Member) => {
    if (m.userId === me?.id) openModal({ type: 'event', date: day })
    else openModal({ type: 'request', mode: 'add', date: day })
  }

  const absent = day
    ? tableMembers.flatMap((m) => {
        const o = eventsOf(m.userId, day).find((x) => isAbsence(x.category))
        return o ? [{ m, o }] : []
      })
    : []
  // 승인 대기 중인 휴가·출장 (점선)
  const waits = day && !solo ? tableMembers.flatMap((m) => absent.some((x) => x.m.userId === m.userId) ? [] : waitingOn(absences, m.userId, day)) : []

  return (
    <div className="m-team">
      <section className="m-week">
        <div className="m-week-head">
          <strong>{label}</strong>
          <span className="week-pill">{weekPill(isoWeek(mon))}</span>
          <span className="grow" />
          <button className="m-today" onClick={() => setSelected(todayStr())}>{t('오늘')}</button>
        </div>
        {cardDays.length === 0 ? (
          <div className="empty">{t('이번 주는 표시할 평일이 없어요.')}</div>
        ) : (
          <div className="m-week-row">
            <button className={'m-wk-arrow' + (dd.active && dd.over === 'prev' ? ' dd-over' : '')} data-drop-day="prev" onClick={() => setSelected(addDays(selected, -7))} aria-label={t('이전 주')}><Icon name="chevL" size={18} /></button>
            <div className="m-days" role="tablist" aria-label={t('요일')}>
              {cardDays.map((d) => (
                <button
                  key={d}
                  role="tab"
                  aria-selected={d === day}
                  data-drop-day={d}
                  className={'m-day' + (d === day ? ' on' : '') + (d === today ? ' today' : '') + (holidayName(d) || parse(d).getDay() === 0 ? ' holiday' : '') + (parse(d).getDay() === 6 ? ' sat' : '') + (dd.active && dd.over === d ? ' dd-over' : '')}
                  onClick={() => setSelected(d)}
                >
                  <small>{dowLabel(d)}</small>
                  <strong>{parse(d).getDate()}</strong>
                </button>
              ))}
            </div>
            <button className={'m-wk-arrow' + (dd.active && dd.over === 'next' ? ' dd-over' : '')} data-drop-day="next" onClick={() => setSelected(addDays(selected, 7))} aria-label={t('다음 주')}><Icon name="chevR" size={18} /></button>
          </div>
        )}
      </section>

      {days.length > 0 && (
        <>
          <div className="m-scroll">
            {holidayName(day) && <div className="m-holiday">{holidayLabel(day)} · {t('휴일')}</div>}
            {!solo && <section className="m-absent">
              <h3>{t('부재자')}</h3>
              <div className="m-pills">
                {absent.length === 0 && waits.length === 0 && <span className="none">{t('없음')}</span>}
                {absent.map(({ m, o }) => (
                  <AbsencePill key={m.userId} name={userOf(m.userId).name} o={o} />
                ))}
                {waits.map((a) => (
                  <span key={a.id} className="pill abs-pill wait" data-cat={a.kind === 'trip' ? 'trip' : a.kind === 'am' || a.kind === 'pm' ? 'halfday' : 'leave'}>
                    {userOf(a.userId).name}<em>{a.kind === 'trip' ? t('출장') : t(KIND_LABEL[a.kind])} · {t('대기')}</em>
                  </span>
                ))}
              </div>
            </section>}

            {tableMembers.map((m) => {
              const u = userOf(m.userId)
              const mine = m.userId === me?.id
              const evs = eventsOf(m.userId, day)
              // 휴가·반차·출장: 이름 옆 표시 + 쉬는 동안 일정은 흐리게
              const off = solo ? null : dayOff(shared, m.userId, day)
              const wait = solo ? [] : waitingOn(absences, m.userId, day)
              const dim = (o: Occurrence) => !OFF_CATS.includes(o.category) && offHides(off, o)
              const reqs = myPending.filter((r) => r.type === 'add' && r.leaderId === m.userId && (r.payload.endDate && r.payload.endDate > r.payload.date ? r.payload.date <= day && day <= r.payload.endDate : r.payload.date === day))
              type Entry = { start: string; ev?: Occurrence; req?: ChangeRequest }
              const entries: Entry[] = [
                ...evs.map((ev) => ({ start: ev.start, ev })),
                ...reqs.map((req) => ({ start: req.payload.start, req })),
              ].sort((x, y) => x.start.localeCompare(y.start))
              return (
                <section key={m.userId} className={'m-card' + (mine ? ' mine' : '') + (off?.leave ? ' off-leave' : off?.half ? ' off-half' : '') + (off?.trip ? ' off-trip' : '')}>
                  <header>
                    {/* 이름을 누르면 팀원 메뉴 (월간 일정·1:1 대화·메일) */}
                    <button className={'m-who-btn' + (mine ? '' : ' who-btn')} onClick={(e) => {
                      if (mine) return
                      // 이름 오른쪽에 말풍선 메뉴 (꼬리가 이름 가운데를 가리킨다)
                      const r = e.currentTarget.getBoundingClientRect()
                      // 이름·직급 글자가 끝나는 자리 (칸 너비가 아니라 실제 글자 끝)
                      const who = e.currentTarget.querySelector('.m-who')
                      const rg = document.createRange()
                      if (who) rg.selectNodeContents(who)
                      const end = who ? rg.getBoundingClientRect().right : r.right
                      openModal({ type: 'member', userId: m.userId, x: end + 6, y: r.top + r.height / 2 - 30 })
                    }}>
                      <Avatar name={u.name} size={34} online={!solo && online.includes(m.userId)} />
                      <div className="m-who">
                        <strong>
                          {u.name}
                          {m.role === 'leader' && <span className="badge">{t('팀장')}</span>}
                          {mine && !solo && <span className="me-badge">{t('나')}</span>}
                        </strong>
                        {m.role !== 'leader' && !solo && <small>{m.title || t('직급 미지정')}</small>}
                      </div>
                    </button>
                    {(off || wait.length > 0) && (
                      <span className="off-tags m-off">
                        {off?.leave && <span className="off-tag leave">🌴 {leaveName(off.leave)}</span>}
                        {off?.half && <span className="off-tag half">{t(off.half.title)}</span>}
                        {off?.trip && <span className="off-tag trip">✈︎ {t('출장')}{off.trip.place ? ` · ${off.trip.place}` : ''}</span>}
                        {wait.map((a) => <span key={a.id} className="off-tag wait" data-kind={a.kind === 'trip' ? 'trip' : a.kind === 'am' || a.kind === 'pm' ? 'half' : 'leave'}>{a.kind === 'trip' ? t('출장') : t(KIND_LABEL[a.kind])} · {t('대기')}</span>)}
                      </span>
                    )}
                    {clickable(m) && (
                      <button className="m-add" onClick={() => onAdd(m)} aria-label={mine ? t('일정 추가') : t('팀장에게 일정 요청')}>
                        <Icon name="plus" size={14} /> {mine ? t('추가') : t('요청')}
                      </button>
                    )}
                  </header>
                  {entries.length === 0 ? (
                    <p className="m-none">{t('일정 없음')}</p>
                  ) : (
                    <ul>
                      {entries.map((en) =>
                        en.req ? (
                          <li key={en.req.id} className="m-item ghost" data-cat={en.req.payload.category ?? 'meeting'}>
                            {en.req.payload.endDate && en.req.payload.endDate > en.req.payload.date
                              ? <span className="m-time allday-time">{t('종일')}</span>
                              : <span className="m-time">{en.req.payload.start}<small>{en.req.payload.end}</small></span>}
                            <span className="m-main">
                              <b>{en.req.payload.title}</b>
                              {en.req.payload.place && <small>{en.req.payload.place}</small>}
                            </span>
                            <span className="wait-tag">{t('대기')}</span>
                          </li>
                        ) : (
                          <li key={en.ev!.id + en.ev!.date}>
                            {/* 내 일정: 왼쪽으로 밀면 삭제, 길게 눌러 끌면 다른 날로 */}
                            <GestureRow
                              onDelete={mine && en.ev!.ownerId === m.userId ? () => act.removeEvent(en.ev!.baseId) : undefined}
                              drag={mine && en.ev!.ownerId === m.userId ? { label: en.ev!.title, onDrop: (to) => act.moveEvent(en.ev!.baseId, day, to) } : undefined}
                            >
                            <button className={'m-item' + invClass(en.ev!, m.userId) + (dim(en.ev!) ? ' off-dim' : '')} data-cat={en.ev!.category} data-base={en.ev!.baseId} onClick={() => openModal({ type: 'detail', occ: en.ev! })}>
                              {isMultiDay(en.ev!)
                                ? <span className="m-time allday-time">{t('종일')}</span>
                                : <span className="m-time">{en.ev!.start}<small>{en.ev!.end}</small></span>}
                              <span className="m-main">
                                <b>{en.ev!.title}</b>
                                {isMultiDay(en.ev!)
                                  ? <small>{spanLabel(en.ev!)}{en.ev!.place ? ` · ${en.ev!.place}` : ''}</small>
                                  : en.ev!.place && <small>{en.ev!.place}</small>}
                              </span>
                              {invClass(en.ev!, m.userId) === ' inv-wait'
                                ? <span className="wait-tag inv">{t('응답 대기')}</span>
                                : <span className="cat-tag" data-cat={en.ev!.category}>{t(CATEGORY_LABEL[en.ev!.category])}</span>}
                            </button>
                            </GestureRow>
                          </li>
                        ),
                      )}
                    </ul>
                  )}
                </section>
              )
            })}
            {/* 혼자 쓰는 중: 팀과 함께 쓰기 (승인 대기 중이면 그 팀 이름) */}
            {solo && (
              <button className="m-teamup" onClick={() => openModal({ type: 'teamup' })}>
                <span className="ico"><Icon name={waiting ? 'clock' : 'userPlus'} size={20} /></span>
                <span>
                  <b>{waiting ? t('{team} 승인 대기 중', { team: waiting.name }) : t('팀과 함께 쓰기')}</b>
                  <small>{waiting ? t('승인되면 팀 화면으로 바뀌어요') : t('팀을 만들거나 초대 코드로 참여해요')}</small>
                </span>
                <Icon name="chevR" size={16} />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

/** 당기는 거리가 이만큼 넘으면 놓았을 때 새로고침 */
const PTR_GO = 64
/** 옆으로 이만큼 넘게 밀면 날짜를 넘긴다 */
const SWIPE_GO = 60

/**
 * 휴대폰 손동작 (본문 영역)
 * - 아래로 당겨 새로고침: 안쪽 목록이 맨 위일 때만
 * - 옆으로 밀어 날짜 넘기기: 왼쪽 = 다음 날, 오른쪽 = 이전 날
 * 처음 움직인 방향으로 둘 중 하나만 정한다. 입력 중·끌어 옮기는 중·가로 스크롤 영역에서는 동작하지 않음.
 * touchmove 를 막아야(passive: false) 화면 전체가 같이 끌려가지 않는다.
 */
function useGestures(ref: RefObject<HTMLDivElement | null>, o: { pull: boolean; swipe: boolean; refresh: () => Promise<void>; onSwipe: (dir: 1 | -1) => void; canGo?: (dir: 1 | -1) => boolean }) {
  const [st, setSt] = useState({ dist: 0, busy: false })
  const busyRef = useRef(false)
  const opt = useRef(o)
  opt.current = o
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let x0 = 0, y0 = 0, dist = 0, dx = 0, t0 = 0
    // 옆으로 밀 때 움직일 부분: 날짜 줄은 두고 아래 목록만 (없으면 본문 전체)
    let pane: HTMLElement = el
    let mode: 'none' | 'wait' | 'pull' | 'swipe' = 'none'
    let canPull = false, canSwipe = false
    // 지금 글을 쓰는 중인 칸 (커서가 있는 입력칸·메모장). 읽기만 하는 메모장 위에서는 밀어도 된다
    const typing = (n: HTMLElement) => {
      const a = document.activeElement as HTMLElement | null
      const field = n.isContentEditable || n.tagName === 'TEXTAREA' || n.tagName === 'INPUT' || n.tagName === 'SELECT'
      return field && !!a && a !== document.body && (a === n || n.contains(a))
    }
    const scan = (target: EventTarget | null) => {
      let top = true, side = true
      for (let n = target as HTMLElement | null; n && n !== el; n = n.parentElement) {
        if (typing(n)) return { top: false, side: false }
        if (n.scrollTop > 0) top = false
        // 할 일 줄은 옆으로 밀면 삭제 버튼이 나오므로 그쪽에 양보
        if (n.classList.contains('swipe-row')) side = false
        // 가로로 스크롤되는 영역(요일 칩 등) 안에서는 밀기를 양보
        if (n.scrollWidth > n.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(n).overflowX)) side = false
      }
      return { top, side }
    }
    const paint = (x: number, op: number, ms = 0) => {
      pane.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2,.8,.2,1), opacity ${ms}ms ease-out` : 'none'
      pane.style.transform = x ? `translateX(${x}px)` : ''
      pane.style.opacity = op < 1 ? String(op) : ''
    }
    const reset = () => { pane.style.transition = ''; pane.style.transform = ''; pane.style.opacity = '' }
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const start = (e: TouchEvent) => {
      mode = 'none'
      if (busyRef.current || e.touches.length !== 1 || dayDragActive()) return
      const { top, side } = scan(e.target)
      canPull = opt.current.pull && top
      canSwipe = opt.current.swipe && side
      if (!canPull && !canSwipe) return
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dist = 0; dx = 0; t0 = performance.now()
      pane = el.querySelector<HTMLElement>('.m-scroll, .panel-scroll, .memo-content') ?? el
      mode = 'wait'
    }
    const move = (e: TouchEvent) => {
      if (mode === 'none') return
      // 일정을 끌어 다른 날로 옮기는 중이거나, 내 일정 타임라인에서 새 일정을 만들거나 일정을 끄는 중이면 새로고침·넘기기를 하지 않는다
      if (dayDragActive() || el.querySelector('.timeline.making, .timeline.dragging, .mp-tree.dragging')) { mode = 'none'; reset(); setSt({ dist: 0, busy: false }); return }
      const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0
      if (mode === 'wait') {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
        // 처음 움직인 방향으로 정한다
        if (canSwipe && Math.abs(mx) > Math.abs(my) * 1.3) mode = 'swipe'
        else if (canPull && my > 0 && Math.abs(my) > Math.abs(mx)) mode = 'pull'
        else { mode = 'none'; return }
      }
      e.preventDefault()
      if (mode === 'pull') {
        dist = Math.min(110, Math.max(0, my) * 0.5) // 당길수록 덜 따라오게
        setSt({ dist, busy: false })
      } else {
        // 손가락을 그대로 따라간다
        dx = mx
        paint(dx, 1 - Math.min(0.35, Math.abs(dx) / el.clientWidth / 2))
      }
    }
    const end = async () => {
      const m = mode
      mode = 'none'
      if (m === 'swipe') {
        const w = el.clientWidth
        const fast = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, performance.now() - t0) > 0.45 // 휙 튕기기
        const dir: 1 | -1 = dx < 0 ? 1 : -1
        // 짧게 밀었거나 더 넘어갈 곳이 없으면 제자리로
        if ((Math.abs(dx) < SWIPE_GO && !fast) || opt.current.canGo?.(dir) === false) { paint(0, 1, 220); await wait(230); reset(); return }
        busyRef.current = true
        // ① 지금 목록이 민 방향으로 빠져나가고
        paint(-dir * w, 0.2, 170)
        await wait(170)
        // ② 날짜를 바꾼 뒤, 새 목록이 반대쪽에서 들어온다
        opt.current.onSwipe(dir)
        paint(dir * w * 0.45, 0.2)
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        paint(0, 1, 260)
        await wait(270)
        reset()
        busyRef.current = false
        return
      }
      if (m !== 'pull') return
      if (dist < PTR_GO) { setSt({ dist: 0, busy: false }); return }
      busyRef.current = true
      setSt({ dist: 48, busy: true })
      await Promise.all([opt.current.refresh().catch(() => {}), new Promise((r) => setTimeout(r, 600))])
      busyRef.current = false
      setSt({ dist: 0, busy: false })
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [ref])
  return st
}

/** 오른쪽 아래 ＋ : 일정·할 일·메모·휴가 신청을 어느 탭에서나 바로 */
function Fab({ goTab }: { goTab: (t: Tab) => void }) {
  const [open, setOpen] = useState(false)
  const [pressing, setPressing] = useState(false)
  const { openModal, selected } = useUI()
  const { solo, myMember } = useStore()
  const focusSoon = (sel: string) => setTimeout(() => document.querySelector<HTMLElement>(sel)?.focus(), 250)
  const items: [string, string, string, () => void][] = [
    ['일정 추가', 'cal', '#007aff', () => openModal({ type: 'event', date: selected })],
    ['할 일 추가', 'check', '#34c759', () => { goTab('todo'); focusSoon('[data-todo-input]') }],
    ['메모 쓰기', 'note', '#ff9f0a', () => { goTab('memo'); focusSoon('.m-body .ProseMirror, .m-body [contenteditable="true"]') }],
    ...(!solo && myMember && myMember.role !== 'pending' ? [['휴가·출장 신청', 'suitcase', '#ff3b30', () => openModal({ type: 'absence' })] as [string, string, string, () => void]] : []),
  ]
  return (
    <>
      {open && <div className="m-fab-scrim" onClick={() => setOpen(false)} />}
      {open && (
        <div className="m-fab-menu" role="menu">
          {items.map(([label, icon, color, run]) => (
            <button key={label} role="menuitem" onClick={() => { setOpen(false); run() }}>
              <span className="m-fab-ic" style={{ background: color }}><Icon name={icon} size={16} /></span>{t(label)}
            </button>
          ))}
        </div>
      )}
      <button
        className={'m-fab' + (open ? ' open' : '') + (pressing ? ' pressing' : '')}
        // 아이폰은 :active 가 잘 안 먹어서 누르는 동안 직접 표시
        onPointerDown={() => setPressing(true)} onPointerUp={() => setPressing(false)} onPointerCancel={() => setPressing(false)} onPointerLeave={() => setPressing(false)}
        onClick={() => setOpen((v) => !v)} aria-label={open ? t('닫기') : t('추가')} aria-expanded={open}
      >
        <Icon name="plus" size={26} />
      </button>
    </>
  )
}
