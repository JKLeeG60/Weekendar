import { Fragment, useEffect, useRef, useState, type ChangeEvent, type ReactNode, type PointerEvent as RPointerEvent } from 'react'
import { useStore } from '../lib/store'
import { fmtHead, fmtLong, todayStr } from '../lib/date'
import { getLang, t } from '../lib/i18n'
import { memoPreview } from '../lib/memo'
import type { MemoPage } from '../lib/types'
import { Icon } from './ui'
import { useUI } from '../lib/ui'
import { ForwardPicker } from './Chat'
import { GestureRow } from './DayDrop'
import { downloadMd, fromMd, isNew, markNew, mdFileName, toMd } from '../lib/memoShare'
import type { PdfPart } from '../lib/memoPdf'

/**
 * 메모 목록 (노션처럼)
 * - 일일 메모: 메모를 쓴 날짜만, 연 › 월 › 일로 묶어 접고 펼칠 수 있게 (처음엔 올해·이번 달만 펼침)
 * - 내가 만든 메모: 하위 메모로 넣을 수 있는 계층 목록. 한 단계마다 들여 쓴 공백으로 구분 (세로줄 없음)
 * - 끌어 옮기기: 데스크탑은 마우스로, 휴대폰은 꾹 누른 뒤 끌기. 다른 메모 가운데에 놓으면 그 안으로, 위·아래 끝에 놓으면 그 앞·뒤로
 */

export type MemoSel = { kind: 'day' } | { kind: 'page'; id: string; fresh?: boolean }

/** 같은 상위 아래 메모들 (순서대로) */
export const kidsOf = (pages: MemoPage[], pid: string | null) => pages.filter((p) => p.parentId === pid).sort((a, b) => a.position - b.position)

/** 맨 위부터 이 메모까지의 경로 */
export function pathOf(pages: MemoPage[], id: string): MemoPage[] {
  const out: MemoPage[] = []
  let cur = pages.find((p) => p.id === id)
  for (let i = 0; cur && i < 50; i++) {
    out.unshift(cur)
    cur = cur.parentId ? pages.find((p) => p.id === cur!.parentId) : undefined
  }
  return out
}

/** 이 메모 아래의 모든 메모 id */
export function descOf(pages: MemoPage[], id: string): Set<string> {
  const out = new Set<string>()
  for (let grew = true; grew; ) {
    grew = false
    for (const p of pages) if (p.parentId && (p.parentId === id || out.has(p.parentId)) && !out.has(p.id)) { out.add(p.id); grew = true }
  }
  return out
}

export const pageTitle = (p?: MemoPage) => p?.title.trim() || t('제목 없음')

// 접어 둔 메모 (이 기기에만 기억)
const FOLD_KEY = 'wk-memo-fold'
// 일일 메모의 연·월 펼침 기록 ({ '2026': true, '2026-11': false })
const DAY_KEY = 'wk-memo-dayopen'
function readDayOpen(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(DAY_KEY) ?? '{}') as Record<string, boolean> } catch { return {} }
}
function readFold(): string[] {
  try { return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as string[] } catch { return [] }
}

type Drop = { id: string; mode: 'before' | 'after' | 'inside' } | null

interface TreeProps {
  sel: MemoSel
  /** 일일 메모에서 지금 보고 있는 날짜 */
  day: string
  onDay: (date: string) => void
  onPage: (id: string, fresh?: boolean) => void
  /** side: 데스크탑 메모 창 왼쪽 목록 / full: 휴대폰 목록 화면 */
  variant: 'side' | 'full'
  /** 바뀌면 메모 쓴 날짜를 다시 불러온다 (저장할 때마다 올린다) */
  daysKey?: number
}

export function MemoTree({ sel, day, onDay, onPage, variant, daysKey }: TreeProps) {
  const { pages, memoDays, addPage, arrangePages, importMemo, dayPins, pinDay, pinPage, deletePage, restorePages, loadMemo, saveMemo, loadPage } = useStore()
  const { showToast } = useUI()
  const full = variant === 'full'

  // ───── .md 파일 가져오기 ─────
  const fileRef = useRef<HTMLInputElement>(null)
  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 1024 * 1024) { showToast(t('1MB보다 큰 파일은 가져올 수 없어요')); return }
    const id = await importMemo(await file.text(), file.name)
    if (!id) return
    markNew(id)
    onPage(id)
    showToast(t('‘{name}’ 메모를 내 메모에 추가했어요', { name: file.name.replace(/\.(md|markdown|txt)$/i, '') }))
  }

  // ───── 일일 메모 (쓴 날만) ─────
  const [days, setDays] = useState<{ date: string; body: string }[] | null>(null)
  const [reload, setReload] = useState(0) // 목록에서 지우거나 되돌리면 다시 불러온다
  useEffect(() => {
    let alive = true
    memoDays().then((r) => { if (alive) setDays(r) })
    return () => { alive = false }
  }, [memoDays, daysKey, reload])

  // ───── 밀어서 지우기 · 고정 (휴대폰 목록) ─────
  async function delDay(date: string) {
    const body = await loadMemo(date)
    const pin = dayPins[date]
    if (!(await saveMemo(date, ''))) return
    setReload((n) => n + 1)
    showToast(t('{date} 메모를 지웠어요', { date: fmtHead(date) }), {
      label: t('되돌리기'),
      run: async () => { await saveMemo(date, body); if (pin) pinDay(date, true); setReload((n) => n + 1) },
    })
  }
  async function delPage(id: string) {
    const ids = [id, ...descOf(pages, id)]
    const snap = await Promise.all(ids.map(async (x) => ({ ...pages.find((p) => p.id === x)!, body: await loadPage(x) })))
    deletePage(id)
    showToast(ids.length > 1 ? t('메모와 하위 메모 {n}개를 지웠어요', { n: ids.length - 1 }) : t('메모를 지웠어요'), {
      label: t('되돌리기'),
      run: () => { void restorePages(snap) },
    })
  }
  // 고정됨: 일일 메모와 내가 만든 메모를 고정한 순서대로 (최근 것이 위)
  const pinned = [
    ...Object.entries(dayPins).map(([date, at]) => ({ kind: 'day' as const, date, at })),
    ...pages.filter((p) => p.pinnedAt).map((p) => ({ kind: 'page' as const, p, at: p.pinnedAt! })),
  ].sort((a, b) => b.at - a.at)
  const sw = (key: string, isPinned: boolean, onPin: () => void, onDel: () => void, row: ReactNode) =>
    full ? <MemoSwipe key={key} pinned={isPinned} onPin={onPin} onDelete={onDel}>{row}</MemoSwipe> : <Fragment key={key}>{row}</Fragment>
  const dayRow = (date: string, body: string | undefined, lv: number, pad: string) => (
    <button data-lv={lv} className={'mp-row day' + (sel.kind === 'day' && day === date ? ' on' : '')} style={{ paddingLeft: pad }} onClick={() => onDay(date)}>
      <span className="mp-txt">
        <b>{fmtHead(date)}</b>
        {full && body !== undefined && <small>{memoPreview(body)}</small>}
      </span>
      {lv > 0 && dayPins[date] && <span className="mp-pinmark"><Icon name="tack" size={full ? 13 : 11} /></span>}
      {date === today && <em className="mp-today">{t('오늘')}</em>}
      {full && <Icon name="chevR" size={15} />}
    </button>
  )
  const today = todayStr()
  const dayRows = days ?? []
  // 연 › 월 묶음 (오래된 것부터)
  const years: { y: string; months: { ym: string; items: { date: string; body: string }[] }[] }[] = []
  for (const d of [...dayRows].sort((a, b) => a.date.localeCompare(b.date))) {
    const y = d.date.slice(0, 4), ym = d.date.slice(0, 7)
    let yg = years[years.length - 1]
    if (!yg || yg.y !== y) years.push((yg = { y, months: [] }))
    let mg = yg.months[yg.months.length - 1]
    if (!mg || mg.ym !== ym) yg.months.push((mg = { ym, items: [] }))
    mg.items.push(d)
  }
  // 연·월을 접고 펼친 기록 (기록이 없으면 올해·이번 달만 펼침)
  const [dayOpen, setDayOpen] = useState<Record<string, boolean>>(readDayOpen)
  const isOpen = (k: string) => dayOpen[k] ?? (k === today.slice(0, 4) || k === today.slice(0, 7))
  const toggleDay = (k: string) => setDayOpen((o) => {
    const n = { ...o, [k]: !isOpen(k) }
    try { localStorage.setItem(DAY_KEY, JSON.stringify(n)) } catch { /* 무시 */ }
    return n
  })
  const yLabel = (y: string) => (getLang() === 'en' ? y : t('{y}년', { y }))
  const mLabel = (ym: string) => getLang() === 'en'
    ? new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1).toLocaleString('en-US', { month: 'long' })
    : t('{m}월', { m: Number(ym.slice(5)) })
  const pad0 = full ? 0.75 : 0.25

  // ───── 내가 만든 메모 ─────
  const [fold, setFold] = useState<string[]>(readFold)
  const toggleFold = (id: string) => setFold((f) => {
    const n = f.includes(id) ? f.filter((x) => x !== id) : [...f, id]
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(n)) } catch { /* 무시 */ }
    return n
  })
  const rows: { p: MemoPage; lv: number; kids: number }[] = []
  const walk = (pid: string | null, lv: number) => {
    for (const p of kidsOf(pages, pid)) {
      const kids = pages.filter((x) => x.parentId === p.id).length
      rows.push({ p, lv, kids })
      if (kids && !fold.includes(p.id)) walk(p.id, lv + 1)
    }
  }
  walk(null, 0)

  // ───── 끌어 옮기기 ─────
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null)
  const [drop, setDrop] = useState<Drop>(null)
  const dropRef = useRef<Drop>(null)
  const g = useRef<{ id: string; x0: number; y0: number; touch: boolean; on: boolean; timer?: number } | null>(null)
  const justDragged = useRef(false)
  const treeRef = useRef<HTMLDivElement>(null)

  // 휴대폰: 끄는 동안 화면이 같이 스크롤되지 않게
  useEffect(() => {
    const el = treeRef.current
    if (!el) return
    const stop = (e: TouchEvent) => { if (g.current?.on) e.preventDefault() }
    el.addEventListener('touchmove', stop, { passive: false })
    return () => el.removeEventListener('touchmove', stop)
  }, [])

  const findDrop = (x: number, y: number, dragId: string): Drop => {
    const row = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-pid]')
    const id = row?.dataset.pid
    if (!row || !id || id === dragId || descOf(pages, dragId).has(id)) return null
    const r = row.getBoundingClientRect()
    const f = (y - r.top) / r.height
    return { id, mode: f < 0.25 ? 'before' : f > 0.75 ? 'after' : 'inside' }
  }

  const begin = (id: string, x: number, y: number) => {
    if (!g.current) return
    g.current.on = true
    setDrag({ id, x, y })
    if (g.current.touch) navigator.vibrate?.(10)
  }

  const onDown = (e: RPointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.mp-twisty')) return
    const touch = e.pointerType !== 'mouse'
    g.current = { id, x0: e.clientX, y0: e.clientY, touch, on: false }
    if (touch) g.current.timer = window.setTimeout(() => begin(id, e.clientX, e.clientY), 350)
    const move = (ev: PointerEvent) => {
      const s = g.current
      if (!s) return
      if (!s.on) {
        const far = Math.abs(ev.clientX - s.x0) > 6 || Math.abs(ev.clientY - s.y0) > 6
        if (!far) return
        if (s.touch) { cancel(); return } // 꾹 누르기 전에 움직이면 스크롤로 본다
        begin(s.id, ev.clientX, ev.clientY)
      }
      setDrag({ id: s.id, x: ev.clientX, y: ev.clientY })
      const d = findDrop(ev.clientX, ev.clientY, s.id)
      dropRef.current = d // 빨리 놓아도 마지막 자리를 쓰도록 바로 기억
      setDrop(d)
    }
    const up = () => {
      const s = g.current
      stop(); g.current = null
      if (!s?.on) return
      // 끈 뒤 바로 오는 클릭(메모 열기)은 무시
      justDragged.current = true
      window.setTimeout(() => { justDragged.current = false }, 50)
      const d = dropRef.current
      dropRef.current = null
      setDrag(null); setDrop(null)
      if (d) place(s.id, d)
    }
    const cancel = () => { stop(); g.current = null; dropRef.current = null; setDrag(null); setDrop(null) }
    const stop = () => {
      window.clearTimeout(g.current?.timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  /** 놓은 자리에 맞게 상위·순서를 바꾼다 (같은 상위 안 순서는 0,1,2… 로 다시 매김) */
  const place = (id: string, d: NonNullable<Drop>) => {
    const target = pages.find((p) => p.id === d.id)
    if (!target) return
    const parentId = d.mode === 'inside' ? target.id : target.parentId
    const sibs = kidsOf(pages, parentId).filter((p) => p.id !== id)
    let at = sibs.length
    if (d.mode !== 'inside') at = sibs.findIndex((p) => p.id === target.id) + (d.mode === 'after' ? 1 : 0)
    const me = pages.find((p) => p.id === id)!
    sibs.splice(at, 0, me)
    const updates = sibs
      .map((p, i) => ({ id: p.id, parentId, position: i }))
      .filter((u) => { const p = pages.find((x) => x.id === u.id)!; return p.parentId !== u.parentId || p.position !== u.position })
    if (updates.length) arrangePages(updates)
    if (d.mode === 'inside' && fold.includes(target.id)) toggleFold(target.id)
  }

  const dragged = drag ? pages.find((p) => p.id === drag.id) : undefined

  return (
    <div className={'mp-tree ' + variant + (drag ? ' dragging' : '')} ref={treeRef}>
      {pinned.length > 0 && (
        <>
          <div className="mp-sec mp-pinsec"><Icon name="tack" size={full ? 14 : 12} />{t('고정됨')}</div>
          <div className="mp-group">
            {pinned.map((x) => x.kind === 'day'
              ? sw('pin-' + x.date, true, () => pinDay(x.date, false), () => void delDay(x.date),
                  dayRow(x.date, dayRows.find((d) => d.date === x.date)?.body, 0, `${full ? 1 : 0.45}rem`))
              : sw('pin-' + x.p.id, true, () => pinPage(x.p.id, false), () => void delPage(x.p.id),
                  <div role="button" tabIndex={0} data-lv={0} className={'mp-row page' + (sel.kind === 'page' && sel.id === x.p.id ? ' on' : '')} style={{ paddingLeft: `${full ? 1 : 0.45}rem` }}
                    onClick={() => onPage(x.p.id)} onKeyDown={(e) => { if (e.key === 'Enter') onPage(x.p.id) }}>
                    <Icon name="note" size={full ? 15 : 13} />
                    <span className="mp-txt"><b>{pageTitle(x.p)}</b></span>
                    {full && <Icon name="chevR" size={15} />}
                  </div>))}
          </div>
        </>
      )}
      <div className="mp-sec">{t('일일 메모')}</div>
      <div className="mp-group">
        {days !== null && !dayRows.length && <p className="mp-empty">{t('아직 쓴 메모가 없어요')}</p>}
        {years.map((yg) => (
          <div key={yg.y} className="mp-sub">
            <button className="mp-row grp" data-lv={0} style={{ paddingLeft: pad0 + 'rem' }} onClick={() => toggleDay(yg.y)} aria-expanded={isOpen(yg.y)}>
              <span className={'mp-twisty' + (isOpen(yg.y) ? ' open' : '')}><Icon name="chevR" size={10} /></span>
              <span className="mp-txt"><b>{yLabel(yg.y)}</b></span>
              {!isOpen(yg.y) && <span className="mp-n">{yg.months.reduce((a, m) => a + m.items.length, 0)}</span>}
            </button>
            {isOpen(yg.y) && yg.months.map((mg) => (
              <div key={mg.ym} className="mp-sub">
                <button className="mp-row grp" data-lv={1} style={{ paddingLeft: `calc(${pad0}rem + var(--mp-step))` }} onClick={() => toggleDay(mg.ym)} aria-expanded={isOpen(mg.ym)}>
                  <span className={'mp-twisty' + (isOpen(mg.ym) ? ' open' : '')}><Icon name="chevR" size={10} /></span>
                  <span className="mp-txt"><b>{mLabel(mg.ym)}</b></span>
                  {!isOpen(mg.ym) && <span className="mp-n">{mg.items.length}</span>}
                </button>
                {isOpen(mg.ym) && mg.items.map((d) =>
                  sw(d.date, !!dayPins[d.date], () => pinDay(d.date, !dayPins[d.date]), () => void delDay(d.date),
                    dayRow(d.date, d.body, 2, `calc(${pad0}rem + 2 * var(--mp-step))`)),
                )}
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="mp-sec">
        {t('내가 만든 메모')}
        <button className="mp-add" onClick={() => onPage(addPage(null), true)} aria-label={t('새 메모')} title={t('새 메모')}><Icon name="plus" size={full ? 20 : 15} /></button>
      </div>
      <div className="mp-group">
        {!rows.length && <button className="mp-row more" onClick={() => onPage(addPage(null), true)}>{t('＋ 첫 메모 만들기')}</button>}
        {rows.map(({ p, lv, kids }) => {
          const d = drop?.id === p.id ? drop.mode : ''
          return sw(p.id, !!p.pinnedAt, () => pinPage(p.id, !p.pinnedAt), () => void delPage(p.id), (
            <div
              data-pid={p.id}
              data-lv={lv}
              role="button"
              tabIndex={0}
              className={'mp-row page' + (sel.kind === 'page' && sel.id === p.id ? ' on' : '') + (drag?.id === p.id ? ' lifted' : '') + (d ? ' drop-' + d : '')}
              style={{ paddingLeft: `calc(${full ? 0.75 : 0.25}rem + ${lv} * var(--mp-step))` }}
              onPointerDown={(e) => onDown(e, p.id)}
              onClick={() => { if (!justDragged.current) onPage(p.id) }}
              onKeyDown={(e) => { if (e.key === 'Enter') onPage(p.id) }}
              onContextMenu={(e) => { if (full) e.preventDefault() }}
            >
              {kids
                ? <button className={'mp-twisty' + (fold.includes(p.id) ? '' : ' open')} onClick={(e) => { e.stopPropagation(); toggleFold(p.id) }} aria-label={fold.includes(p.id) ? t('펼치기') : t('접기')}><Icon name="chevR" size={10} /></button>
                : <span className="mp-twisty" />}
              <Icon name="note" size={full ? 15 : 13} />
              <span className="mp-txt"><b>{pageTitle(p)}</b></span>
              {p.pinnedAt && <span className="mp-pinmark"><Icon name="tack" size={full ? 13 : 11} /></span>}
              {isNew(p.id) && <em className="mp-new">{t('새로 추가')}</em>}
              {full && kids > 0 && <span className="mp-n">{kids}</span>}
              {full && <Icon name="chevR" size={15} />}
            </div>
          ))
        })}
        <button className="mp-row mp-import" onClick={() => fileRef.current?.click()}>
          <Icon name="share" size={full ? 15 : 13} />
          <span className="mp-txt">{t('.md 파일 가져오기')}</span>
        </button>
        <input ref={fileRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={onFile} />
      </div>

      {drag && dragged && (
        <div className="mp-ghost" style={{ left: drag.x, top: drag.y }}><Icon name="note" size={14} />{pageTitle(dragged)}</div>
      )}
      {drag && full && (
        <div className="mp-hint">
          {drop?.mode === 'inside' ? t('놓으면 ‘{name}’ 안으로 들어가요', { name: pageTitle(pages.find((p) => p.id === drop.id)) }) : drop ? t('놓으면 이 자리로 옮겨져요') : t('다른 메모 위에 놓으면 그 안으로 들어가요')}
        </div>
      )}
    </div>
  )
}

/** 경로 표시: 프로젝트 A › 회의록 (앞쪽을 누르면 그 메모로) */
export function MemoCrumb({ id, onPage }: { id: string; onPage: (id: string) => void }) {
  const { pages } = useStore()
  const path = pathOf(pages, id)
  return (
    <nav className="mp-crumb" aria-label={t('메모 위치')}>
      {path.map((p, i) => (
        <span key={p.id}>
          {i > 0 && <span className="sep">›</span>}
          {i < path.length - 1 ? <button onClick={() => onPage(p.id)}>{pageTitle(p)}</button> : <b>{pageTitle(p)}</b>}
        </span>
      ))}
    </nav>
  )
}

/** 메모 머리의 ⋯ 메뉴: 하위 메모 추가 · 지우기(한 번 더 눌러 확인) */
/** 휴대폰 메모 목록 한 줄: 왼쪽으로 밀면 삭제, 오른쪽으로 밀면 고정 / 해제 */
function MemoSwipe({ children, pinned, onPin, onDelete }: { children: ReactNode; pinned: boolean; onPin: () => void; onDelete: () => void }) {
  return (
    <div className="mp-swipe">
      <GestureRow
        delLabel
        onDelete={onDelete}
        lead={{
          width: 72,
          render: (close) => (
            <button className="mp-pinbtn" onClick={() => { close(); onPin() }} aria-label={pinned ? t('고정 해제') : t('맨 위에 고정')}>
              <Icon name={pinned ? 'untack' : 'tack'} size={20} />
              <small>{pinned ? t('해제') : t('고정')}</small>
            </button>
          ),
        }}
      >
        {children}
      </GestureRow>
    </div>
  )
}

/** 일일 메모 ⋯ 메뉴: 메모 검색 · 팀원에게 보내기 · .md 파일로 저장 · 메모 지우기 (내가 만든 메모와 같고, 하위 메모만 없음) */
/** PDF 만들기 → 휴대폰은 공유 창, PC는 내려받기 (무거운 도구는 누를 때만 불러온다) */
async function exportPdf(parts: PdfPart[], title: string, showToast: (s: string) => void) {
  showToast(t('PDF를 만드는 중이에요…'))
  try {
    const [{ memoPdf }, { shareFile }] = await Promise.all([import('../lib/memoPdf'), import('../lib/print')])
    const file = await memoPdf(parts, title, title, t('제목 없음'))
    const r = await shareFile(file, title)
    if (r === 'saved') showToast(t('PDF로 저장했어요'))
  } catch {
    showToast(t('PDF를 만들지 못했어요. 잠시 뒤 다시 해 보세요.'))
  }
}

export function DayMenu({ date, onSearch, onClear }: { date: string; onSearch: () => void; onClear: () => void }) {
  const { solo, me, tableMembers, userOf, loadMemo, packDay, sendMessage, dayPins, pinDay } = useStore()
  const { showToast } = useUI()
  const [open, setOpen] = useState(false)
  const [sure, setSure] = useState(false)
  const [send, setSend] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setSure(false) } }
    document.addEventListener('pointerdown', h)
    return () => document.removeEventListener('pointerdown', h)
  }, [open])
  // 보내거나 저장할 때 제목: "2026. 12. 1.(화) 메모"
  const title = t('{date} 메모', { date: getLang() === 'en' ? fmtLong(date) : date.slice(0, 4) + '. ' + fmtHead(date) })
  const settle = () => new Promise((r) => setTimeout(r, 350))
  async function saveFile() {
    setOpen(false)
    await settle()
    const body = await loadMemo(date)
    if (!body.trim()) { showToast(t('이 날은 아직 쓴 메모가 없어요')); return }
    downloadMd(toMd([{ title, body, depth: 0 }], title), mdFileName(title, title))
  }
  async function savePdf() {
    setOpen(false)
    await settle()
    const body = await loadMemo(date)
    if (!body.trim()) { showToast(t('이 날은 아직 쓴 메모가 없어요')); return }
    await exportPdf([{ title, body, depth: 0 }], title, showToast)
  }
  async function sendTo(toId: string | null) {
    setSend(false)
    await settle()
    const f = await packDay(date, title)
    if (!f) { showToast((await loadMemo(date)).trim() ? t('메모가 너무 길어서 보낼 수 없어요') : t('이 날은 아직 쓴 메모가 없어요')); return }
    sendMessage('', undefined, toId ?? undefined, { file: f })
    showToast(toId ? t('{name}님에게 메모를 보냈어요', { name: userOf(toId).name }) : t('팀 대화로 메모를 보냈어요'))
  }
  async function pin() {
    setOpen(false)
    if (dayPins[date]) { pinDay(date, false); return }
    await settle()
    if (!(await loadMemo(date)).trim()) { showToast(t('이 날은 아직 쓴 메모가 없어요')); return }
    pinDay(date, true)
    showToast(t('목록 맨 위에 고정했어요'))
  }
  function clear() {
    if (!sure) { setSure(true); return }
    setOpen(false); setSure(false)
    onClear()
  }
  return (
    <div className="mp-menu-wrap day" ref={ref}>
      <button className="icon-btn mp-more" onClick={() => { setOpen((v) => !v); setSure(false) }} aria-label={t('메모 메뉴')} aria-expanded={open}><Icon name="more" size={18} /></button>
      {open && (
        <div className="mp-menu" role="menu">
          <button role="menuitem" onClick={() => { setOpen(false); onSearch() }}><Icon name="search" size={15} />{t('메모 검색')}</button>
          <button role="menuitem" onClick={pin}><Icon name={dayPins[date] ? 'untack' : 'tack'} size={15} />{dayPins[date] ? t('고정 해제') : t('맨 위에 고정')}</button>
          {!solo && <button role="menuitem" onClick={() => { setOpen(false); setSend(true) }}><Icon name="forward" size={15} />{t('팀원에게 보내기')}</button>}
          <button role="menuitem" onClick={savePdf}><Icon name="share" size={15} />{t('PDF로 내보내기')}</button>
          <button role="menuitem" onClick={saveFile}><Icon name="download" size={15} />{t('.md 파일로 저장')}</button>
          <button role="menuitem" className={'danger' + (sure ? ' sure' : '')} onClick={clear}>
            <Icon name="trash" size={15} />
            {sure ? t('한 번 더 누르면 지워요') : t('메모 지우기')}
          </button>
        </div>
      )}
      {send && (
        <ForwardPicker
          title={t('메모 보내기')}
          preview={'📄 ' + mdFileName(title, title)}
          targets={tableMembers.filter((x) => x.userId !== me?.id && x.role !== 'pending' && !userOf(x.userId).virtual).map((x) => ({ id: x.userId, name: userOf(x.userId).name, sub: x.role === 'leader' ? t('팀장') : x.title }))}
          onSend={sendTo}
          onClose={() => setSend(false)}
        />
      )}
    </div>
  )
}

export function PageMenu({ id, onPage, onGone, onSearch }: { id: string; onPage: (id: string, fresh?: boolean) => void; onGone: () => void; onSearch: () => void }) {
  const { pages, addPage, deletePage, solo, me, tableMembers, userOf, memoMd, packMemo, sendMessage, pinPage } = useStore()
  const { showToast } = useUI()
  const [open, setOpen] = useState(false)
  const [sure, setSure] = useState(false)
  const [send, setSend] = useState(false)
  const page = pages.find((x) => x.id === id)
  // 방금 고친 글이 저장될 틈을 조금 준다 (메뉴를 누르면 편집기가 저장을 시작함)
  const settle = () => new Promise((r) => setTimeout(r, 350))
  async function saveFile() {
    setOpen(false)
    await settle()
    const md = await memoMd(id)
    if (md) downloadMd(md, mdFileName(page?.title ?? '', t('제목 없음')))
  }
  async function savePdf() {
    setOpen(false)
    await settle()
    const md = await memoMd(id)
    if (!md) return
    const title = page?.title.trim() || t('제목 없음')
    await exportPdf(fromMd(md, title), title, showToast)
  }
  async function sendTo(toId: string | null) {
    setSend(false)
    await settle()
    const f = await packMemo(id)
    if (!f) { showToast(t('메모가 너무 길어서 보낼 수 없어요')); return }
    sendMessage('', undefined, toId ?? undefined, { file: f })
    showToast(toId ? t('{name}님에게 메모를 보냈어요', { name: userOf(toId).name }) : t('팀 대화로 메모를 보냈어요'))
  }
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setSure(false) } }
    document.addEventListener('pointerdown', h)
    return () => document.removeEventListener('pointerdown', h)
  }, [open])
  const n = descOf(pages, id).size
  return (
    <div className="mp-menu-wrap" ref={ref}>
      <button className="icon-btn mp-more" onClick={() => { setOpen((v) => !v); setSure(false) }} aria-label={t('메모 메뉴')} aria-expanded={open}><Icon name="more" size={18} /></button>
      {open && (
        <div className="mp-menu" role="menu">
          <button role="menuitem" onClick={() => { setOpen(false); onSearch() }}><Icon name="search" size={15} />{t('메모 검색')}</button>
          <button role="menuitem" onClick={() => { setOpen(false); onPage(addPage(id), true) }}><Icon name="plus" size={15} />{t('하위 메모 추가')}</button>
          <button role="menuitem" onClick={() => { setOpen(false); pinPage(id, !page?.pinnedAt); if (!page?.pinnedAt) showToast(t('목록 맨 위에 고정했어요')) }}>
            <Icon name={page?.pinnedAt ? 'untack' : 'tack'} size={15} />{page?.pinnedAt ? t('고정 해제') : t('맨 위에 고정')}
          </button>
          {!solo && <button role="menuitem" onClick={() => { setOpen(false); setSend(true) }}><Icon name="forward" size={15} />{t('팀원에게 보내기')}</button>}
          <button role="menuitem" onClick={savePdf}><Icon name="share" size={15} />{t('PDF로 내보내기')}</button>
          <button role="menuitem" onClick={saveFile}><Icon name="download" size={15} />{t('.md 파일로 저장')}</button>
          <button role="menuitem" className={'danger' + (sure ? ' sure' : '')} onClick={() => {
            if (!sure) { setSure(true); return }
            setOpen(false); deletePage(id); onGone()
          }}>
            <Icon name="trash" size={15} />
            {sure ? (n ? t('하위 메모 {n}개도 함께 지워요. 지울까요?', { n }) : t('한 번 더 누르면 지워요')) : t('메모 지우기')}
          </button>
        </div>
      )}
      {send && (
        <ForwardPicker
          title={t('메모 보내기')}
          preview={'📄 ' + mdFileName(page?.title ?? '', t('제목 없음')) + (descOf(pages, id).size ? ' · ' + t('하위 메모 {n}개 포함', { n: descOf(pages, id).size }) : '')}
          targets={tableMembers.filter((x) => x.userId !== me?.id && x.role !== 'pending' && !userOf(x.userId).virtual).map((x) => ({ id: x.userId, name: userOf(x.userId).name, sub: x.role === 'leader' ? t('팀장') : x.title }))}
          onSend={sendTo}
          onClose={() => setSend(false)}
        />
      )}
    </div>
  )
}

/** 메모 제목(입력이 끝날 때 저장) + 하위 메모 바로가기 */
export function PageTop({ id, fresh, onPage }: { id: string; fresh?: boolean; onPage: (id: string, fresh?: boolean) => void }) {
  const { pages, renamePage, addPage } = useStore()
  const p = pages.find((x) => x.id === id)
  const inp = useRef<HTMLInputElement>(null)
  useEffect(() => { if (fresh) inp.current?.focus() }, [id, fresh])
  if (!p) return null
  const kids = kidsOf(pages, id)
  const commit = () => {
    const v = inp.current?.value.trim() ?? ''
    if (v !== p.title) renamePage(id, v)
  }
  return (
    <div className="mp-top">
      <input
        key={id}
        ref={inp}
        className="mp-title"
        defaultValue={p.title}
        placeholder={t('제목 없음')}
        aria-label={t('메모 제목')}
        maxLength={200}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault(); commit()
            ;(document.querySelector('.memo-prose') as HTMLElement | null)?.focus()
          }
        }}
      />
      <div className="mp-kids">
        {kids.map((k) => <button key={k.id} onClick={() => onPage(k.id)}><Icon name="note" size={12} />{pageTitle(k)}</button>)}
        <button className="add" onClick={() => onPage(addPage(id), true)}><Icon name="plus" size={12} />{t('하위 메모')}</button>
      </div>
    </div>
  )
}
