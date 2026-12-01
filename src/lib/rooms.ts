import type { EventItem, MeetingRoom, Repeat, RoomBooking } from './types'
import { addDays } from './date'
import { occurrencesOn } from './events'

/**
 * 회의실 예약 계산 (예약 = 회의실을 고른 일정)
 * - 반복 일정은 앱의 반복 규칙(공휴일 쉬기 포함) 그대로 날짜별로 펼친다
 * - 겹침 확인은 앞으로 180일까지 (서버도 같은 범위로 막는다)
 */

const asEvent = (b: RoomBooking): EventItem => ({
  id: b.id, ownerId: b.ownerId, title: b.title ?? '', date: b.date, start: b.start, end: b.end,
  place: '', category: 'meeting', shared: b.title !== null, repeat: b.repeat, until: b.until,
})

/** 그날 이 회의실의 예약 (시간순) */
export function bookingsOn(bookings: RoomBooking[], roomId: string, date: string) {
  const mine = bookings.filter((b) => b.roomId === roomId)
  const byId = new Map(mine.map((b) => [b.id, b]))
  return occurrencesOn(mine.map(asEvent), date).map((o) => ({ ...byId.get(o.baseId)!, date }))
}

export type Slot = { date: string; start: string; end: string; repeat: Repeat; until?: string }

/** 이 일정이 생기는 날들 (반복이면 최대 180일) */
function slotDays(s: Slot): string[] {
  if (s.repeat === 'none') return [s.date]
  const last = s.until && s.until < addDays(s.date, 180) ? s.until : addDays(s.date, 180)
  const probe: EventItem = { id: '_', ownerId: '', title: '', date: s.date, start: s.start, end: s.end, place: '', category: 'meeting', shared: false, repeat: s.repeat, until: s.until }
  const out: string[] = []
  for (let d = s.date; d <= last; d = addDays(d, 1)) if (occurrencesOn([probe], d).length) out.push(d)
  return out
}

/** 이 시간에 회의실을 쓰면 겹치는 첫 예약 (없으면 null). skipId: 지금 고치는 일정 */
export function roomClash(bookings: RoomBooking[], roomId: string, s: Slot, skipId?: string) {
  const list = bookings.filter((b) => b.id !== skipId)
  for (const d of slotDays(s)) {
    const hit = bookingsOn(list, roomId, d).find((b) => b.start < s.end && s.start < b.end)
    if (hit) return hit
  }
  return null
}

/** 겹칠 때 같은 날 같은 회의실에서 바로 이어 쓸 수 있는 시작 시간 (그날 20:00 안에 끝나야) */
export function nextFreeStart(bookings: RoomBooking[], roomId: string, s: Slot, skipId?: string): string | null {
  const dur = toMin(s.end) - toMin(s.start)
  const day = bookingsOn(bookings.filter((b) => b.id !== skipId), roomId, s.date)
  let at = toMin(s.start)
  for (const b of day) {
    if (toMin(b.end) <= at) continue
    if (toMin(b.start) >= at + dur) break
    at = toMin(b.end)
  }
  if (at === toMin(s.start) || at + dur > 20 * 60) return null
  // 반복 일정이면 다른 날에도 비는지 확인
  const cand = { ...s, start: fmt(at), end: fmt(at + dur) }
  return roomClash(bookings, roomId, cand, skipId) ? null : cand.start
}

/** 지금 상태: 사용 중(~끝) / 다음 예약 / 비어 있음 */
export function roomNow(bookings: RoomBooking[], room: MeetingRoom, today: string, nowHM: string) {
  const day = bookingsOn(bookings, room.id, today)
  const cur = day.find((b) => b.start <= nowHM && nowHM < b.end)
  if (cur) return { kind: 'busy' as const, until: cur.end }
  const next = day.find((b) => b.start > nowHM)
  return next ? { kind: 'next' as const, at: next.start } : { kind: 'free' as const }
}

export const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))
export const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** 회의실 색 (관리자가 고름) */
export const ROOM_COLORS = ['#007aff', '#5856d6', '#30b0c7', '#34c759', '#ff9500', '#ff2d55', '#af52de', '#8e8e93']
