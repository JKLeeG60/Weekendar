import { useEffect, useMemo, useRef } from 'react'
import { t } from '../lib/i18n'

const ITEM_H = 36
const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const BASE_MINS = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]

const pad2 = (n: number) => String(n).padStart(2, '0')

interface ColProps<T> {
  items: T[]
  selectedIdx: number
  labelOf: (item: T) => string
  onPick: (item: T) => void
  ariaLabel: string
  width?: string
}

/** 위아래로 슬라이드(마우스 휠·트랙패드·드래그·클릭)하는 단일 휠 열 */
function WheelCol<T>({ items, selectedIdx, labelOf, onPick, ariaLabel, width }: ColProps<T>) {
  const listRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const moved = useRef(false)
  const dragStartY = useRef(0)
  const dragStartTop = useRef(0)
  const timer = useRef<number | undefined>(undefined)
  const ignoreScroll = useRef(false)

  // 외부 값이 바뀌면 해당 항목 위치로 맞춤 (사용자가 직접 스크롤 중일 때는 건드리지 않음)
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const target = selectedIdx * ITEM_H
    if (Math.abs(el.scrollTop - target) < 2) return
    ignoreScroll.current = true
    el.scrollTop = target
    const h = window.setTimeout(() => { ignoreScroll.current = false }, 80)
    return () => window.clearTimeout(h)
  }, [selectedIdx])

  const commitFromScroll = () => {
    const el = listRef.current
    if (!el) return
    const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ITEM_H)))
    if (idx !== selectedIdx) onPick(items[idx])
  }

  const onScroll = () => {
    if (ignoreScroll.current) return
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(commitFromScroll, 55)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const el = listRef.current
    if (!el) return
    dragging.current = true
    moved.current = false
    dragStartY.current = e.clientY
    dragStartTop.current = el.scrollTop
    el.setPointerCapture(e.pointerId)
    el.classList.add('dragging')
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current || !listRef.current) return
    const dy = e.clientY - dragStartY.current
    if (Math.abs(dy) > 4) moved.current = true
    if (moved.current) listRef.current.scrollTop = dragStartTop.current - dy
  }

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current || !listRef.current) return
    dragging.current = false
    const el = listRef.current
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    el.classList.remove('dragging')
    if (moved.current) {
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ITEM_H)))
      el.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' })
      if (idx !== selectedIdx) onPick(items[idx])
    }
  }

  const pickByClick = (idx: number) => {
    if (moved.current) return
    const el = listRef.current
    if (el) el.scrollTo({ top: idx * ITEM_H, behavior: 'smooth' })
    if (idx !== selectedIdx) onPick(items[idx])
  }

  return (
    <div
      ref={listRef}
      className="tw-col"
      style={width ? { width } : undefined}
      role="listbox"
      aria-label={ariaLabel}
      onScroll={onScroll}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div className="tw-pad" aria-hidden />
      {items.map((item, i) => (
        <button
          key={labelOf(item)}
          type="button"
          role="option"
          aria-selected={i === selectedIdx}
          className={'tw-item' + (i === selectedIdx ? ' on' : '')}
          onClick={() => pickByClick(i)}
        >
          {labelOf(item)}
        </button>
      ))}
      <div className="tw-pad" aria-hidden />
    </div>
  )
}

/**
 * 데스크톱용 모바일 스타일 시간 슬라이드 휠 (오전/오후 · 시 · 분)
 * - 마우스 휠, 트랙패드, 드래그, 클릭 모두 지원
 */
export function TimeWheel({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const h24 = Math.max(0, Math.min(23, Number(value.slice(0, 2)) || 0))
  const min = Math.max(0, Math.min(59, Number(value.slice(3, 5)) || 0))
  const ampm = h24 >= 12 ? 1 : 0
  const h12 = h24 % 12 || 12

  // 기존 일정이 5분 단위가 아닌 분(예: 09:13)이어도 목록에 포함해 값이 깨지지 않게 한다
  const mins = useMemo(
    () => (min % 5 === 0 ? BASE_MINS : [...BASE_MINS, min].sort((a, b) => a - b)),
    [min],
  )
  const ampmItems = useMemo(() => [0, 1], [])

  const emit = (nextAmpm: number, nextH12: number, nextMin: number) => {
    const nextH24 = (nextH12 % 12) + (nextAmpm ? 12 : 0)
    onChange(`${pad2(nextH24)}:${pad2(nextMin)}`)
  }

  return (
    <div className="time-wheel" role="group" aria-label={t('시간 선택')}>
      <div className="tw-band" aria-hidden />
      <WheelCol
        items={ampmItems}
        selectedIdx={ampm}
        labelOf={(v) => (v === 0 ? t('오전') : t('오후'))}
        onPick={(v) => emit(v, h12, min)}
        ariaLabel={t('오전/오후')}
        width="4.4rem"
      />
      <WheelCol
        items={HOURS}
        selectedIdx={HOURS.indexOf(h12)}
        labelOf={(h) => String(h)}
        onPick={(h) => emit(ampm, h, min)}
        ariaLabel={t('시')}
        width="3.6rem"
      />
      <span className="tw-colon" aria-hidden>:</span>
      <WheelCol
        items={mins}
        selectedIdx={mins.indexOf(min)}
        labelOf={pad2}
        onPick={(m) => emit(ampm, h12, m)}
        ariaLabel={t('분')}
        width="3.6rem"
      />
    </div>
  )
}
