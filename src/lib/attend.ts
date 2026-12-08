// 회의 참석자 · 모두 비는 시간 계산 (체험 모드와 실서비스가 함께 씀)
import type { AttendStatus, BusyEvent, DB, EventItem, Notice, Occurrence } from './types'
import { isMultiDay, occurrencesOn } from './events'
import { noticeDate, pad } from './date'
import { t } from './i18n'

/** 이 사람 줄에 보이는 일정인가 (만든 사람, 또는 초대받은 사람 — 불참도 흐리게 보인다) */
export const inRowOf = (e: EventItem, userId?: string | null) =>
  !!userId && (e.ownerId === userId || !!e.attendees?.some((a) => a.userId === userId))

/** 이 사람이 실제로 가는 일정인가 (불참은 빼고) */
export const goesTo = (e: EventItem, userId?: string | null) =>
  !!userId && (e.ownerId === userId || !!e.attendees?.some((a) => a.userId === userId && a.status !== 'declined'))

/** 이 일정에서 이 사람의 응답 (초대받지 않았으면 없음) */
export const inviteOf = (e: Pick<EventItem, 'attendees'>, userId?: string | null) =>
  e.attendees?.find((a) => a.userId === userId)

/** 동의 없이 바로 '참석' 확정할 대상인지: 가상 팀원(가상 팀장 포함) 또는 주최자와 같은 팀의 팀장 */
export function isAutoAttend(p: Pick<DB, 'users' | 'members'>, ownerId: string | null | undefined, userId: string): boolean {
  if (p.users.find((u) => u.id === userId)?.virtual) return true
  if (!ownerId) return false
  const ownerTeams = new Set(p.members.filter((m) => m.userId === ownerId && m.role !== 'pending').map((m) => m.teamId))
  return p.members.some((m) => m.userId === userId && m.role === 'leader' && ownerTeams.has(m.teamId))
}

// ───────── 팀 전체 월간 일정: 중복 합치기 ─────────
/** 이 일정에 참여하는 사람들 (주최자 + 불참 아닌 참석자, 중복 제거) */
export function peopleOf(e: Pick<EventItem, 'ownerId' | 'attendees'>, teamIds?: Set<string>): string[] {
  const out: string[] = []
  const push = (id: string) => {
    if ((!teamIds || teamIds.has(id)) && !out.includes(id)) out.push(id)
  }
  push(e.ownerId)
  for (const a of e.attendees ?? []) {
    if (a.status !== 'declined') push(a.userId)
  }
  return out
}

const dedupeKey = (e: Pick<EventItem, 'date' | 'endDate' | 'start' | 'end' | 'title' | 'category'>) =>
  isMultiDay(e)
    ? `span|${e.date}|${e.endDate}|${e.title.trim()}|${e.category}`
    : `time|${e.date}|${e.start}|${e.end}|${e.title.trim()}|${e.category}`

/** 팀 전체 월간표 하루 일정: 날짜·시간·제목·카테고리가 같은 일정은 하나로 묶고 참여자를 합친다 */
export function dedupeTeamOccurrences(list: Occurrence[], teamIds?: Set<string>): { occ: Occurrence; whoIds: string[] }[] {
  const map = new Map<string, { occ: Occurrence; whoIds: string[] }>()
  for (const occ of list) {
    const k = dedupeKey(occ)
    const people = peopleOf(occ, teamIds)
    const hit = map.get(k)
    if (hit) {
      for (const id of people) if (!hit.whoIds.includes(id)) hit.whoIds.push(id)
    } else {
      map.set(k, { occ, whoIds: people })
    }
  }
  return [...map.values()]
}

/** 팀 전체 월간표 여러 날(종일) 막대: 기간·제목·카테고리가 같은 막대는 하나로 묶는다 */
export function dedupeTeamSpans(spans: EventItem[], teamIds?: Set<string>): { e: EventItem; whoIds: string[] }[] {
  const map = new Map<string, { e: EventItem; whoIds: string[] }>()
  for (const e of spans) {
    const k = dedupeKey(e)
    const people = peopleOf(e, teamIds)
    const hit = map.get(k)
    if (hit) {
      for (const id of people) if (!hit.whoIds.includes(id)) hit.whoIds.push(id)
    } else {
      map.set(k, { e, whoIds: people })
    }
  }
  return [...map.values()]
}

/** 참여자 이름 요약: 1명 "김하늘" · 2명 "김하늘·박서준" · 3명 이상 "김하늘 외 2명" */
export function whoSummary(whoIds: string[], nameOf: (id: string) => string): string {
  if (whoIds.length === 0) return ''
  if (whoIds.length === 1) return nameOf(whoIds[0])
  if (whoIds.length === 2) return `${nameOf(whoIds[0])}·${nameOf(whoIds[1])}`
  return t('{name} 외 {n}명', { name: nameOf(whoIds[0]), n: whoIds.length - 1 })
}

// ───────── 모두 비는 시간 ─────────
/** 찾는 시간: 9시 ~ 18시, 점심 12~13시는 뺀다 */
export const DAY_FROM = 9 * 60
export const DAY_TO = 18 * 60
export const LUNCH: [number, number] = [12 * 60, 13 * 60]

export const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))
export const fmtMin = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
const ceil30 = (m: number) => Math.ceil(m / 30) * 30

/** 한 날의 바쁜 구간들 [시작분, 끝분]. 여러 날 일정(휴가·출장 등)은 하루 전체가 바쁨 */
export function busyOn(busy: BusyEvent[], date: string, skipId?: string): [number, number][] {
  const evs = busy
    .filter((b) => b.id !== skipId)
    .map((b): EventItem => ({
      id: b.id + ':' + b.userId, ownerId: b.userId, title: '', date: b.date, endDate: b.endDate,
      start: b.start, end: b.end, repeat: b.repeat, until: b.until, place: '', category: b.category, shared: true,
    }))
  return occurrencesOn(evs, date).map((o): [number, number] => (isMultiDay(o) ? [0, 24 * 60] : [toMin(o.start), toMin(o.end)]))
}

/** 모두 비어 있는 구간 (점심 빼고, dur 분 이상인 것만). 시작은 30분 단위로 맞춘다 */
export function freeRanges(blocks: [number, number][], dur: number, notBefore = 0): [number, number][] {
  let segs: [number, number][] = [[Math.max(DAY_FROM, notBefore), DAY_TO]]
  for (const [a, b] of [...blocks, LUNCH]) {
    segs = segs.flatMap(([x, y]): [number, number][] =>
      b <= x || a >= y ? [[x, y]] : [...(a > x ? [[x, a] as [number, number]] : []), ...(b < y ? [[b, y] as [number, number]] : [])])
  }
  return segs.map(([x, y]): [number, number] => [ceil30(x), y]).filter(([x, y]) => y - x >= dur)
}

// ───────── 체험 모드: 서버(migration_034)가 하는 알림을 흉내 낸다 ─────────
const when = (e: Pick<EventItem, 'date' | 'endDate' | 'start' | 'end'>) =>
  isMultiDay(e) ? `${e.endDate! > e.date ? `${noticeDate(e.date)}–${noticeDate(e.endDate!)}` : noticeDate(e.date)} 종일` : `${noticeDate(e.date)} ${e.start}–${e.end}`
const note = (userId: string, kind: Notice['kind'], text: string, eventId?: string): Notice =>
  ({ id: 'n_' + Math.random().toString(36).slice(2, 10), userId, kind, text, eventId, read: false, createdAt: Date.now() })

/**
 * 일정이 생기거나·바뀌거나·지워진 뒤 참석자 알림을 만든다.
 * - 새로 들어온 참석자: 초대 알림
 * - 시간이 바뀜: 모두 응답 대기로 돌리고 알림
 * - 지워짐: 불참하지 않은 참석자에게 취소 알림
 */
export function syncMeeting(p: DB, before: EventItem | undefined, after: EventItem | undefined): DB {
  const ownerId = (after ?? before)?.ownerId
  const name = p.users.find((u) => u.id === ownerId)?.name ?? ''
  const isVirt = (u: string) => !!p.users.find((x) => x.id === u)?.virtual
  const fresh: Notice[] = []
  let events = p.events
  if (after) {
    const old = new Set((before?.attendees ?? []).map((a) => a.userId))
    for (const a of after.attendees ?? []) {
      if (!old.has(a.userId) && !isVirt(a.userId) && a.userId !== p.currentUserId) fresh.push(note(a.userId, 'invite', `${name}님이 회의에 초대했어요: ${after.title} (${when(after)})`, after.id))
    }
    const moved = before && (before.date !== after.date || before.start !== after.start || before.end !== after.end || (before.endDate ?? '') !== (after.endDate ?? ''))
    if (moved && after.attendees?.length) {
      events = events.map((e) => (e.id === after.id
        ? { ...e, attendees: e.attendees?.map((a) => ({ ...a, status: (a.userId === p.currentUserId || isAutoAttend(p, after.ownerId, a.userId) ? 'accepted' : 'pending') as AttendStatus })) }
        : e))
      for (const a of (before!.attendees ?? []).filter((x) => !isVirt(x.userId) && x.userId !== p.currentUserId && after.attendees!.some((y) => y.userId === x.userId))) {
        fresh.push(note(a.userId, 'invite', `${name}님이 회의 시간을 바꿨어요: ${after.title} (${when(before!)} → ${when(after)})`, after.id))
      }
    } else if (before && after.attendees?.length && (before.title !== after.title || (before.place ?? '') !== (after.place ?? ''))) {
      // 제목·장소만 바뀌면: 응답은 그대로, 바뀐 점만 알린다 (불참한 사람·가상 팀원·변경한 본인 제외) — 서버 private.on_meeting_moved 와 같음
      const what = [
        before.title !== after.title ? `제목: ${before.title} → ${after.title}` : '',
        (before.place ?? '') !== (after.place ?? '') ? `장소: ${before.place || '없음'} → ${after.place || '없음'}` : '',
      ].filter(Boolean).join(' · ')
      for (const a of (before.attendees ?? []).filter((x) => x.status !== 'declined' && !isVirt(x.userId) && x.userId !== p.currentUserId && after.attendees!.some((y) => y.userId === x.userId))) {
        fresh.push(note(a.userId, 'invite', `${name}님이 회의 내용을 바꿨어요: ${after.title} (${what})`, after.id))
      }
    }
  } else if (before) {
    for (const a of (before.attendees ?? []).filter((x) => x.status !== 'declined' && !isVirt(x.userId) && x.userId !== p.currentUserId)) {
      fresh.push(note(a.userId, 'invite', `${name}님이 회의를 취소했어요: ${before.title} (${when(before)})`))
    }
  }
  if (fresh.length === 0 && events === p.events) return p
  return { ...p, events, notices: [...fresh, ...p.notices].slice(0, 200) }
}

/** 체험 모드: 참석 / 불참 응답. 불참이면 만든 사람에게 알림 */
export function respondDemo(p: DB, eventId: string, status: 'accepted' | 'declined'): DB {
  const me = p.currentUserId
  const e = p.events.find((x) => x.id === eventId)
  const mine = e && inviteOf(e, me)
  if (!e || !me || !mine) return p
  const name = p.users.find((u) => u.id === me)?.name ?? ''
  const notices = p.notices.map((n) => (n.userId === me && n.eventId === eventId && n.kind === 'invite' ? { ...n, read: true } : n))
  return {
    ...p,
    events: p.events.map((x) => (x.id === eventId ? { ...x, attendees: x.attendees!.map((a) => (a.userId === me ? { ...a, status } : a)) } : x)),
    notices: status === 'declined' && mine.status !== 'declined' && !p.users.find((u) => u.id === e.ownerId)?.virtual
      ? [note(e.ownerId, 'decline', `${name}님이 회의에 불참해요: ${e.title} (${when(e)})`, e.id), ...notices]
      : notices,
  }
}

// ───────── 업무 배정 ─────────
/** 두 날짜 사이 날 수 (b - a) */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00') - Date.parse(a + 'T00:00:00')) / 86400000)

/** 마감까지 상태: 끝남 · 지남(n일) · 오늘 · D-n · 마감 없음 */
export function dueState(t: { done: boolean; dueDate?: string }, today: string): { kind: 'done' | 'late' | 'today' | 'soon' | 'none'; days: number } {
  if (t.done) return { kind: 'done', days: 0 }
  if (!t.dueDate) return { kind: 'none', days: 0 }
  const d = daysBetween(today, t.dueDate)
  return { kind: d < 0 ? 'late' : d === 0 ? 'today' : 'soon', days: Math.abs(d) }
}
