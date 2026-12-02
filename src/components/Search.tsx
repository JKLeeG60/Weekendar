import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { t, getLang } from '../lib/i18n'
import { addDays, dowLabel, parse, todayStr } from '../lib/date'
import { occurrencesOn } from '../lib/events'
import type { EventItem, Message, Occurrence } from '../lib/types'
import { Avatar, Icon } from './ui'
import { flashTarget, highlightText } from '../lib/findMark'

type Kind = 'person' | 'event' | 'todo' | 'memo' | 'chat'
type Row =
  | { kind: 'person'; key: string; date: string; userId: string; name: string; sub: string; hit: string }
  | { kind: 'event'; key: string; date: string; occ: Occurrence; owner: string }
  | { kind: 'todo'; key: string; date: string; text: string; done: boolean }
  | { kind: 'memo'; key: string; date: string; snip: string }
  | { kind: 'chat'; key: string; date: string; m: Message; who: string; where: string }

const SECTIONS: { kind: Kind; label: string }[] = [
  { kind: 'person', label: '사람' },
  { kind: 'event', label: '일정' },
  { kind: 'todo', label: '할 일' },
  { kind: 'memo', label: '메모' },
  { kind: 'chat', label: '채팅' },
]
/** 전체 보기에서 칸마다 처음 보여 줄 개수 */
const FIRST = 3

/** "'26. 11. 23.(월)" (영어: "Mon, Nov 23 '26") */
function shortDate(s: string) {
  const d = parse(s)
  const yy = String(d.getFullYear()).slice(2)
  if (getLang() === 'en') return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} '${yy}`
  return `'${yy}. ${d.getMonth() + 1}. ${d.getDate()}.(${dowLabel(s)})`
}

const dateOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 반복 일정은 가장 최근에 있었던 날(오늘 포함)을, 아직 시작 전이면 첫날을 보여 준다 */
function pickOcc(e: EventItem, today: string): Occurrence {
  if (e.repeat !== 'none' && e.date < today) {
    const last = e.until && e.until < today ? e.until : today
    for (let i = 0, d = last; i < 400 && d >= e.date; i++, d = addDays(d, -1)) {
      const o = occurrencesOn([e], d)[0]
      if (o) return o
    }
  }
  return { ...e, baseId: e.id }
}

/** 마크다운 메모 → 찾은 글자 둘레만 짧게 */
function snippet(md: string, q: string) {
  const plain = md.replace(/\[\[(\d{4}-\d{2}-\d{2})\]\]/g, '$1').replace(/[#>*_`~[\]|-]+/g, ' ').replace(/\s+/g, ' ').trim()
  const i = plain.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return plain.slice(0, 60)
  const from = Math.max(0, i - 16)
  return (from > 0 ? '…' : '') + plain.slice(from, i + q.length + 44) + (i + q.length + 44 < plain.length ? '…' : '')
}

/** 찾은 글자만 파랗게 */
function Mark({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>
  const lower = text.toLowerCase(), k = q.toLowerCase()
  const out: React.ReactNode[] = []
  let at = 0
  for (let i = lower.indexOf(k); i >= 0; i = lower.indexOf(k, at)) {
    if (i > at) out.push(text.slice(at, i))
    out.push(<b key={i} className="sr-hl">{text.slice(i, i + k.length)}</b>)
    at = i + k.length
  }
  out.push(text.slice(at))
  return <>{out}</>
}

/** 위쪽 돋보기(⌘F, /)로 여는 검색 창 (휴대폰은 전체 화면): 일정·할 일·메모·채팅을 한 번에 찾는다 */
export function SearchSheet() {
  const { db, me, tableMembers, userOf, rooms, findMemos, findMessages, revealMessage } = useStore()
  const { openModal, setSearchOpen, setSelected, setMonthView, panelOpen, togglePanel, setChatOpen, setChatTab, setDmPeer, setChatJump, isMobile } = useUI()
  const [q, setQ] = useState('')
  const [tab, setTab] = useState<Kind | 'all'>('all')
  const [more, setMore] = useState<Kind | null>(null)
  const [cur, setCur] = useState(0)
  const [memos, setMemos] = useState<{ date: string; body: string }[]>([])
  const [msgs, setMsgs] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const s = q.trim()
  const close = () => setSearchOpen(false)

  useEffect(() => { inputRef.current?.focus() }, [])

  // 메모·채팅은 서버에서 찾으므로 입력이 잠깐 멈췄을 때 한 번만
  useEffect(() => {
    if (!s) { setMemos([]); setMsgs([]); setBusy(false); return }
    let alive = true
    setBusy(true)
    const tm = window.setTimeout(() => {
      Promise.all([findMemos(s), findMessages(s)]).then(([a, b]) => {
        if (!alive) return
        setMemos(a)
        setMsgs(b)
        setBusy(false)
      })
    }, 220)
    return () => { alive = false; window.clearTimeout(tm) }
  }, [s, findMemos, findMessages])

  const rows = useMemo(() => {
    const out: Record<Kind, Row[]> = { person: [], event: [], todo: [], memo: [], chat: [] }
    if (!s || !me) return out
    const k = s.toLowerCase()
    const today = todayStr()
    const team = new Set(tableMembers.map((x) => x.userId))
    // 사람: 같은 팀 사람의 이름 · 직급 · 전화번호 · 사무실 위치 (가입 대기 중인 사람은 뺀다)
    const digits = k.replace(/\D/g, '')
    out.person = tableMembers
      .filter((m) => m.role !== 'pending')
      .map((m) => {
        const u = userOf(m.userId)
        const role = m.role === 'leader' ? t('팀장') : m.title
        const fields = [u.name, role, u.officePhone ?? '', u.mobilePhone ?? '', u.officeLocation ?? '']
        const hit = fields.findIndex((v, i) => !!v && (v.toLowerCase().includes(k) || (i >= 2 && i <= 3 && digits.length >= 3 && v.replace(/\D/g, '').includes(digits))))
        // 이름 외에 찾아진 칸은 아래 줄에 함께 보여 준다 (전화번호 · 위치)
        const extra = hit > 0 ? [fields[hit]] : []
        return { m, u, hit, role, extra }
      })
      .filter((x) => x.hit >= 0)
      .sort((a, b) => (a.hit === 0 ? 0 : 1) - (b.hit === 0 ? 0 : 1))
      .map((x): Row => ({ kind: 'person', key: 'p' + x.m.userId, date: '', userId: x.m.userId, name: x.u.name, sub: [x.role, ...x.extra].filter(Boolean).join(' · '), hit: x.extra[0] ?? '' }))
    // 일정: 내 일정 전부 + 팀원이 팀에 공유한 일정
    out.event = db.events
      .filter((e) => (e.ownerId === me.id || (e.shared && team.has(e.ownerId))) && (e.title.toLowerCase().includes(k) || e.place.toLowerCase().includes(k)))
      .map((e) => {
        const occ = pickOcc(e, today)
        return { kind: 'event' as const, key: 'e' + e.id, date: occ.date, occ, owner: e.ownerId === me.id ? t('나') : userOf(e.ownerId).name }
      })
      // 모든 칸: 가장 최근 날짜가 위로 (같은 날이면 늦은 시각이 위로)
      .sort((a, b) => b.date.localeCompare(a.date) || b.occ.start.localeCompare(a.occ.start))
    // 할 일: 내 것만
    out.todo = db.todos
      .filter((x) => x.ownerId === me.id && x.text.toLowerCase().includes(k))
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((x) => ({ kind: 'todo' as const, key: 't' + x.id, date: x.date, text: x.text, done: x.done }))
    out.memo = memos.map((m) => ({ kind: 'memo' as const, key: 'm' + m.date, date: m.date, snip: snippet(m.body, s) }))
    out.chat = msgs.map((m) => {
      let where = t('팀 대화')
      if (m.toId) where = t('{name}님과의 대화', { name: userOf(m.authorId === me.id ? m.toId : m.authorId).name })
      else if (m.roomId) {
        const r = rooms.find((x) => x.id === m.roomId)
        where = r ? r.memberIds.filter((x) => x !== me.id).map((x) => userOf(x).name).join(', ') : t('대화방')
      }
      return { kind: 'chat' as const, key: 'c' + m.id, date: dateOf(m.createdAt), m, who: m.authorId === me.id ? t('나') : userOf(m.authorId).name, where }
    })
    return out
  }, [s, me, db.events, db.todos, tableMembers, userOf, memos, msgs, rooms])

  const total = SECTIONS.reduce((a, x) => a + rows[x.kind].length, 0)
  // 화면에 보이는 칸 (전체 보기에서는 칸마다 3개, '모두 보기'를 누른 칸은 다)
  const shown = SECTIONS.filter((x) => (tab === 'all' || tab === x.kind) && rows[x.kind].length > 0).map((x) => ({
    ...x,
    all: rows[x.kind].length,
    list: tab === 'all' && more !== x.kind ? rows[x.kind].slice(0, FIRST) : rows[x.kind],
  }))
  const flat = shown.flatMap((x) => x.list)

  useEffect(() => { setCur(0) }, [s, tab])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('.sr-row.sel')?.scrollIntoView({ block: 'nearest' })
  }, [cur])

  /** 휴대폰: 아래 탭 바꾸기 */
  const tabTo = (tab: 'team' | 'todo' | 'memo') => window.dispatchEvent(new CustomEvent('wk:mtab', { detail: tab }))

  /** 결과를 누르면 그 자리로 가서 깜빡여 보여 준다 */
  function go(r: Row) {
    if (r.kind === 'person') { openModal({ type: 'profile', userId: r.userId }); return }
    close()
    setMonthView(null)
    if (r.kind === 'event') {
      setSelected(r.date)
      if (isMobile) {
        tabTo('team')
        void flashTarget(`.m-item[data-base="${r.occ.baseId}"]`)
      } else {
        if (!panelOpen) togglePanel()
        // 팀 표에 있으면 팀 표에서, 나만 보기 일정이면 오른쪽 내 일정에서
        void flashTarget(`.chip[data-base="${r.occ.baseId}"][data-date="${r.date}"]`).then((ok) => { if (!ok) void flashTarget(`.panel-col [data-base="${r.occ.baseId}"]`) })
      }
    } else if (r.kind === 'todo') {
      setSelected(r.date)
      if (isMobile) tabTo('todo')
      else if (!panelOpen) togglePanel()
      void flashTarget(`[data-tid="${r.key.slice(1)}"]`)
    } else if (r.kind === 'memo') {
      setSelected(r.date)
      if (isMobile) tabTo('memo')
      else {
        if (!panelOpen) togglePanel()
        window.setTimeout(() => window.dispatchEvent(new Event('wk:memo-open')), 80)
      }
      highlightText('.ProseMirror', s)
    } else {
      const m = r.m
      if (m.toId) { setChatTab('dm'); setDmPeer(m.authorId === me?.id ? m.toId : m.authorId) }
      else if (m.roomId) { setChatTab('dm'); setDmPeer('room:' + m.roomId) }
      else setChatTab('team')
      setChatJump(m.id)
      setChatOpen(true)
      void revealMessage(m)
    }
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCur((c) => Math.min(c + 1, flat.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCur((c) => Math.max(c - 1, 0)) }
    else if (e.key === 'Enter' && flat[cur]) { e.preventDefault(); go(flat[cur]) }
  }

  let idx = -1
  return (
    <div className={'sr-wrap' + (isMobile ? ' mob' : '')} onKeyDown={onKey}>
      <div className="sr-dim" onClick={close} />
      <div className="sr" role="dialog" aria-modal="true" aria-label={t('검색')}>
        <div className="sr-top">
        <div className="sr-in">
          <Icon name="search" size={20} />
          {/* 한글 입력이 끊기지 않도록 입력은 그대로 두고, 찾기만 잠깐 늦춘다 */}
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('사람, 일정, 할 일, 메모, 채팅 검색')}
            aria-label={t('검색어')}
            spellCheck={false}
          />
          {q && <button className="sr-clear" onClick={() => { setQ(''); inputRef.current?.focus() }} aria-label={t('지우기')}><Icon name="x" size={12} /></button>}
          {isMobile ? null : <kbd className="sr-esc" onClick={close}>esc</kbd>}
        </div>
        {isMobile && <button className="sr-cancel" onClick={close}>{t('취소')}</button>}
        </div>
        {s && (
          <div className="sr-chips" role="tablist">
            <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>{t('전체')} {total}</button>
            {SECTIONS.map((x) => (
              <button key={x.kind} role="tab" aria-selected={tab === x.kind} className={tab === x.kind ? 'on' : ''} disabled={!rows[x.kind].length} onClick={() => setTab(x.kind)}>
                {t(x.label)} {rows[x.kind].length}
              </button>
            ))}
          </div>
        )}
        <div className="sr-body" ref={listRef}>
          {!s && <p className="sr-empty">{t('찾을 글자를 입력하세요')}</p>}
          {s && !total && <p className="sr-empty">{busy ? t('찾는 중…') : t('‘{q}’에 맞는 결과가 없어요', { q: s })}</p>}
          {shown.map((sec) => (
            <section key={sec.kind} className="sr-sec">
              <div className="sr-h">
                {t(sec.label)} <i>{sec.all}</i>
                {tab === 'all' && sec.all > FIRST && (
                  <button onClick={() => setMore(more === sec.kind ? null : sec.kind)}>{more === sec.kind ? t('접기') : t('모두 보기')}</button>
                )}
              </div>
              {isMobile ? (
                <div className="sr-card">
                  {sec.list.map((r) => (
                    <button key={r.key} className={'sr-mrow' + (r.kind === 'todo' && r.done ? ' dn' : '')} onClick={() => go(r)}>
                      {r.kind === 'person' && <Avatar uid={r.userId} name={r.name} size={28} />}
                      {r.kind === 'event' && <span className="sr-dot" data-cat={r.occ.category} />}
                      {r.kind === 'todo' && <span className={'sr-chk' + (r.done ? ' done' : '')} />}
                      {r.kind === 'chat' && <Avatar uid={r.m.authorId} name={userOf(r.m.authorId).name} size={28} />}
                      <span className="sr-mt">
                        <span className="sr-t">
                          {r.kind === 'person' && <Mark text={r.name} q={s} />}
                          {r.kind === 'event' && <Mark text={r.occ.title} q={s} />}
                          {r.kind === 'todo' && <Mark text={r.text} q={s} />}
                          {r.kind === 'memo' && <Mark text={r.snip} q={s} />}
                          {r.kind === 'chat' && <>“<Mark text={r.m.body} q={s} />”</>}
                        </span>
                        <small>
                          {r.kind === 'person' && r.sub}
                          {r.kind === 'event' && [shortDate(r.date), r.owner, r.occ.place, r.occ.repeat !== 'none' ? t('반복') : ''].filter(Boolean).join(' · ')}
                          {(r.kind === 'todo' || r.kind === 'memo') && shortDate(r.date)}
                          {r.kind === 'chat' && [r.who, r.where, shortDate(r.date)].join(' · ')}
                        </small>
                      </span>
                      <Icon name="chevR" size={14} />
                    </button>
                  ))}
                </div>
              ) : sec.list.map((r) => {
                idx++
                const i = idx
                return (
                  <button key={r.key} className={'sr-row' + (i === cur ? ' sel' : '') + (r.kind === 'todo' && r.done ? ' dn' : '')} onMouseMove={() => i !== cur && setCur(i)} onClick={() => go(r)}>
                    {r.kind === 'person' ? <span className="sr-d sr-av"><Avatar uid={r.userId} name={r.name} size={22} /></span> : <span className="sr-d">{shortDate(r.date)}</span>}
                    {r.kind === 'person' && <>
                      <span className="sr-t"><Mark text={r.name} q={s} /></span>
                      <span className="sr-m">{r.sub}</span>
                    </>}
                    {r.kind === 'event' && <>
                      <span className="sr-dot" data-cat={r.occ.category} />
                      <span className="sr-t"><Mark text={r.occ.title} q={s} />{r.occ.place && <small> · <Mark text={r.occ.place} q={s} /></small>}</span>
                      <span className="sr-m">{r.owner}{r.occ.repeat !== 'none' ? ' · ' + t('반복') : ''}</span>
                    </>}
                    {r.kind === 'todo' && <>
                      <span className={'sr-chk' + (r.done ? ' done' : '')} />
                      <span className="sr-t"><Mark text={r.text} q={s} /></span>
                    </>}
                    {r.kind === 'memo' && <span className="sr-t sr-soft"><Mark text={r.snip} q={s} /></span>}
                    {r.kind === 'chat' && <>
                      <span className="sr-t"><b className="sr-who">{r.who}</b>“<Mark text={r.m.body} q={s} />”</span>
                      <span className="sr-m">{r.where}</span>
                    </>}
                  </button>
                )
              })}
            </section>
          ))}
        </div>
        {!isMobile && <div className="sr-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd>{t('이동')}</span>
          <span><kbd>↵</kbd>{t('열기')}</span>
          <span><kbd>⌘F</kbd>{t('어디서나 검색')}</span>
        </div>}
      </div>
    </div>
  )
}
