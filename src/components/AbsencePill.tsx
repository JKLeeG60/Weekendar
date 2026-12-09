import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isMultiDay, spanLabel } from '../lib/events'
import { fmtMonthDay } from '../lib/date'
import { ABSENCE, CATEGORY_LABEL, type Category, type Occurrence } from '../lib/types'
import { t } from '../lib/i18n'

export type AbsenceEntry = { name: string; o: Occurrence }

/** 같은 부재 유형(출장·교육·휴가·반차·외근)끼리 한 그룹으로 묶는다 */
export function groupAbsences(entries: AbsenceEntry[]): { category: Category; entries: AbsenceEntry[] }[] {
  const map = new Map<Category, AbsenceEntry[]>()
  for (const item of entries) {
    const list = map.get(item.o.category) ?? []
    list.push(item)
    map.set(item.o.category, list)
  }
  return ABSENCE.filter((c) => map.has(c)).map((category) => ({ category, entries: map.get(category)! }))
}

/**
 * 유형별 부재자 이름표 ("이영훈 강건욱 출장"):
 * - 마우스를 올리거나 누르면 말풍선으로 인원별 일정 제목·시간·장소를 보여 준다
 * - 아래 공간이 모자라면(PC 표 맨 아래 줄) 위로 띄운다
 */
export function AbsenceGroupPill({ category, entries }: { category: Category; entries: AbsenceEntry[] }) {
  // 'hover': 마우스를 올려 잠깐 보는 중 / 'click': 눌러서 고정
  const [mode, setMode] = useState<'hover' | 'click' | null>(null)
  const open = mode !== null
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; ax: number; up: boolean } | null>(null)

  // 이름표 위치에 맞춰 말풍선 자리를 잡는다 (화면 밖으로 나가지 않게)
  useLayoutEffect(() => {
    if (!open || !btn.current || !pop.current) return
    const r = btn.current.getBoundingClientRect()
    const w = pop.current.offsetWidth, h = pop.current.offsetHeight
    const left = Math.max(10, Math.min(r.left - 8, innerWidth - w - 10))
    const up = r.bottom + 10 + h > innerHeight - 10
    setPos({ left, top: up ? r.top - 10 - h : r.bottom + 10, ax: r.left + r.width / 2 - left - 6, up })
  }, [open])

  const names = entries.map((x) => x.name).join(' ')
  const whenOf = (o: Occurrence) => (isMultiDay(o) ? `${spanLabel(o)} · ${t('종일')}` : `${fmtMonthDay(o.date)} ${o.start}–${o.end}`)

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={'pill abs-pill' + (open ? ' sel' : '')}
        data-cat={category}
        onClick={() => { if (mode === 'hover') setMode('click'); else { setPos(null); setMode((v) => (v ? null : 'click')) } }}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse' && !mode) { setPos(null); setMode('hover') } }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse' && mode === 'hover') setMode(null) }}
        aria-expanded={open}
      >
        {names}
        <em>{t(CATEGORY_LABEL[category])}</em>
      </button>
      {open && createPortal(
        <>
          {mode === 'click' && <div className="abs-scrim" onPointerDown={() => setMode(null)} />}
          <div
            ref={pop}
            role="dialog"
            aria-label={`${names} · ${t(CATEGORY_LABEL[category])}`}
            className={'abs-pop' + (pos?.up ? ' up' : '') + (mode === 'hover' ? ' peek' : '')}
            data-cat={category}
            style={pos ? { left: pos.left, top: pos.top, ['--ax' as string]: pos.ax + 'px' } : { visibility: 'hidden', left: 0, top: 0 }}
          >
            {entries.map(({ name, o }, i) => (
              <div key={o.id + ':' + name} className={i > 0 ? 'abs-entry' : undefined}>
                <div className="abs-h"><i />{name} · {t(CATEGORY_LABEL[o.category])}</div>
                <b>{o.title}</b>
                <small>{whenOf(o)}{o.place && <><br />{o.place}</>}</small>
              </div>
            ))}
          </div>
        </>,
        document.body,
      )}
    </>
  )
}

export function AbsencePill({ name, o }: { name: string; o: Occurrence }) {
  return <AbsenceGroupPill category={o.category} entries={[{ name, o }]} />
}
