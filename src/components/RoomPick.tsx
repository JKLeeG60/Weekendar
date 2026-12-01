import { useEffect, useState } from 'react'
import { useStore } from '../lib/store'
import { addDays, fmtHead } from '../lib/date'
import { ROOM_COLORS, nextFreeStart, roomClash, toMin, fmt, type Slot } from '../lib/rooms'
import { t } from '../lib/i18n'
import type { RoomBooking } from '../lib/types'
import { Icon } from './ui'

/**
 * 일정 입력 창의 장소 칸 + 회의실 고르기
 * - 장소 칸을 누르면 아래에 회의실 목록: 그 시간에 비어 있는지, 인원이 맞는지
 * - 회의실을 고르면 장소에 이름이 들어가고 예약이 된다. 다른 글자를 적으면 회의실 예약은 풀린다
 * - 겹치면 다른 빈 방 / 바로 이어지는 빈 시간을 제안 (저장 버튼은 막힘)
 */
export function useRoomBookings(date: string, on: boolean) {
  const { roomBookings, meetingRooms } = useStore()
  const [list, setList] = useState<RoomBooking[]>([])
  useEffect(() => {
    if (!on || meetingRooms.length === 0) return
    let alive = true
    roomBookings(date, addDays(date, 180)).then((r) => { if (alive) setList(r) })
    return () => { alive = false }
  }, [date, on, meetingRooms.length, roomBookings])
  return list
}

export function PlaceRoomField({ place, setPlace, roomId, setRoomId, slot, people, skipId, bookings }: {
  place: string
  setPlace: (v: string) => void
  roomId: string | undefined
  setRoomId: (v: string | undefined) => void
  /** 지금 입력한 날짜·시간 (여러 날 일정이면 null → 회의실 없음) */
  slot: Slot | null
  people: number
  skipId?: string
  bookings: RoomBooking[]
}) {
  const { meetingRooms } = useStore()
  const [open, setOpen] = useState(false)
  const room = meetingRooms.find((r) => r.id === roomId)
  const usable = meetingRooms.length > 0 && !!slot

  const pick = (id: string) => {
    const r = meetingRooms.find((x) => x.id === id)
    if (!r) return
    setRoomId(r.id)
    setPlace(r.name)
    setOpen(false)
  }

  return (
    <>
      <label className="gr">
        <span>{t('장소')}</span>
        <span className="place-in">
          <input
            value={place}
            onChange={(e) => {
              setPlace(e.target.value)
              // 회의실 이름과 달라지면 예약은 풀린다
              if (room && e.target.value !== room.name) setRoomId(undefined)
            }}
            onFocus={() => usable && setOpen(true)}
            onBlur={() => setOpen(false)}
            placeholder={usable ? t('회의실 고르기 또는 장소 입력') : t('장소 추가')}
            className={room && usable ? 'is-room' : ''}
          />
        </span>
      </label>
      {open && usable && (
        <div className="room-pick" role="listbox" aria-label={t('회의실')} onMouseDown={(e) => e.preventDefault()}>
          <div className="room-pick-hd">
            {t('{date} {a}–{b}', { date: fmtHead(slot!.date), a: slot!.start, b: slot!.end })}
            {people > 1 && <span> · {t('참석 {n}명', { n: people })}</span>}
          </div>
          {meetingRooms.map((r) => {
            const clash = roomClash(bookings, r.id, slot!, skipId)
            const small = !!r.capacity && r.capacity < people
            return (
              <button
                key={r.id}
                type="button"
                role="option"
                aria-selected={r.id === roomId}
                className={'room-opt' + (r.id === roomId ? ' on' : '') + (clash ? ' busy' : '')}
                disabled={!!clash}
                onClick={() => pick(r.id)}
              >
                <i style={{ background: r.color }}>{r.name.replace(/^(소|대)?회의실\s*/, '').slice(0, 1) || r.name.slice(0, 1)}</i>
                <span className="room-opt-name">{r.name}<small>{[r.capacity ? t('최대 {n}명', { n: r.capacity }) : '', r.equipment].filter(Boolean).join(' · ')}</small></span>
                <span className={'room-st' + (clash ? ' busy' : small ? ' small' : ' free')}>
                  {clash ? t('{d} {a}–{b} 예약됨', { d: clash.date === slot!.date ? '' : fmtHead(clash.date), a: clash.start, b: clash.end }).trim()
                    : small ? t('{n}명에겐 좁아요', { n: people }) : t('비어 있음')}
                </span>
              </button>
            )
          })}
          <p className="room-pick-ft">{t('회의실이 아니면 그냥 적으면 돼요 (예: 강남 고객사)')}</p>
        </div>
      )}
    </>
  )
}

/** 고른 회의실이 겹칠 때: 안내 + 다른 빈 방 / 이어지는 빈 시간 */
export function RoomClash({ roomId, slot, skipId, bookings, people, onRoom, onStart }: {
  roomId: string
  slot: Slot
  skipId?: string
  bookings: RoomBooking[]
  people: number
  onRoom: (id: string) => void
  onStart: (start: string, end: string) => void
}) {
  const { meetingRooms, userOf } = useStore()
  const clash = roomClash(bookings, roomId, slot, skipId)
  if (!clash) return null
  const room = meetingRooms.find((r) => r.id === roomId)
  const other = meetingRooms.find((r) => r.id !== roomId && !roomClash(bookings, r.id, slot, skipId) && (!r.capacity || r.capacity >= people))
  const next = nextFreeStart(bookings, roomId, slot, skipId)
  const dur = toMin(slot.end) - toMin(slot.start)
  return (
    <div className="room-clash" role="alert">
      <p>
        {t('{room} · {date} {a}–{b}에 {name}님이 먼저 예약했어요.', {
          room: room?.name ?? '', date: fmtHead(clash.date), a: clash.start, b: clash.end, name: userOf(clash.ownerId).name,
        })}
      </p>
      <div className="room-clash-acts">
        {other && <button type="button" className="btn small primary" onClick={() => onRoom(other.id)}>{t('{room}로 바꾸기', { room: other.name })}</button>}
        {next && <button type="button" className="btn small" onClick={() => onStart(next, fmt(toMin(next) + dur))}>{t('{t}로 옮기기', { t: next })}</button>}
      </div>
    </div>
  )
}

/** 팀 관리 → 회의실: 추가·이름·인원·장비·색·순서·삭제 (입력은 끝날 때 저장) */
export function RoomAdmin() {
  const { meetingRooms, addMeetingRoom, updateMeetingRoom, deleteMeetingRoom } = useStore()
  const [name, setName] = useState('')
  const [cap, setCap] = useState('')
  const [sure, setSure] = useState<string | null>(null)
  const add = () => {
    const n = name.trim()
    if (!n) return
    addMeetingRoom({ name: n, capacity: Number(cap) || undefined, color: ROOM_COLORS[meetingRooms.length % ROOM_COLORS.length], equipment: '' })
    setName(''); setCap('')
  }
  const swap = (i: number, j: number) => {
    const a = meetingRooms[i], b = meetingRooms[j]
    if (!a || !b) return
    updateMeetingRoom(a.id, { position: b.position })
    updateMeetingRoom(b.id, { position: a.position === b.position ? a.position + 1 : a.position })
  }
  return (
    <section>
      <h3 className="section-label">{t('회의실 {n}개', { n: meetingRooms.length })} <small>{t('일정의 장소에서 고르면 예약돼요. 같은 시간에 겹쳐 잡을 수 없어요')}</small></h3>
      {meetingRooms.map((r, i) => (
        <div key={r.id} className="room-row">
          <button
            className="room-color"
            style={{ background: r.color }}
            onClick={() => updateMeetingRoom(r.id, { color: ROOM_COLORS[(ROOM_COLORS.indexOf(r.color) + 1) % ROOM_COLORS.length] })}
            aria-label={t('색 바꾸기')}
            title={t('눌러서 색 바꾸기')}
          />
          <input className="grow" defaultValue={r.name} maxLength={40} aria-label={t('회의실 이름')}
            onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== r.name) updateMeetingRoom(r.id, { name: v }); else e.target.value = r.name }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur() }} />
          <input className="room-cap" type="number" min={1} max={999} defaultValue={r.capacity ?? ''} placeholder={t('인원')} aria-label={t('수용 인원')}
            onBlur={(e) => { const v = Number(e.target.value) || undefined; if (v !== r.capacity) updateMeetingRoom(r.id, { capacity: v }) }} />
          <input className="room-eq" defaultValue={r.equipment} maxLength={60} placeholder={t('장비 (예: TV · 화상회의)')} aria-label={t('장비')}
            onBlur={(e) => { const v = e.target.value.trim(); if (v !== r.equipment) updateMeetingRoom(r.id, { equipment: v }) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur() }} />
          <span className="order">
            <button className="icon-btn tiny" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={t('위로')}><Icon name="up" size={15} /></button>
            <button className="icon-btn tiny" disabled={i === meetingRooms.length - 1} onClick={() => swap(i, i + 1)} aria-label={t('아래로')}><Icon name="down" size={15} /></button>
          </span>
          {sure === r.id
            ? <button className="btn small danger" onClick={() => { deleteMeetingRoom(r.id); setSure(null) }}>{t('정말 삭제')}</button>
            : <button className="icon-btn tiny" onClick={() => setSure(r.id)} aria-label={t('회의실 삭제')} title={t('삭제해도 일정은 남고 예약만 풀려요')}><Icon name="trash" size={15} /></button>}
        </div>
      ))}
      <div className="room-row add">
        <span className="room-color" style={{ background: ROOM_COLORS[meetingRooms.length % ROOM_COLORS.length] }} />
        <input className="grow" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={t('새 회의실 이름 (예: 회의실 A)')} aria-label={t('새 회의실 이름')}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) add() }} />
        <input className="room-cap" type="number" min={1} max={999} value={cap} onChange={(e) => setCap(e.target.value)} placeholder={t('인원')} aria-label={t('수용 인원')} />
        <button className="btn small primary" disabled={!name.trim()} onClick={add}>{t('추가')}</button>
      </div>
    </section>
  )
}
