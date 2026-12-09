import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { addDays, fmtHead, todayStr } from '../lib/date'
import { getLang, t } from '../lib/i18n'
import { memoPreview } from '../lib/memo'
import type { MemoStatus } from './MemoEditor'
import { MiniCalendar } from './MiniCalendar'
import { MemoCrumb, MemoTree, PageMenu, DayMenu, PageTop, type MemoSel } from './MemoPages'
import { Icon } from './ui'

/**
 * 날짜별 메모
 * - 데스크탑: 할 일 아래 "메모" 줄 → 누르면 오른쪽 칸 전체로 미끄러지듯 올라오고, 숨기기로 내려간다
 * - 휴대폰: 아래 "메모" 탭
 * - 날짜는 일정·할 일과 같은 날짜(selected)를 함께 쓴다
 * - 목록: 일일 메모(쓴 날만) + 내가 만든 메모(하위 메모 계층). 데스크탑은 창 왼쪽, 휴대폰은 [목록] 화면
 */

// 데스크탑 메모 창 왼쪽 목록을 펼쳐 둘지 (이 기기에 기억)
const SIDE_KEY = 'wk-memo-side'
const readSide = () => { try { return localStorage.getItem(SIDE_KEY) !== '0' } catch { return true } }

// 편집기는 무거워서 메모를 열 때만 불러온다
const MemoEditor = lazy(() => import('./MemoEditor'))

/** 일정·할 일과 같은 날짜를 움직이는 줄 (메모 창 머리에 쓴다) */
function MemoDateNav() {
  const { selected, setSelected } = useUI()
  const [cal, setCal] = useState(false)
  const today = todayStr()
  return (
    <div className="datenav memo-datenav">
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
  )
}

/** 메모 검색 (모든 날짜). #태그를 누르면 이 화면이 태그로 열린다 */
function MemoSearch({ initial, onPick, onClose }: { initial: string; onPick: (date: string) => void; onClose: () => void }) {
  const { findMemos } = useStore()
  const [q, setQ] = useState(initial)
  const [rows, setRows] = useState<{ date: string; snip: string }[] | null>(null)
  const inp = useRef<HTMLInputElement>(null)
  useEffect(() => { inp.current?.focus(); inp.current?.select() }, [])
  // 타자를 멈추고 0.25초 뒤에 찾는다
  useEffect(() => {
    const s = q.trim()
    if (!s) { setRows(null); return }
    let alive = true
    const h = window.setTimeout(async () => {
      const found = await findMemos(s)
      if (!alive) return
      // #태그는 글자 경계까지 맞는 것만 (#고객 이 #고객사 에 걸리지 않게)
      const tag = /^#[^\s#]+$/.test(s) ? new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}_\\-/])', 'u') : null
      setRows(found.filter((r) => !tag || tag.test(r.body)).map((r) => ({ date: r.date, snip: snippet(r.body, s) })))
    }, 250)
    return () => { alive = false; window.clearTimeout(h) }
  }, [q, findMemos])
  return (
    <div className="memo-search" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="ms-bar">
        <Icon name="search" size={16} />
        <input ref={inp} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('메모에서 찾기 (#태그도 돼요)')} aria-label={t('메모 검색')} />
        <button className="ms-close" onClick={onClose}>{t('닫기')}</button>
      </div>
      <div className="ms-list">
        {rows === null ? <p className="ms-empty">{t('모든 날짜의 메모에서 찾아요')}</p>
          : rows.length === 0 ? <p className="ms-empty">{t('찾는 메모가 없어요')}</p>
          : rows.map((r) => (
            <button key={r.date} className="ms-item" onClick={() => onPick(r.date)}>
              <b>{fmtHead(r.date)}</b>
              <span>{r.snip.split(/(\u0001[^\u0002]*\u0002)/).map((p, i) => p.startsWith('\u0001') ? <mark key={i}>{p.slice(1, -1)}</mark> : p)}</span>
            </button>
          ))}
      </div>
    </div>
  )
}

/** 찾은 글자 앞뒤 일부를 보여 준다 (찾은 부분은 \u0001…\u0002 로 감싸 표시) */
function snippet(body: string, q: string) {
  const plain = body.replace(/\[\[(\d{4}-\d{2}-\d{2})[^\]]*\]\]/g, '$1').replace(/^\s*(?:[-*+]\s(?:\[[ xX]\]\s)?|\d+\.\s|>\s?(?:\[![^\]]+\]\s?)?|#{1,6}\s)/gm, '').replace(/[*_~`=|]/g, '').replace(/\s+/g, ' ').trim()
  const i = plain.toLowerCase().indexOf(q.replace(/[\[\]]/g, '').toLowerCase())
  if (i < 0) return plain.slice(0, 80)
  const a = Math.max(0, i - 30), b = Math.min(plain.length, i + q.length + 50)
  return (a > 0 ? '…' : '') + plain.slice(a, i) + '\u0001' + plain.slice(i, i + q.length) + '\u0002' + plain.slice(i + q.length, b) + (b < plain.length ? '…' : '')
}

/** 저장 상태 한 줄 */
function StatusLine({ s, at }: { s: MemoStatus; at?: Date }) {
  const time = at ? at.toLocaleTimeString(getLang() === 'en' ? 'en-US' : 'ko-KR', { hour: 'numeric', minute: '2-digit' }) : ''
  const text =
    s === 'saving' ? t('저장 중…') :
    s === 'saved' ? t('자동 저장됨 · {time}', { time }) :
    s === 'error' ? t('저장하지 못했어요. 인터넷 연결을 확인해 주세요') :
    s === 'loading' ? t('불러오는 중…') : t('입력하면 자동으로 저장돼요')
  return <div className={'memo-status' + (s === 'error' ? ' err' : '')} role="status">{text}</div>
}

/** 데스크탑: 우측 패널 '메모' 탭 안에 바로 열리는 메모 화면 (왼쪽으로 목록 서랍 펼침 지원) */
export function MemoPane() {
  const { saveMemo, pages } = useStore()
  const { selected, setSelected } = useUI()
  const [search, setSearch] = useState<string | null>(null)
  const [status, setStatus] = useState<MemoStatus>('idle')
  const [at, setAt] = useState<Date>()
  const [sel, setSel] = useState<MemoSel>({ kind: 'day' })
  const [side, setSideState] = useState(readSide)
  const [full, setFull] = useState(false)
  const prevSideRef = useRef<boolean | null>(null)
  const [savedN, setSavedN] = useState(0)
  const [edN, setEdN] = useState(0)
  const [clearing, setClearing] = useState(false)
  const clearDay = async () => {
    setClearing(true)
    await new Promise((r) => setTimeout(r, 400))
    await saveMemo(selected, '')
    setEdN((n) => n + 1)
    setClearing(false)
    setSavedN((n) => n + 1)
  }
  const setSide = (v: boolean) => {
    setSideState(v)
    // 전체화면이 아닐 때만 좁은 패널의 접힘 설정을 저장
    if (!full) { try { localStorage.setItem(SIDE_KEY, v ? '1' : '0') } catch { /* 무시 */ } }
  }
  // 전체화면 진입 시 좌측 메모 목록을 자동으로 펼치고, 복귀 시 이전 접힘 상태를 복원
  const toggleFull = (next?: boolean) => {
    const target = next ?? !full
    if (target === full) return
    if (target) {
      prevSideRef.current = side
      setSideState(true)
      setFull(true)
    } else {
      setFull(false)
      if (prevSideRef.current !== null) {
        setSideState(prevSideRef.current)
        prevSideRef.current = null
      }
    }
  }
  const page = sel.kind === 'page' ? pages.find((p) => p.id === sel.id) : undefined
  useEffect(() => { if (sel.kind === 'page' && !page) setSel({ kind: 'day' }) }, [sel, page])
  // 전체화면일 때 Esc 로 원래 크기로 복귀
  useEffect(() => {
    if (!full) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]') && !e.defaultPrevented && search === null) toggleFull(false) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [full, search]) // eslint-disable-line react-hooks/exhaustive-deps
  // 검색 결과에서 일일 메모를 누르면 날짜 메모로 전환
  useEffect(() => {
    const h = () => setSel({ kind: 'day' })
    window.addEventListener('wk:memo-open', h)
    return () => window.removeEventListener('wk:memo-open', h)
  }, [])

  const toDay = (d: string) => { setSelected(d); setSel({ kind: 'day' }) }
  const toPage = (id: string, fresh?: boolean) => setSel({ kind: 'page', id, fresh })
  const onStatus = (s: MemoStatus, d?: Date) => { setStatus(s); if (d) setAt(d); if (s === 'saved') setSavedN((n) => n + 1) }

  return (
    <section className={'panel-half memo-pane' + (side ? ' side' : '') + (full ? ' full' : '')} aria-label={t('메모')}>
      {side && (
        <aside className="memo-side" aria-label={t('메모 목록')}>
          <div className="memo-side-top">
            <b>{t('메모')}</b>
            <button className="icon-btn" onClick={() => setSide(false)} aria-label={t('목록 접기')} title={t('목록 접기')}><Icon name="chevL" size={15} /></button>
          </div>
          <div className="memo-side-scroll">
            <MemoTree variant="side" sel={sel} day={selected} onDay={toDay} onPage={toPage} daysKey={savedN} />
          </div>
        </aside>
      )}
      <div className="memo-main">
        <div className="memo-head">
          {!side && <button className="icon-btn memo-sidebtn" onClick={() => setSide(true)} aria-label={t('메모 목록')} title={t('메모 목록')}><Icon name="panel" size={17} /></button>}
          {page ? (
            <>
              <MemoCrumb id={page.id} onPage={toPage} />
              <button
                className={'icon-btn memo-fullbtn' + (full ? ' on' : '')}
                onClick={() => toggleFull()}
                aria-label={full ? t('원래 크기로') : t('전체화면')}
                title={full ? t('원래 크기로 (Esc)') : t('전체화면')}
              >
                <Icon name={full ? 'shrink' : 'expand'} size={full ? 15 : 17} />
                {full && <span>{t('원래 크기로')}</span>}
              </button>
              <PageMenu id={page.id} onPage={toPage} onGone={() => setSel({ kind: 'day' })} onSearch={() => setSearch('')} />
            </>
          ) : (
            <>
              <span className="memo-day-label">{fmtHead(selected)}</span>
              <button
                className={'icon-btn memo-fullbtn day' + (full ? ' on' : '')}
                onClick={() => toggleFull()}
                aria-label={full ? t('원래 크기로') : t('전체화면')}
                title={full ? t('원래 크기로 (Esc)') : t('전체화면')}
              >
                <Icon name={full ? 'shrink' : 'expand'} size={full ? 15 : 17} />
                {full && <span>{t('원래 크기로')}</span>}
              </button>
              <DayMenu date={selected} onSearch={() => setSearch('')} onClear={clearDay} />
            </>
          )}
        </div>
        {page && sel.kind === 'page' && <PageTop id={page.id} fresh={sel.fresh} onPage={toPage} />}
        {!clearing && (
          <Suspense fallback={<div className="memo-loading">{t('불러오는 중…')}</div>}>
            <MemoEditor
              key={edN}
              date={page ? todayStr() : selected}
              pageId={page?.id}
              onStatus={onStatus}
              onOpenDate={toDay}
              onTag={(tag) => setSearch(tag)}
            />
          </Suspense>
        )}
        <StatusLine s={status} at={at} />
      </div>
      {search !== null && <MemoSearch key={search} initial={search} onPick={(d) => { toDay(d); setSearch(null) }} onClose={() => setSearch(null)} />}
    </section>
  )
}

/** 데스크탑: 할 일 아래 "메모" 줄 + 올라오는 메모 창 (왼쪽에 목록) */
export function MemoDock() {
  const { loadMemo, saveMemo, pages } = useStore()
  const { selected, setSelected } = useUI()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState<string | null>(null) // 열려 있으면 찾는 글자
  const [mounted, setMounted] = useState(false) // 내려가는 동안에도 편집기를 잠시 남겨 둔다
  const [preview, setPreview] = useState('')
  const [status, setStatus] = useState<MemoStatus>('idle')
  const [at, setAt] = useState<Date>()
  const [sel, setSel] = useState<MemoSel>({ kind: 'day' })
  const [side, setSideState] = useState(readSide)
  const [savedN, setSavedN] = useState(0) // 저장할 때마다 올려서 목록의 날짜를 다시 불러온다
  const [edN, setEdN] = useState(0) // 일일 메모를 지우면 편집기를 새로 연다
  const [clearing, setClearing] = useState(false)
  // 일일 메모 지우기: 편집기를 먼저 닫아 마지막 저장을 끝낸 뒤 비우고, 새 편집기로 다시 연다
  const clearDay = async () => {
    setClearing(true)
    await new Promise((r) => setTimeout(r, 400))
    await saveMemo(selected, '')
    setEdN((n) => n + 1)
    setClearing(false)
    setSavedN((n) => n + 1)
  }
  const closeTimer = useRef<number | undefined>(undefined)
  const setSide = (v: boolean) => { setSideState(v); try { localStorage.setItem(SIDE_KEY, v ? '1' : '0') } catch { /* 무시 */ } }
  const page = sel.kind === 'page' ? pages.find((p) => p.id === sel.id) : undefined
  // 보던 메모가 지워지면 날짜 메모로
  useEffect(() => { if (sel.kind === 'page' && !page) setSel({ kind: 'day' }) }, [sel, page])

  // 닫혀 있을 때 줄에 보일 첫 줄 미리보기
  useEffect(() => {
    if (open) return
    let alive = true
    loadMemo(selected).then((md) => { if (alive) setPreview(memoPreview(md)) })
    return () => { alive = false }
  }, [selected, open, loadMemo])

  const show = () => { window.clearTimeout(closeTimer.current); setMounted(true); requestAnimationFrame(() => setOpen(true)) }
  const hide = () => { setOpen(false); closeTimer.current = window.setTimeout(() => setMounted(false), 320) }
  // 검색 결과에서 메모를 누르면 그날 메모 창을 연다
  useEffect(() => {
    const h = () => { setSel({ kind: 'day' }); show() }
    window.addEventListener('wk:memo-open', h)
    return () => window.removeEventListener('wk:memo-open', h)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Esc 로 닫기
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]') && !e.defaultPrevented && search === null) hide() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, search])

  const toDay = (d: string) => { setSelected(d); setSel({ kind: 'day' }) }
  const toPage = (id: string, fresh?: boolean) => setSel({ kind: 'page', id, fresh })
  const onStatus = (s: MemoStatus, d?: Date) => { setStatus(s); if (d) setAt(d); if (s === 'saved') setSavedN((n) => n + 1) }

  return (
    <>
      <button className="memo-bar" onClick={show} aria-expanded={open} aria-controls="memo-sheet">
        <b>{t('메모')}</b>
        <span className="memo-pv">{preview || t('이 날의 메모를 적어 보세요')}</span>
        <Icon name="chevU" size={16} />
      </button>
      <section id="memo-sheet" className={'memo-sheet' + (open ? ' open' : '') + (side ? ' side' : '')} aria-hidden={!open} aria-label={t('메모')}>
        {side && (
          <aside className="memo-side" aria-label={t('메모 목록')}>
            <div className="memo-side-top">
              <b>{t('메모')}</b>
              <button className="icon-btn" onClick={() => setSide(false)} aria-label={t('목록 접기')} title={t('목록 접기')}><Icon name="chevL" size={15} /></button>
            </div>
            <div className="memo-side-scroll">
              <MemoTree variant="side" sel={sel} day={selected} onDay={toDay} onPage={toPage} daysKey={savedN} />
            </div>
          </aside>
        )}
        <div className="memo-main">
          <div className="memo-head">
            {!side && <button className="icon-btn memo-sidebtn" onClick={() => setSide(true)} aria-label={t('메모 목록')} title={t('메모 목록')}><Icon name="panel" size={17} /></button>}
            {page ? (
              <>
                <MemoCrumb id={page.id} onPage={toPage} />
                <PageMenu id={page.id} onPage={toPage} onGone={() => setSel({ kind: 'day' })} onSearch={() => setSearch('')} />
              </>
            ) : (
              <>
                {!side && <button className="memo-title" onClick={hide} title={t('메모 숨기기')}>{t('메모')}</button>}
                <MemoDateNav />
                <DayMenu date={selected} onSearch={() => setSearch('')} onClear={clearDay} />
              </>
            )}
            <button className="memo-hide" onClick={hide}>{t('숨기기')}<Icon name="chevD" size={14} /></button>
          </div>
          {page && sel.kind === 'page' && <PageTop id={page.id} fresh={sel.fresh} onPage={toPage} />}
          {mounted && !clearing && (
            <Suspense fallback={<div className="memo-loading">{t('불러오는 중…')}</div>}>
              <MemoEditor
                key={edN}
                date={page ? todayStr() : selected}
                pageId={page?.id}
                onStatus={onStatus}
                onChange={(md) => { if (!page) setPreview(memoPreview(md)) }}
                onOpenDate={toDay}
                onTag={(tag) => setSearch(tag)}
              />
            </Suspense>
          )}
          <StatusLine s={status} at={at} />
        </div>
        {search !== null && <MemoSearch key={search} initial={search} onPick={(d) => { toDay(d); setSearch(null) }} onClose={() => setSearch(null)} />}
      </section>
    </>
  )
}

/** 휴대폰: 메모 탭. 처음엔 오늘(고른 날) 메모, 왼쪽 위 [목록] → 목록 화면 → 메모 열기 */
export function MemoTab() {
  const { pages, saveMemo } = useStore()
  const { selected, setSelected } = useUI()
  const [status, setStatus] = useState<MemoStatus>('idle')
  const [at, setAt] = useState<Date>()
  const [search, setSearch] = useState<string | null>(null)
  const [view, setView] = useState<'doc' | 'list'>('doc')
  const [sel, setSel] = useState<MemoSel>({ kind: 'day' })
  const [savedN, setSavedN] = useState(0)
  const [edN, setEdN] = useState(0)
  const [clearing, setClearing] = useState(false)
  // 일일 메모 지우기: 편집기를 먼저 닫아 마지막 저장을 끝낸 뒤 비우고, 새 편집기로 다시 연다
  const clearDay = async () => {
    setClearing(true)
    await new Promise((r) => setTimeout(r, 400))
    await saveMemo(selected, '')
    setEdN((n) => n + 1)
    setClearing(false)
    setSavedN((n) => n + 1)
  }
  const page = sel.kind === 'page' ? pages.find((p) => p.id === sel.id) : undefined
  useEffect(() => { if (sel.kind === 'page' && !page) { setSel({ kind: 'day' }); setView('list') } }, [sel, page])
  const toDay = (d: string) => { setSelected(d); setSel({ kind: 'day' }); setView('doc') }
  const toPage = (id: string, fresh?: boolean) => { setSel({ kind: 'page', id, fresh }); setView('doc') }
  const onStatus = (s: MemoStatus, d?: Date) => { setStatus(s); if (d) setAt(d); if (s === 'saved') setSavedN((n) => n + 1) }
  const searchBox = search !== null && <MemoSearch key={search} initial={search} onPick={(d) => { toDay(d); setSearch(null) }} onClose={() => setSearch(null)} />

  if (view === 'list') {
    return (
      <section className="panel-half memo-tab mp-listview no-dayswipe">
        <div className="mp-bigtitle">
          <h2>{t('메모')}</h2>
          {/* 보던 날짜의 일일 메모로 돌아가기 (왼쪽 위 [목록]과 짝) */}
          <button className="mp-listbtn" onClick={() => toDay(selected)}><Icon name="note" size={19} />{t('일일 메모')}</button>
        </div>
        <div className="panel-scroll">
          <button className="mp-searchbar" onClick={() => setSearch('')}><Icon name="search" size={15} />{t('메모 검색')}</button>
          <MemoTree variant="full" sel={sel} day={selected} onDay={toDay} onPage={toPage} daysKey={savedN} />
        </div>
        {searchBox}
      </section>
    )
  }
  return (
    <section className={'panel-half memo-tab' + (page ? ' no-dayswipe' : '')}>
      {page ? (
        <div className="panel-head mp-pghead">
          <button className="mp-back" onClick={() => setView('list')}><Icon name="chevL" size={20} />{t('메모')}</button>
          <PageMenu id={page.id} onPage={toPage} onGone={() => setView('list')} onSearch={() => setSearch('')} />
        </div>
      ) : (
        <div className="panel-head">
          <button className="mp-listbtn" onClick={() => setView('list')} aria-label={t('메모 목록')}><Icon name="panel" size={19} />{t('목록')}</button>
          <MemoDateNav />
          <DayMenu date={selected} onSearch={() => setSearch('')} onClear={clearDay} />
        </div>
      )}
      {page && sel.kind === 'page' && (
        <>
          <MemoCrumb id={page.id} onPage={toPage} />
          <PageTop id={page.id} fresh={sel.fresh} onPage={toPage} />
        </>
      )}
      {!clearing && (
        <Suspense fallback={<div className="memo-loading">{t('불러오는 중…')}</div>}>
          <MemoEditor key={edN} date={page ? todayStr() : selected} pageId={page?.id} mobile onStatus={onStatus} onOpenDate={toDay} onTag={(tag) => setSearch(tag)} />
        </Suspense>
      )}
      {searchBox}
      <StatusLine s={status} at={at} />
    </section>
  )
}
