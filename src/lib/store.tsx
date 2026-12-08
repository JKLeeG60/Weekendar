/**
 * 임시 데이터 계층 (localStorage).
 * 이 파일의 액션 시그니처를 그대로 두고 내부만 Supabase 호출로 교체하면 화면 코드는 바뀌지 않는다.
 * 권한 규칙(To-do 비공개, 공유 ON 일정만 노출 등)은 selectors 와 액션에서 흉내 내며,
 * 실제 서비스에서는 DB 의 RLS 가 강제한다.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { chatCounts, chatScope, dmPeer, dmThreads, inviteNotice, leaveNotice, parseMentions, roomThreads, type RoomThread } from './chat'
import type {
  Absence,
  AbsenceKind,
  Attendee,
  AutoApprove,
  BriefDays,
  BusyEvent,
  Category,
  ChangeRequest,
  DB,
  EventItem,
  Member,
  Message,
  FileMeta,
  MeetingRoom,
  RoomBooking,
  MemoPage,
  MyTeam,
  ChatRef,
  ChatPin,
  ScheduledMessage,
  Notice,
  RequestPayload,
  Role,
  Team,
  Todo,
  User,
} from './types'
import { MAX_TEAMS } from './types'
import { addDays, isWeekend, mondayOf, noticeDate, toStr, todayStr, weekendVisible } from './date'
import { t as tr } from './i18n'
import { useTyping, type TypingSignal } from './typing'
import { TERMS_VERSION } from './legal'
import { changeOf } from './confirm'
import { goesTo, isAutoAttend, respondDemo, syncMeeting } from './attend'
import { fromMd, mdPreview, parentsOf, SHARE_MAX, toMd, treeOf } from './memoShare'
import { absenceEvent, absenceNoticeText, approversOf, autoCovers, canApprove, cancelNeedsOk, countDays, DEFAULT_LEAVE, deducts, isHalf, leaveSummary, overlaps } from './absence'

const KEY = 'weekendar-v1'
export const uid = () => Math.random().toString(36).slice(2, 10)

/** 평일이면 오늘, 주말이면 다음 주 월요일 (토·일을 표시하는 팀이면 그대로 오늘) */
export function initialDate(): string {
  const t = todayStr()
  return isWeekend(t) && !weekendVisible() ? addDays(mondayOf(t), 7) : t
}

/** 체험 모드: 이 사람이 지금 보고 있는 팀의 구성원 줄 (여러 팀이면 고른 팀, 없으면 승인된 첫 팀) */
function currentRow(p: DB, userId: string | null): Member | undefined {
  if (!userId) return undefined
  const rows = p.members.filter((m) => m.userId === userId)
  const want = p.currentTeams?.[userId]
  return rows.find((m) => m.teamId === want && m.role !== 'pending') ?? rows.find((m) => m.role !== 'pending') ?? rows[0]
}

/**
 * 팀장이 팀에 공유한 일정을 고쳤으면: "변경" 표시를 남기고, 이전 확인을 지우고, 팀원에게 알림을 보낸다.
 * (실서비스에서는 DB 의 migration_023 트리거가 같은 일을 한다)
 */
function flagLeaderChanges(p: DB, before: EventItem[], after: EventItem[]): DB {
  const today = todayStr()
  let confirms = p.confirms ?? []
  let notices = p.notices
  const events = after.map((e) => {
    const old = before.find((x) => x.id === e.id)
    // 그 사람이 팀장인 팀들 (여러 팀에 속할 수 있음)
    const leadTeams = p.members.filter((m) => m.userId === e.ownerId && m.role === 'leader').map((m) => m.teamId)
    if (!old || old === e || leadTeams.length === 0) return e
    const ch = changeOf(old, e)
    if (!ch) return e
    // 이미 지난 일정(반복 아님)을 고치는 것은 알리지 않는다
    if (e.repeat === 'none' && (e.endDate ?? e.date) < today && (old.endDate ?? old.date) < today) return e
    const name = p.users.find((u) => u.id === e.ownerId)?.name ?? ''
    confirms = confirms.filter((c) => c.eventId !== e.id)
    notices = [
      ...[...new Map(p.members
        .filter((m) => leadTeams.includes(m.teamId) && m.role === 'member' && m.userId !== e.ownerId)
        .map((m) => [m.userId, m])).values()]
        .map((m): Notice => ({ id: uid(), userId: m.userId, kind: 'confirm', text: ch.noticeText(name), eventId: e.id, read: false, createdAt: Date.now() })),
      ...notices.map((n) => (n.kind === 'confirm' && n.eventId === e.id ? { ...n, read: true } : n)),
    ].slice(0, 200)
    return { ...e, changedAt: Date.now(), changeText: ch.changeText }
  })
  return { ...p, events, confirms, notices }
}

/** 체험 모드 알림 하나 */
function demoNotice(userId: string, kind: Notice['kind'], text: string): Notice {
  return { id: 'n_' + Math.random().toString(36).slice(2, 10), userId, kind, text, read: false, createdAt: Date.now() }
}

/** 체험 모드: 휴가·출장 승인 (일정을 만들고 "승인"으로) — 서버 private.absence_apply 와 같은 일 */
function applyAbsence(p: DB, id: string, by: string | undefined, auto: boolean): DB {
  const a = (p.absences ?? []).find((x) => x.id === id)
  if (!a) return p
  const ev: EventItem = { id: uid(), ownerId: a.userId, ...absenceEvent(a) }
  return { ...p, events: [...p.events, ev], absences: (p.absences ?? []).map((x) => (x.id === id ? { ...x, status: 'approved' as const, decidedBy: by, auto, eventId: ev.id } : x)) }
}
/** 승인자에게 보내는 취소 알림 */
function cancelNotices(p: DB, a: Absence): Notice[] {
  const name = p.users.find((u) => u.id === a.userId)?.name ?? ''
  const text = `${name}님이 ${a.kind === 'trip' ? '출장' : '휴가'} 신청을 취소했어요: ${absenceNoticeText(a)}`
  return approversOf(p.members, a.teamId, a.userId).map((u) => ({ ...demoNotice(u, 'absence', text), absenceId: a.id }))
}
/** 승인으로 생긴 일정을 지우면 신청도 "취소" (연차가 돌아온다) */
function cancelByEvent(p: DB, eventId: string): DB {
  const a = (p.absences ?? []).find((x) => x.eventId === eventId && x.status === 'approved')
  if (!a) return p
  return { ...p, absences: (p.absences ?? []).map((x) => (x.id === a.id ? { ...x, status: 'canceled' as const } : x)), notices: [...cancelNotices(p, a), ...p.notices] }
}

/** 참석자 목록 정리: 주최자는 빼고, 이미 있던 사람은 응답을 그대로, 새 사람은 나·가상 팀원·팀장이면 바로 '참석', 아니면 '응답 대기' */
function cleanAttendees(p: DB, list: Attendee[] | undefined, ownerId: string | null, prev: Attendee[]): Attendee[] | undefined {
  const out = (list ?? []).filter((a) => a.userId !== ownerId)
    .map((a) => ({
      userId: a.userId,
      status: prev.find((x) => x.userId === a.userId)?.status
        ?? (a.userId === p.currentUserId || isAutoAttend(p, ownerId, a.userId) ? ('accepted' as const) : ('pending' as const)),
    }))
  return out.length ? out : undefined
}

function seed(): DB {
  const sel = initialDate()
  const mon = mondayOf(sel)
  const d = (i: number) => addDays(mon, i)
  const teamId = 't_marketing'

  const users: User[] = [
    { id: 'u_leader', name: '박서준', email: 'seojun.park@example.com', officePhone: '02-1234-5600', mobilePhone: '010-5555-0101', officeLocation: '본관 5층 팀장실' },
    { id: 'u_admin', name: '김하늘', email: 'haneul.kim@example.com', officePhone: '02-1234-5678', mobilePhone: '010-1234-5678', officeLocation: '본관 5층 502호' },
    { id: 'u_m2', name: '이민재', email: 'minjae.lee@example.com' },
    { id: 'u_m3', name: '최유리', email: 'yuri.choi@example.com' },
    { id: 'u_m4', name: '정다은', email: 'daeun.jung@example.com' },
    { id: 'u_m5', name: '한지호', email: 'jiho.han@example.com' },
    { id: 'u_p1', name: '오지훈', email: 'jihoon.oh@example.com' },
    { id: 'u_new', name: '신규 사용자', email: 'new.user@example.com' },
    // 상위 팀(사업본부) 예시: 본부장 + 각 팀 팀장
    { id: 'u_exec', name: '최현우', email: 'hyunwoo.choi@example.com' },
    { id: 'u_sales', name: '이도윤', email: 'doyun.lee@example.com' },
    { id: 'u_design', name: '한서연', email: 'seoyeon.han@example.com' },
  ]
  const teams: Team[] = [
    { id: teamId, name: '마케팅팀', inviteCode: 'WKND-2026' },
    { id: 't_biz', name: '사업본부', inviteCode: 'WKND-BIZ1' },
  ]
  const mk = (userId: string, role: Role, title: string, sort: number, isAdmin = false): Member => ({
    userId, teamId, role, isAdmin, title, sort,
  })
  const members: Member[] = [
    mk('u_leader', 'leader', '팀장', 0),
    mk('u_admin', 'member', '차장', 1, true),
    mk('u_m2', 'member', '과장', 2),
    mk('u_m3', 'member', '대리', 3),
    mk('u_m4', 'member', '사원', 4),
    mk('u_m5', 'member', '사원', 5),
    mk('u_p1', 'pending', '', 99),
    // 사업본부: 박서준(마케팅팀장)은 마케팅팀과 사업본부 두 팀에 속한다
    { userId: 'u_exec', teamId: 't_biz', role: 'leader', isAdmin: true, title: '', sort: 0 },
    { userId: 'u_leader', teamId: 't_biz', role: 'member', isAdmin: false, title: '마케팅팀장', sort: 1 },
    { userId: 'u_sales', teamId: 't_biz', role: 'member', isAdmin: false, title: '영업팀장', sort: 2 },
    { userId: 'u_design', teamId: 't_biz', role: 'member', isAdmin: false, title: '디자인팀장', sort: 3 },
  ]

  const ev = (
    ownerId: string, date: string, start: string, end: string, title: string,
    category: Category, shared = true, place = '', repeat: EventItem['repeat'] = 'none',
  ): EventItem => ({ id: uid(), ownerId, date, start, end, title, place, category, shared, repeat })

  const events: EventItem[] = [
    ev('u_leader', d(0), '09:30', '10:30', '팀 주간회의', 'meeting', true, '회의실 A', 'weekly'),
    ev('u_leader', d(1), '14:00', '15:30', '임원 보고', 'work', true, '대회의실'),
    ev('u_leader', d(2), '10:00', '15:00', '고객사 미팅', 'outside', true, '강남 고객사'),
    ev('u_leader', d(3), '15:00', '16:00', '팀원 1:1 면담', 'meeting', true, '소회의실 B'),
    ev('u_leader', d(4), '11:00', '12:00', '분기 목표 점검', 'meeting', true, '회의실 A'),

    ev('u_admin', d(0), '12:00', '13:00', '점심 약속', 'personal', false),
    ev('u_admin', d(1), '10:00', '11:30', '캠페인 기획 회의', 'meeting', true, '회의실 C'),
    ev('u_admin', d(1), '15:00', '16:00', '예산 검토', 'work', true),
    ev('u_admin', d(1), '19:00', '20:00', '치과 예약', 'personal', false),
    ev('u_admin', d(2), '09:00', '18:00', '연차 휴가', 'leave'),
    ev('u_admin', d(3), '13:30', '15:00', '광고 대행사 미팅', 'meeting', true, '회의실 A'),

    ev('u_m2', d(0), '11:00', '12:00', '콘텐츠 리뷰', 'meeting', true, '회의실 C'),
    ev('u_m2', d(1), '09:00', '18:00', '부산 출장', 'trip', true, '부산 지사'),
    ev('u_m2', d(2), '09:00', '18:00', '부산 출장', 'trip', true, '부산 지사'),
    ev('u_m2', d(3), '14:00', '16:00', '성과 보고서 작성', 'work'),

    ev('u_m3', d(0), '14:00', '15:00', 'SNS 운영 점검', 'work'),
    ev('u_m3', d(1), '10:30', '12:00', '인플루언서 미팅', 'outside', true, '성수동'),
    ev('u_m3', d(1), '13:00', '14:00', '촬영 준비', 'work'),
    ev('u_m3', d(1), '15:00', '16:00', '콘텐츠 캘린더 정리', 'work'),
    ev('u_m3', d(1), '16:30', '17:30', '주간 성과 공유', 'meeting', true, '회의실 B'),
    ev('u_m3', d(3), '14:00', '18:00', '오후 반차', 'halfday'),

    ev('u_m4', d(2), '09:00', '18:00', '직무 교육', 'training', true, '본사 교육장'),
    ev('u_m4', d(4), '10:00', '12:00', '데이터 정리', 'work'),

    ev('u_m5', d(0), '13:00', '17:00', '촬영 현장', 'outside', true, '파주 스튜디오'),
    ev('u_m5', d(3), '15:00', '16:00', '시안 리뷰', 'meeting', true, '회의실 C'),
    ev('u_m5', d(4), '09:00', '13:00', '오전 반차', 'halfday'),

    ev('u_exec', d(0), '08:30', '09:30', '본부 주간회의', 'meeting', true, '대회의실'),
    ev('u_exec', d(2), '10:00', '12:00', '경영 회의', 'meeting', true, '본사 18층'),
    ev('u_exec', d(4), '14:00', '16:00', '협력사 방문', 'outside', true, '판교'),
    ev('u_sales', d(0), '11:00', '12:00', '영업 실적 점검', 'meeting', true, '회의실 B'),
    ev('u_sales', d(1), '09:00', '18:00', '부산 출장', 'trip', true, '부산 지사'),
    ev('u_sales', d(3), '14:00', '15:30', '고객사 제안', 'outside', true, '여의도'),
    ev('u_design', d(1), '13:00', '14:00', '브랜드 가이드 리뷰', 'meeting', true, '디자인실'),
    ev('u_design', d(3), '14:00', '18:00', '오후 반차', 'halfday'),
  ]

  const requests: ChangeRequest[] = [
    {
      id: 'r_seed1', requesterId: 'u_m2', leaderId: 'u_leader', type: 'add',
      payload: { title: '신규 캠페인 킥오프', date: d(3), start: '16:30', end: '17:30', place: '소회의실 B' },
      status: 'pending', createdAt: Date.now() - 1000 * 60 * 25,
    },
  ]

  const todos: Todo[] = [
    { id: uid(), ownerId: 'u_admin', text: '예산안 초안 마무리', date: sel, done: false, priority: true },
    { id: uid(), ownerId: 'u_admin', text: '광고 대행사 견적 비교', date: sel, done: false, priority: false },
    { id: uid(), ownerId: 'u_admin', text: '주간 보고서 제출', date: sel, done: true, priority: false },
    { id: uid(), ownerId: 'u_admin', text: '캠페인 일정표 공유', date: sel, done: false, priority: false },
    { id: uid(), ownerId: 'u_admin', text: 'KPI 대시보드 점검', date: addDays(sel, -1), done: false, priority: false },
    { id: uid(), ownerId: 'u_leader', text: '임원 보고 자료 검토', date: sel, done: false, priority: true },
  ]

  const notices: Notice[] = [
    {
      id: uid(), userId: 'u_leader', kind: 'request', refId: 'r_seed1', read: false,
      text: '이민재님이 일정 추가를 요청했습니다.', createdAt: Date.now() - 1000 * 60 * 25,
    },
    {
      id: uid(), userId: 'u_admin', kind: 'join', read: false,
      text: '오지훈님이 팀 참여를 요청했습니다.', createdAt: Date.now() - 1000 * 60 * 60,
    },
  ]

  // 팀 대화 예시 (지난 대화 + 안 읽은 대화 3개, 그중 1개는 최유리 호출)
  const ago = (min: number) => Date.now() - min * 60000
  const msg = (authorId: string, body: string, min: number, extra: Partial<Message> = {}): Message => ({
    id: uid(), teamId, authorId, body, mentions: [], mentionAll: false, createdAt: ago(min), ...extra,
  })
  const messages: Message[] = [
    msg('u_admin', '이번 주 캠페인 일정표 공유드렸어요. 확인 부탁드려요!', 180),
    msg('u_m4', '확인했습니다 🙂', 175),
    msg('u_leader', '목요일 고객사 미팅 시간 조금 당겨도 될까요?', 25),
    msg('u_admin', '저는 오전 다 괜찮아요', 22),
    msg('u_leader', '@최유리 인플루언서 미팅 끝나고 결과 공유 부탁해요', 18, { mentions: ['u_m3'] }),
    // 1:1 대화 예시 (박서준 ↔ 김하늘)
    msg('u_admin', '팀장님, 다음 주 예산 검토 자료 미리 드릴까요?', 95, { toId: 'u_leader' }),
    msg('u_leader', '네 좋아요. 목요일 전까지만 주세요 👍', 12, { toId: 'u_admin' }),
  ]
  const chatReads: Record<string, number> = Object.fromEntries(users.map((u) => [u.id, ago(60)]))
  // 답장·이모지 반응 예시
  messages[3].replyTo = messages[2].id
  const reactions: Record<string, Record<string, string>> = {
    [messages[0].id]: { u_m4: '👍', u_leader: '👍' },
    [messages[3].id]: { u_leader: '🙏' },
  }

  // 그룹 대화방 예시: 김하늘 · 박서준 · 최유리 · 정다은
  const roomId = uid()
  const joined = ago(120)
  const rooms = [{
    id: roomId, teamId,
    members: ['u_admin', 'u_leader', 'u_m3', 'u_m4'].map((userId) => ({ userId, joinedAt: joined, lastReadAt: userId === 'u_admin' ? ago(30) : ago(5) })),
  }]
  messages.push(
    { ...msg('u_admin', inviteNotice('김하늘', ['박서준', '최유리', '정다은']), 120), roomId, system: true },
    msg('u_leader', '목요일 고객사 발표 자료는 이 방에서 정리해요', 40, { roomId }),
    msg('u_m4', '네, 초안 오늘 오후에 올릴게요', 8, { roomId }),
  )

  // 메모 보내기 예시: 박서준이 팀 대화로 회의록 메모를 보냄 (받은 사람은 "내 메모에 추가")
  const memoMd = toMd([
    { title: '12월 캠페인 회의록', depth: 0, body: '참석: 박서준, 김하늘, 최유리\n\n## 결정 사항\n\n- 인플루언서 3명 섭외 (12. 10.까지)\n- 예산 1차안 금요일 공유\n\n- [ ] 촬영 장소 후보 정리\n- [x] 광고 대행사 견적 요청' },
    { title: '촬영 장소 후보', depth: 1, body: '- 성수동 스튜디오\n- 파주 스튜디오' },
    { title: '예산 메모', depth: 1, body: '| 항목 | 금액 |\n| --- | --- |\n| 인플루언서 | 600만 원 |\n| 촬영 | 300만 원 |' },
  ], '제목 없음')
  const memoShares = { 'memo-seed': memoMd }
  messages.push(msg('u_leader', '어제 회의록 메모로 보내요. 각자 메모에 추가해 두세요!', 7))
  messages.push(msg('u_leader', '', 6, { file: { id: 'memo-seed', name: '12월 캠페인 회의록.md', size: new Blob([memoMd]).size, mime: 'text/markdown', memo: { count: 2, preview: '참석: 박서준, 김하늘, 최유리' } } }))

  // 휴가·출장 신청 예시: 이미 있는 휴가·반차·출장 일정은 승인된 신청으로, 최유리의 다음 주 연차는 승인 대기
  const absences: Absence[] = []
  const inTeam = (u: string) => members.some((m) => m.userId === u && m.teamId === teamId && m.role !== 'pending')
  for (const e of events) {
    if (!inTeam(e.ownerId) || !(e.category === 'leave' || e.category === 'halfday' || e.category === 'trip')) continue
    const kind: AbsenceKind = e.category === 'trip' ? 'trip' : e.category === 'halfday' ? (e.start < '12:00' ? 'am' : 'pm') : 'annual'
    absences.push({ id: uid(), teamId, userId: e.ownerId, kind, date: e.date, place: e.place, reason: '', days: kind === 'am' || kind === 'pm' ? 0.5 : 1, status: 'approved', decidedBy: e.ownerId === 'u_leader' ? 'u_admin' : 'u_leader', eventId: e.id, createdAt: ago(60 * 24 * 7) })
  }
  // 지난달 출장 · 연차 기록
  const past = (i: number, title: string, cat: Category, place = '') => { const e = ev('u_m3', d(i), '09:00', '18:00', title, cat, true, place); events.push(e); return e }
  const p1 = past(-17, '출장', 'trip', '판교'), p2 = past(-24, '연차', 'leave')
  absences.push(
    { id: uid(), teamId, userId: 'u_m3', kind: 'trip', date: p1.date, place: '판교', reason: '파트너사 미팅', days: 1, status: 'approved', decidedBy: 'u_leader', eventId: p1.id, createdAt: ago(60 * 24 * 20) },
    { id: uid(), teamId, userId: 'u_m3', kind: 'annual', date: p2.date, place: '', reason: '개인 사유', days: 1, status: 'approved', decidedBy: 'u_leader', eventId: p2.id, createdAt: ago(60 * 24 * 30) },
  )
  const wait: Absence = { id: uid(), teamId, userId: 'u_m3', kind: 'annual', date: d(9), endDate: d(10), place: '', reason: '가족 여행', days: 2, status: 'pending', createdAt: ago(40) }
  absences.unshift(wait)
  for (const u of ['u_leader', 'u_admin']) notices.push({ id: uid(), userId: u, kind: 'absence', absenceId: wait.id, read: false, text: `최유리님이 휴가를 신청했어요: ${absenceNoticeText(wait)}`, createdAt: ago(40) })

  // 회의실 (체험용): 일정 장소가 회의실 이름과 같으면 그 회의실을 예약한 것으로
  const meetingRooms: MeetingRoom[] = [
    { id: 'rm_big', teamId, name: '대회의실', capacity: 12, color: '#5856d6', equipment: 'TV · 화상회의', position: 0 },
    { id: 'rm_a', teamId, name: '회의실 A', capacity: 6, color: '#007aff', equipment: 'TV', position: 1 },
    { id: 'rm_b', teamId, name: '소회의실 B', capacity: 4, color: '#30b0c7', equipment: '', position: 2 },
    { id: 'rm_c', teamId, name: '회의실 C', capacity: 4, color: '#ff9500', equipment: '화이트보드', position: 3 },
  ]
  const roomOf = new Map(meetingRooms.map((r) => [r.name, r.id]))
  const teamUsers = new Set(members.filter((m) => m.teamId === teamId).map((m) => m.userId))
  const linked = events.map((e) => (roomOf.has(e.place) && teamUsers.has(e.ownerId) && !(e.endDate && e.endDate >= e.date) ? { ...e, roomId: roomOf.get(e.place) } : e))
  return { users, teams, members, events: linked, requests, todos, notices, messages, chatReads, messageReads: {}, reactions, rooms, absences, meetingRooms, memoShares, currentUserId: null }
}

function load(): DB {
  try {
    if (new URLSearchParams(location.search).has('reset')) localStorage.removeItem(KEY)
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const db = JSON.parse(raw) as DB
      // 예전에 저장된 체험 데이터에는 대화가 없을 수 있다
      return { ...db, messages: db.messages ?? [], chatReads: db.chatReads ?? {}, messageReads: db.messageReads ?? {}, dmReads: db.dmReads ?? {} }
    }
  } catch {
    /* 저장소를 못 읽으면 새로 시작 */
  }
  return seed()
}

export interface Store {
  /** demo = 브라우저 저장 체험 모드, cloud = Supabase */
  mode: 'demo' | 'cloud'
  /** 최신 내용 다시 불러오기 (휴대폰에서 아래로 당겨 새로고침) */
  refresh: () => Promise<void>
  loading: boolean
  loginGoogle: () => void
  db: DB
  me: User | null
  myMember: Member | undefined
  team: Team | undefined
  isAdmin: boolean
  isLeader: boolean
  /** 표에 표시되는 구성원 (팀장 먼저, 이후 sort 순) */
  tableMembers: Member[]
  /** 대화·참석자 고르기에 쓰는 구성원 (가상 팀원 제외) */
  chatMembers: Member[]
  /** 이 사람의 일정을 내가 대신 관리할 수 있는지 (가상 팀원 + 내가 관리자·팀장) */
  canManage: (userId: string) => boolean
  userOf: (id: string) => User
  unreadCount: number
  // 인증/온보딩
  login: (userId: string) => void
  logout: () => void
  /** 처음 사용 안내를 봤다고 기록 */
  finishTutorial: () => void
  /** 설정: 못 끝낸 할 일을 다음 날로 넘기기 (계정에 저장) */
  setTodoCarry: (on: boolean) => void
  /** 아침 브리핑 설정 (켜기·시각·요일) */
  setBriefing: (patch: { on?: boolean; time?: string; days?: BriefDays }) => void
  /** 설정: 내 단축키 저장 (바꾼 것만, 빈 값이면 모두 기본값) */
  setShortcuts: (map: Record<string, string>) => void
  /** 내 프로필 고치기: 이름 · 사무실 전화 · 휴대전화 · 사무실 위치 */
  updateProfile: (patch: Partial<Pick<User, 'name' | 'officePhone' | 'mobilePhone' | 'officeLocation'>>) => void | Promise<void>
  /** 프로필 사진 바꾸기 (작게 줄인 JPEG) · null 이면 지우기. 실패하면 안내 문구 */
  setPhoto: (img: Blob | null) => string | null | Promise<string | null>
  /** 약관 동의 기록 (실서비스: 처음 로그인한 뒤 한 번) */
  agreeTerms: () => void | Promise<void>
  /** Weekendar 탈퇴: 팀에 속하지 않은 내 계정과 데이터를 지운다. 실패하면 안내 문구 */
  deleteAccount: () => string | null | Promise<string | null>
  createTeam: (name: string) => void | Promise<void>
  /** 내가 속한 팀 목록 (최대 2개, 혼자 쓰기 공간은 빼고) */
  myTeams: MyTeam[]
  /** 지금 같은 팀 화면을 켜 둔 사람들 (사용자 id) */
  online: string[]
  /** 이 대화(scope)에서 지금 입력 중인 사람들 · 입력 중 신호 보내기 (stop: 보냈거나 지웠을 때) */
  typingIn: (scope: string) => string[]
  sendTyping: (scope: string, stop?: boolean) => void
  /** 지금 혼자 쓰기 공간을 보고 있는지 */
  solo: boolean
  /** 혼자 쓰기 시작 (팀 없이 개인용으로) */
  startPersonal: () => void | Promise<void>
  /** 보고 있는 팀 바꾸기 */
  switchTeam: (teamId: string) => void | Promise<void>
  joinTeam: (code: string) => string | null | Promise<string | null>
  // 팀 관리 (관리자)
  renameTeam: (name: string) => void
  /** 대화 보관 기간(일, null = 영구). 팀 관리 권한이 있는 사람만 */
  setChatRetention: (days: number | null) => void
  /** 팀 주간표에 토·일 표시 (관리자) */
  setShowWeekend: (on: boolean) => void
  /** 우리 팀 대화가 차지하는 용량(바이트) */
  teamChatUsage: () => Promise<number>
  updateMember: (userId: string, patch: Partial<Member>) => void
  moveMember: (userId: string, dir: -1 | 1) => void
  removeMember: (userId: string) => void
  /** 가상 팀원 추가 (관리자) */
  addVirtualMember: (name: string, title: string) => void
  /** 내가 팀에서 나가기 (내 일정·할 일·대기 요청 삭제, 혼자 남은 관리자면 팀도 삭제)
   *  관리자는 newAdmin(관리자를 넘겨받을 사람)을 지정해야 나갈 수 있음 */
  leaveTeam: (newAdmin?: string) => void
  /** 관리자 넘기기: 지정한 구성원이 관리자가 되고 나는 일반 구성원이 됨 */
  transferAdmin: (userId: string) => void
  // 일정
  /** ownerId: 가상 팀원의 일정을 대신 넣을 때 그 사람 id (없으면 나) */
  addEvent: (e: Omit<EventItem, 'id' | 'ownerId'>, ownerId?: string) => void
  updateEvent: (id: string, patch: Partial<EventItem>) => void
  deleteEvent: (id: string) => void
  /** 초대받은 회의에 참석 / 불참 (불참이면 만든 사람에게 알림) */
  respondInvite: (eventId: string, status: 'accepted' | 'declined') => void | Promise<void>
  /** 고른 사람들의 바쁜 시간 (모두 비는 시간 찾기용, 제목 없음) */
  busyOf: (userIds: string[], from: string, to: string) => Promise<BusyEvent[]>
  // 회의실 (팀마다, 관리자가 관리)
  /** 지금 보는 팀의 회의실 (순서대로) */
  meetingRooms: MeetingRoom[]
  addMeetingRoom: (r: Pick<MeetingRoom, 'name' | 'capacity' | 'color' | 'equipment'>) => void
  updateMeetingRoom: (id: string, patch: Partial<Pick<MeetingRoom, 'name' | 'capacity' | 'color' | 'equipment' | 'position'>>) => void
  deleteMeetingRoom: (id: string) => void
  /** 팀의 회의실 예약 (기간 안에 걸치는 것, 반복 포함). 나만 보는 남의 일정은 제목 없이 */
  roomBookings: (from: string, to: string) => Promise<RoomBooking[]>
  /** 팀장이 바꾼 일정을 "확인했어요" (팀원) */
  confirmEvent: (id: string) => void
  // 팀장 일정 변경 요청
  createRequest: (r: Pick<ChangeRequest, 'type' | 'eventId'> & { payload: RequestPayload }) => void
  decideRequest: (id: string, accept: boolean, reason?: string) => void
  // To-do
  /** priority: 중요 표시로 바로 추가 (빠른 입력에서 "중요") */
  addTodo: (text: string, date: string, priority?: boolean) => void
  toggleTodo: (id: string) => void
  togglePriority: (id: string) => void
  /** 할 일 글 고치기 (빈 글이면 그대로) */
  renameTodo: (id: string, text: string) => void
  /** 할 일 별점 0~3 */
  setStars: (id: string, n: number) => void
  removeTodo: (id: string) => void
  /** 할 일을 다른 날로 옮기기 */
  moveTodo: (id: string, date: string) => void
  /** 업무 배정 (팀장·관리자): 담당자마다 할 일 하나씩. 실패하면 오류 글 */
  assignTask: (a: { text: string; userIds: string[]; dueDate?: string; dueTime?: string; note?: string }) => Promise<string | void>
  /** 배정한 업무의 완료를 확인하고 내 목록에서 치우기 (배정한 사람만) */
  ackAssigned: (id: string) => void
  /** 휴가·출장 신청 (지금 팀) */
  absences: Absence[]
  /** 휴가·출장 신청. 실패하면 오류 글 */
  requestAbsence: (a: { kind: AbsenceKind; date: string; endDate?: string; place?: string; reason?: string }) => Promise<string | void>
  /** 승인·반려 (팀장·관리자) */
  decideAbsence: (id: string, ok: boolean, reason?: string) => Promise<string | void>
  /** 내 신청 취소 (승인된 건은 일정도 지움) */
  cancelAbsence: (id: string) => Promise<string | void>
  /** 휴가·출장 자동 승인 (팀장·관리자) */
  setAutoApprove: (mode: AutoApprove) => void
  /** 팀원 총 연차 (팀장·관리자) */
  setLeaveTotal: (userId: string, total: number) => void
  /** 내가 배정한 업무 고치기 (담당자에게 알림) */
  editAssigned: (id: string, patch: { text?: string; dueDate?: string; dueTime?: string; note?: string }) => void
  /** 지운 할 일 되살리기 (되돌리기) */
  /** 지운 할 일 되돌리기 (하위 할 일이 있었으면 함께) */
  restoreTodo: (t: Omit<Todo, 'id' | 'ownerId'>, children?: Omit<Todo, 'id' | 'ownerId'>[]) => void
  /** 할 일 순서·상위 바꾸기 (끌어 놓기). parentId 가 null 이면 맨 위 단계로 */
  arrangeTodos: (updates: { id: string; parentId: string | null; position: number }[]) => void
  // 이번 주 목표 (할 일과 따로, 한 주에 하나, 나만 보임)
  /** week(그 주의 월요일)의 목표를 정한다. 이미 있으면 글만 바꾸고, 빈 글이면 지운다 */
  setGoal: (week: string, text: string) => void
  toggleGoal: (id: string) => void
  /** 그날 메모 불러오기 (마크다운 글, 없으면 빈 글) */
  loadMemo: (date: string) => Promise<string>
  /** 그날 메모 저장 (빈 글이면 지움). 실패하면 false */
  saveMemo: (date: string, body: string) => Promise<boolean>
  /** 내 메모 전체에서 글자 찾기 (최근 날짜부터 최대 50개) */
  findMemos: (q: string) => Promise<{ date: string; body: string }[]>
  /** 메모를 쓴 날짜들 (최근 날짜부터 최대 500개, 첫 줄 미리보기용 글 포함) */
  memoDays: () => Promise<{ date: string; body: string }[]>
  // 내가 만든 메모 (노션처럼 하위 메모, 나만 보임)
  /** 내 메모 목록 (제목·상위·순서만) */
  pages: MemoPage[]
  /** 새 메모 만들기 → 새 id. parentId 가 있으면 그 아래 맨 끝에 */
  addPage: (parentId: string | null, title?: string) => string
  renamePage: (id: string, title: string) => void
  /** 지우기 (하위 메모도 함께) */
  deletePage: (id: string) => void
  /** 순서·상위 바꾸기 (끌어 놓기) */
  arrangePages: (updates: { id: string; parentId: string | null; position: number }[]) => void
  loadPage: (id: string) => Promise<string>
  savePage: (id: string, body: string) => Promise<boolean>
  /** 고정한 일일 메모: 날짜 → 고정한 시각(ms) */
  dayPins: Record<string, number>
  /** 일일 메모·내가 만든 메모를 목록 맨 위에 고정 / 해제 */
  pinDay: (date: string, on: boolean) => void
  pinPage: (id: string, on: boolean) => void
  /** 지운 메모 되돌리기: 지우기 전의 메모들(본문 포함)을 같은 id 로 다시 넣는다 */
  restorePages: (list: MemoPage[]) => Promise<void>
  /** 메모와 하위 메모를 .md 한 파일 글로 (내려받기·보내기용) */
  memoMd: (id: string) => Promise<string>
  /** 대화로 보낼 메모 준비: 내용을 보관하고 메시지에 붙일 파일 정보를 돌려준다 (너무 길면 null) */
  packMemo: (id: string) => Promise<FileMeta | null>
  /** 일일 메모를 대화로 보낼 준비 (title 은 화면에 보이는 날짜 제목, 내용이 없거나 너무 길면 null) */
  packDay: (date: string, title: string) => Promise<FileMeta | null>
  /** 대화로 받은 메모의 .md 글 (볼 수 없거나 지워졌으면 null) */
  memoShareText: (id: string) => Promise<string | null>
  /** .md 글을 내 메모로 (하위 메모 구조 포함) → 맨 위 메모 id */
  importMemo: (md: string, fileName: string) => Promise<string | null>
  /** 내가 볼 수 있는 대화(팀·1:1·대화방)에서 글자 찾기 (최근 것부터 최대 50개, 지운 것·안내 글 제외) */
  findMessages: (q: string) => Promise<Message[]>
  /** 검색 결과로 이동할 때: 오래돼서 아직 안 불러온 메시지면 그 뒤 대화까지 불러온다 */
  revealMessage: (m: Message) => Promise<void>
  /** 대화 달력: 그 대화(scope)의 from~to 기간 날짜별 메시지 수 { 'YYYY-MM-DD': n } */
  chatDays: (scope: string, from: string, to: string) => Promise<Record<string, number>>
  /** 대화 달력: 그날 첫 메시지를 불러오고 그 id 를 돌려준다 (없으면 null) */
  revealDay: (scope: string, day: string) => Promise<string | null>
  /** "이번 주 시작" 카드를 그 주에 보여줬다고 기록 */
  finishWeekCard: (week: string) => void
  // 알림
  markAllRead: () => void
  // 팀 대화
  /** 내 팀의 대화 (오래된 것부터) */
  messages: Message[]
  chatUnread: number
  chatMentions: number
  /** toId 가 있으면 그 사람에게만 보이는 1:1 메시지 */
  sendMessage: (body: string, ref?: ChatRef, toId?: string, opts?: SendOpts) => void
  deleteMessage: (id: string) => void
  markChatRead: () => void
  // 1:1 대화
  /** 상대별 1:1 대화 (최근 대화 먼저) */
  dmThreads: { peerId: string; last: Message; unread: number }[]
  /** 1:1 대화 안 읽은 수 합계 */
  dmUnread: number
  /** 이 사람과의 1:1 대화 (오래된 것부터) */
  dmMessages: (peerId: string) => Message[]
  markDmRead: (peerId: string) => void
  // 그룹 대화방
  /** 내가 들어가 있는 대화방 (최근 대화 먼저) */
  rooms: RoomThread[]
  /** 이 방의 대화 (내가 들어온 뒤의 것만, 오래된 것부터) */
  roomMessages: (roomId: string) => Message[]
  /** 나 + 고른 사람(2명 이상)으로 새 방을 만들고 방 id 를 돌려준다 */
  createRoom: (memberIds: string[]) => Promise<string | null>
  /** 방에 사람 더하기 (들어온 사람은 그 뒤의 대화만 봄) */
  inviteToRoom: (roomId: string, memberIds: string[]) => void
  /** 방 나가기 ("○○님이 나갔어요"가 남음) */
  leaveRoom: (roomId: string) => void
  markRoomRead: (roomId: string) => void
  /** 내가 보낸 메시지의 읽음 기록 (사람 id → 읽은 시각). 남의 메시지는 빈 값 */
  getReadReceipts: (messageId: string) => Promise<Record<string, number>>
  /** 메시지 id → (사람 id → 이모지) */
  reactions: Record<string, Record<string, string>>
  /** 내 반응 달기 (emoji 가 null 이면 취소). 한 메시지에 1개만 */
  react: (messageId: string, emoji: string | null) => void
  // 대화 공지 (대화방마다 1개, 그 대화를 볼 수 있는 사람 누구나 올리고 내림)
  /** 대화방 구분(chatScope) → 공지 */
  pins: Record<string, ChatPin>
  /** 이 메시지를 그 대화방의 공지로 (있던 공지는 바뀜) */
  pinMessage: (m: Message) => void
  unpin: (scope: string) => void
  /** 공지를 내 화면에서만 지우기 (계정에 저장, 새 공지가 올라오면 다시 보임) */
  hidePin: (scope: string, messageId: string) => void
  // 예약 보내기
  /** 내가 예약해 둔 메시지 (보낼 시각 순) */
  scheduled: ScheduledMessage[]
  /** sendAt(ms)에 보내도록 예약. 실패하면 false */
  scheduleMessage: (body: string, sendAt: number, toId?: string, opts?: { replyTo?: string; roomId?: string }) => Promise<boolean>
  reschedule: (id: string, sendAt: number) => void
  /** 예약한 메시지 내용 고치기 */
  editScheduled: (id: string, body: string) => void
  cancelScheduled: (id: string) => void
  /** 예약을 지우고 바로 보내기 */
  sendScheduledNow: (id: string) => void
  // 캘린더 구독 주소 (서버 모드만, 체험 모드는 null)
  getCalendarUrl: (reset?: boolean) => Promise<string | null>
}

/** 보낼 때 덧붙이는 정보: 답장 대상, 전달 여부 */
export interface SendOpts { replyTo?: string; forwarded?: boolean; roomId?: string; sticker?: string; file?: FileMeta }

export const Ctx = createContext<Store | null>(null)
export const useStore = () => {
  const s = useContext(Ctx)
  if (!s) throw new Error('StoreProvider 필요')
  return s
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB>(load)
  const fromOtherTab = useRef(false)

  // 체험 모드 예약 보내기: 시각이 된 예약을 실제 메시지로 (실서비스에서는 서버가 1분마다 한다)
  const hasScheduled = (db.scheduled ?? []).length > 0
  useEffect(() => {
    if (!hasScheduled) return
    const tick = () => setDb((p) => {
      const now = Date.now()
      const due = (p.scheduled ?? []).filter((x) => x.sendAt <= now)
      const author = p.currentUserId
      const teamId = currentRow(p, author)?.teamId
      if (!due.length || !author || !teamId) return p
      const sent: Message[] = due.map((x) => ({
        id: uid(), teamId, authorId: author, body: x.body, mentions: x.mentions, mentionAll: x.mentionAll, createdAt: now,
        ...(x.toId ? { toId: x.toId } : {}), ...(x.roomId ? { roomId: x.roomId } : {}), ...(x.replyTo ? { replyTo: x.replyTo } : {}),
      }))
      return { ...p, messages: [...p.messages, ...sent], scheduled: (p.scheduled ?? []).filter((x) => x.sendAt > now) }
    })
    tick()
    const id = window.setInterval(tick, 5000)
    return () => window.clearInterval(id)
  }, [hasScheduled, db.scheduled])

  useEffect(() => {
    // 다른 탭에서 받은 변경은 다시 저장하지 않는다 (탭끼리 주고받기 반복 방지)
    if (fromOtherTab.current) {
      fromOtherTab.current = false
      return
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(db))
    } catch {
      /* 용량 초과 등은 무시 */
    }
  }, [db])

  // 체험 모드에서도 같은 브라우저의 다른 탭과 바로 동기화 (대화 실시간 흉내)
  useEffect(() => {
    const h = (e: StorageEvent) => {
      if (e.key !== KEY || !e.newValue) return
      try {
        const next = JSON.parse(e.newValue) as DB
        fromOtherTab.current = true
        setDb((p) => ({ ...next, messages: next.messages ?? [], chatReads: next.chatReads ?? {}, messageReads: next.messageReads ?? {}, currentUserId: p.currentUserId }))
      } catch {
        /* 무시 */
      }
    }
    window.addEventListener('storage', h)
    return () => window.removeEventListener('storage', h)
  }, [])

  // 체험 모드의 입력 중 표시: 같은 브라우저의 다른 탭과 신호를 주고받는다 (서버 없음)
  const typingBus = useRef<BroadcastChannel | null>(null)
  const typing = useTyping(db.currentUserId, useCallback((sig: TypingSignal) => { typingBus.current?.postMessage(sig) }, []))
  const receiveTyping = typing.receive
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const bus = new BroadcastChannel('weekendar-typing')
    bus.onmessage = (e) => receiveTyping(e.data as TypingSignal)
    typingBus.current = bus
    return () => { typingBus.current = null; bus.close() }
  }, [receiveTyping])

  const store = useMemo<Store>(() => {
    const userOf = (id: string) =>
      db.users.find((u) => u.id === id) ?? { id, name: tr('알 수 없음'), email: '' }
    const me = db.users.find((u) => u.id === db.currentUserId) ?? null
    const myMember = currentRow(db, db.currentUserId)
    const team = db.teams.find((t) => t.id === myMember?.teamId)
    const isPersonal = (teamId: string) => !!db.teams.find((t) => t.id === teamId)?.personal
    const solo = !!team?.personal
    const myTeams: MyTeam[] = db.members
      .filter((m) => m.userId === db.currentUserId && !isPersonal(m.teamId))
      .map((m) => ({ id: m.teamId, name: db.teams.find((t) => t.id === m.teamId)?.name ?? '', role: m.role, isAdmin: m.isAdmin, current: m.teamId === myMember?.teamId }))
    const isAdmin = !!myMember?.isAdmin
    const isLeader = myMember?.role === 'leader'

    const tableMembers = db.members
      .filter((m) => m.teamId === myMember?.teamId && (m.role === 'leader' || m.role === 'member'))
      .sort((a, b) => (a.role === 'leader' ? -1 : b.role === 'leader' ? 1 : a.sort - b.sort))
    const isVirtual = (id: string) => !!db.users.find((u) => u.id === id)?.virtual
    const chatMembers = tableMembers.filter((m) => !isVirtual(m.userId))
    const canManage = (id: string) => isVirtual(id) && (isAdmin || isLeader) && tableMembers.some((m) => m.userId === id)

    const unreadCount =
      db.notices.filter((n) => n.userId === db.currentUserId && !n.read).length

    const inTeam = db.messages
      .filter((m) => m.teamId === myMember?.teamId && myMember?.role !== 'pending')
      .sort((a, b) => a.createdAt - b.createdAt)
    const messages = inTeam.filter((m) => !m.toId && !m.roomId)
    // 1:1 대화: 내가 보냈거나 나에게 온 것만
    const meId = db.currentUserId
    const dms = inTeam.filter((m) => m.toId && (m.authorId === meId || m.toId === meId))
    const threads = dmThreads(dms, meId, db.dmReads ?? {})
    // 그룹 대화방: 내가 들어간 방, 들어온 뒤의 대화만
    const rooms = roomThreads(db.rooms ?? [], inTeam, meId, myMember?.teamId)
    const roomMessages = (roomId: string) => {
      const r = rooms.find((x) => x.id === roomId)
      return r ? inTeam.filter((m) => m.roomId === roomId && m.createdAt >= r.joinedAt) : []
    }
    // 개인 대화 탭의 안 읽은 수 = 1:1 + 그룹
    const dmUnread = threads.reduce((a, x) => a + x.unread, 0) + rooms.reduce((a, x) => a + x.unread, 0)
    const dmMessages = (peerId: string) => dms.filter((m) => dmPeer(m, meId) === peerId)
    const { unread: chatUnread, mentions: chatMentions } = chatCounts(
      messages, db.currentUserId, db.chatReads[db.currentUserId ?? ''] ?? 0,
    )
    // 대화 공지: 지운 메시지의 공지는 보이지 않게
    const pins: Record<string, ChatPin> = Object.fromEntries(
      (db.pins ?? []).filter((x) => !db.messages.find((m) => m.id === x.messageId)?.deleted).map((x) => [x.scope, x]),
    )
    const scheduled = [...(db.scheduled ?? [])].sort((a, b) => a.sendAt - b.sendAt)

    const set = (fn: (prev: DB) => DB) => setDb(fn)
    const notify = (prev: DB, userId: string, n: Omit<Notice, 'id' | 'userId' | 'read' | 'createdAt'>): Notice[] => [
      { id: uid(), userId, read: false, createdAt: Date.now(), ...n },
      ...prev.notices,
    ]

    return {
      mode: 'demo', loading: false, loginGoogle: () => {},
      pages: (db.pages ?? []).filter((x) => x.ownerId === db.currentUserId).map(({ body: _b, ...x }) => x).sort((a, b) => a.position - b.position),
      // 체험 모드는 이 기기 안에만 있어서 다시 불러올 게 없다 (표시만)
      refresh: async () => {},
      messages, chatUnread, chatMentions, dmThreads: threads, dmUnread, dmMessages, rooms, roomMessages,
      // 요청은 지금 보고 있는 팀 것만 (실서비스는 서버 권한 규칙이 팀별로 나눠 준다)
      db: { ...db, requests: db.requests.filter((r) => db.members.some((m) => m.userId === r.leaderId && m.teamId === myMember?.teamId && m.role === 'leader')) },
      me, myMember, team, myTeams, solo, isAdmin, isLeader, tableMembers, chatMembers, canManage, userOf, unreadCount,
      // 체험 모드: 나와 팀장 한 명을 접속 중으로 보여 준다
      typingIn: typing.typingIn,
      sendTyping: typing.send,
      online: [db.currentUserId, db.members.find((m) => m.teamId === myMember?.teamId && m.role === 'leader' && m.userId !== db.currentUserId)?.userId].filter((x): x is string => !!x),

      login: (userId) => set((p) => ({ ...p, currentUserId: userId })),
      logout: () => set((p) => ({ ...p, currentUserId: null })),
      finishTutorial: () =>
        set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, tutorialSeen: true } : u)) })),
      setShortcuts: (map) =>
        set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, shortcuts: map } : u)) })),
      setBriefing: ({ on, time, days }) =>
        set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, ...(on !== undefined ? { briefOn: on } : {}), ...(time ? { briefTime: time } : {}), ...(days ? { briefDays: days } : {}) } : u)) })),
      setTodoCarry: (on) =>
        set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, todoCarry: on } : u)) })),
      updateProfile: (patch) =>
        set((p) => ({
          ...p,
          users: p.users.map((u) => {
            if (u.id !== p.currentUserId) return u
            const v = { ...patch }
            if (v.name !== undefined) v.name = v.name.trim().slice(0, 50) || u.name // 이름은 비울 수 없다
            if (v.officePhone !== undefined) v.officePhone = v.officePhone.trim().slice(0, 30)
            if (v.mobilePhone !== undefined) v.mobilePhone = v.mobilePhone.trim().slice(0, 30)
            if (v.officeLocation !== undefined) v.officeLocation = v.officeLocation.trim().slice(0, 60)
            return { ...u, ...v }
          }),
        })),
      // 체험 모드: 사진은 브라우저 저장소에 글자(data 주소)로 보관한다
      setPhoto: async (img) => {
        const url = img ? await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(img) }) : undefined
        set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, photoUrl: url } : u)) }))
        return null
      },
      agreeTerms: () =>
        set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, termsVersion: TERMS_VERSION } : u)) })),
      // 탈퇴(체험): 팀에 속해 있으면 막고, 아니면 내 기록을 지우고 로그아웃
      deleteAccount: () => {
        const id = db.currentUserId
        if (!id) return null
        if (db.members.some((m) => m.userId === id && !isPersonal(m.teamId))) return tr('팀에서 먼저 나간 뒤 탈퇴할 수 있어요')
        // 혼자 쓰기 공간은 함께 정리
        const mine = new Set(db.members.filter((m) => m.userId === id).map((m) => m.teamId))
        set((p) => ({
          ...p,
          teams: p.teams.filter((t) => !mine.has(t.id)),
          members: p.members.filter((m) => !mine.has(m.teamId)),
          users: p.users.filter((u) => u.id !== id),
          events: p.events.filter((e) => e.ownerId !== id),
          todos: p.todos.filter((x) => x.ownerId !== id),
          goals: (p.goals ?? []).filter((g) => g.ownerId !== id),
          notices: p.notices.filter((n) => n.userId !== id),
          messages: p.messages.filter((m) => m.authorId !== id),
          requests: p.requests.filter((r) => r.requesterId !== id && r.leaderId !== id),
          currentUserId: null,
        }))
        return null
      },

      createTeam: (name) =>
        set((p) => {
          if (!p.currentUserId) return p
          const personalOf = (q: DB) => q.members.find((m) => m.userId === q.currentUserId && q.teams.find((t) => t.id === m.teamId)?.personal)
          // 혼자 쓰기 공간이 있으면 그 공간을 그대로 팀으로 바꾼다 (일정·할 일 유지)
          const own = personalOf(p)
          if (own) return {
            ...p,
            teams: p.teams.map((t) => (t.id === own.teamId ? { ...t, name, personal: false } : t)),
            currentTeams: { ...p.currentTeams, [p.currentUserId]: own.teamId },
          }
          if (p.members.filter((m) => m.userId === p.currentUserId && !p.teams.find((t) => t.id === m.teamId)?.personal).length >= MAX_TEAMS) return p
          const teamId = 't_' + uid()
          const code = 'WKND-' + Math.random().toString(36).slice(2, 6).toUpperCase()
          return {
            ...p,
            teams: [...p.teams, { id: teamId, name, inviteCode: code }],
            members: [
              ...p.members,
              { userId: p.currentUserId, teamId, role: 'member', isAdmin: true, title: '', sort: 1 },
            ],
            currentTeams: { ...p.currentTeams, [p.currentUserId]: teamId },
          }
        }),
      switchTeam: (teamId) =>
        set((p) => {
          const me = p.currentUserId
          if (!me || !p.members.some((m) => m.userId === me && m.teamId === teamId && m.role !== 'pending')) return p
          return { ...p, currentTeams: { ...p.currentTeams, [me]: teamId } }
        }),

      startPersonal: () =>
        set((p) => {
          const me = p.currentUserId
          if (!me || p.members.some((m) => m.userId === me && m.role !== 'pending')) return p
          const teamId = 't_' + uid()
          const code = 'WKND-' + Math.random().toString(36).slice(2, 6).toUpperCase()
          return {
            ...p,
            teams: [...p.teams, { id: teamId, name: tr('개인'), inviteCode: code, personal: true }],
            members: [...p.members, { userId: me, teamId, role: 'member', isAdmin: true, title: '', sort: 0 }],
            currentTeams: { ...p.currentTeams, [me]: teamId },
          }
        }),

      joinTeam: (code) => {
        const t = db.teams.find((x) => !x.personal && x.inviteCode.toLowerCase() === code.trim().toLowerCase())
        if (!t) return tr('초대 코드를 찾을 수 없어요. 코드를 다시 확인해주세요.')
        if (!db.currentUserId) return tr('로그인이 필요해요.')
        if (db.members.some((m) => m.userId === db.currentUserId && m.teamId === t.id))
          return tr('이미 이 팀에 참여했거나 승인을 기다리고 있어요.')
        if (db.members.filter((m) => m.userId === db.currentUserId && !isPersonal(m.teamId)).length >= MAX_TEAMS)
          return tr('팀은 최대 2개까지 참여할 수 있어요.')
        const admins = db.members.filter((m) => m.teamId === t.id && m.isAdmin)
        set((p) => ({
          ...p,
          members: [
            ...p.members,
            { userId: p.currentUserId!, teamId: t.id, role: 'pending', isAdmin: false, title: '', sort: 99 },
          ],
          notices: admins.reduce(
            (acc, a) => [
              { id: uid(), userId: a.userId, kind: 'join', read: false, createdAt: Date.now(),
                text: `${userOf(p.currentUserId!).name}님이 팀 참여를 요청했습니다.` } as Notice,
              ...acc,
            ],
            p.notices,
          ),
        }))
        return null
      },

      renameTeam: (name) =>
        set((p) => ({ ...p, teams: p.teams.map((t) => (t.id === team?.id ? { ...t, name } : t)) })),
      setChatRetention: (days) =>
        set((p) => ({ ...p, teams: p.teams.map((t) => (t.id === team?.id ? { ...t, chatRetentionDays: days } : t)) })),
      setShowWeekend: (on) =>
        set((p) => ({ ...p, teams: p.teams.map((t) => (t.id === team?.id ? { ...t, showWeekend: on } : t)) })),
      // 체험 모드: 이 기기에 저장된 우리 팀 대화의 크기로 어림한다
      teamChatUsage: async () =>
        new Blob([JSON.stringify(db.messages.filter((m) => m.teamId === team?.id))]).size,

      updateMember: (userId, patch) =>
        set((p) => {
          let members = p.members.map((m) => (m.userId === userId && m.teamId === team?.id ? { ...m, ...patch } : m))
          // 팀장은 팀당 1명: 새로 팀장이 되면 기존 팀장은 팀원으로
          if (patch.role === 'leader') {
            members = members.map((m) =>
              m.userId !== userId && m.teamId === team?.id && m.role === 'leader'
                ? { ...m, role: 'member' as Role }
                : m,
            )
          }
          // 승인된 사람은 맨 아래 순서로 배치
          if (patch.role === 'member') {
            const max = Math.max(0, ...members.filter((m) => m.teamId === team?.id && m.role === 'member' && m.userId !== userId).map((m) => m.sort))
            members = members.map((m) => (m.userId === userId && m.teamId === team?.id && m.sort === 99 ? { ...m, sort: max + 1 } : m))
          }
          // 승인된 사람에게 혼자 쓰기 공간이 있으면 정리하고, 이 팀을 보게 한다 (일정·할 일은 사람에게 붙어 있어 그대로)
          const was = p.members.find((m) => m.userId === userId && m.teamId === team?.id)
          if (was?.role === 'pending' && patch.role && patch.role !== 'pending' && team) {
            const own = new Set(members.filter((m) => m.userId === userId && p.teams.find((t) => t.id === m.teamId)?.personal).map((m) => m.teamId))
            if (own.size) return {
              ...p,
              teams: p.teams.filter((t) => !own.has(t.id)),
              members: members.filter((m) => !own.has(m.teamId)),
              currentTeams: { ...p.currentTeams, [userId]: team.id },
            }
          }
          return { ...p, members }
        }),

      moveMember: (userId, dir) =>
        set((p) => {
          const list = p.members
            .filter((m) => m.teamId === team?.id && m.role !== 'leader' && m.role !== 'pending' && m.role !== 'none')
            .sort((a, b) => a.sort - b.sort)
          const i = list.findIndex((m) => m.userId === userId)
          const j = i + dir
          if (i < 0 || j < 0 || j >= list.length) return p
          const a = list[i], b = list[j]
          return {
            ...p,
            members: p.members.map((m) =>
              m.teamId !== team?.id ? m : m.userId === a.userId ? { ...m, sort: b.sort } : m.userId === b.userId ? { ...m, sort: a.sort } : m,
            ),
          }
        }),

      // 이 팀에서만 빼고, 다른 팀에도 없을 때만 일정·할 일까지 정리
      removeMember: (userId) =>
        set((p) => {
          const members = p.members.filter((m) => !(m.userId === userId && m.teamId === team?.id))
          const gone = !members.some((m) => m.userId === userId)
          return {
            ...p,
            members,
            events: gone ? p.events.filter((e) => e.ownerId !== userId) : p.events,
            todos: gone ? p.todos.filter((t) => t.ownerId !== userId) : p.todos,
            requests: p.requests.filter((r) => r.requesterId !== userId && r.leaderId !== userId),
            // 가상 팀원은 어느 팀에도 없으면 사람 자체를 지운다
            users: gone && p.users.find((u) => u.id === userId)?.virtual ? p.users.filter((u) => u.id !== userId) : p.users,
          }
        }),

      addVirtualMember: (name, title) =>
        set((p) => {
          const n = name.trim().slice(0, 40)
          if (!n || !team || !isAdmin) return p
          const id = uid()
          const sort = p.members.filter((m) => m.teamId === team.id).reduce((a, m) => Math.max(a, m.sort), -1) + 1
          return {
            ...p,
            users: [...p.users, { id, name: n, email: '', virtual: true }],
            members: [...p.members, { userId: id, teamId: team.id, role: 'member', isAdmin: false, title: title.trim().slice(0, 20), sort, joinedAt: Date.now() }],
          }
        }),

      transferAdmin: (userId) =>
        set((p) => {
          const me = p.currentUserId
          const mm = currentRow(p, me)
          const target = p.members.find((m) => m.userId === userId && m.teamId === mm?.teamId)
          if (!me || !mm?.isAdmin || !target || target.role === 'pending') return p
          return {
            ...p,
            members: p.members.map((m) =>
              m.teamId !== mm.teamId ? m
              : m.userId === userId ? { ...m, isAdmin: true }
              : m.userId === me ? { ...m, isAdmin: false, role: m.role === 'none' ? 'member' : m.role }
              : m),
            notices: notify(p, userId, { kind: 'result', text: '관리자 권한을 넘겨받았어요. 이제 팀 관리 메뉴를 쓸 수 있어요.' }),
          }
        }),

      leaveTeam: (newAdmin) =>
        set((prev) => {
          let p = prev
          const me = p.currentUserId
          const mm0 = currentRow(p, me)
          // 관리자가 나가면서 관리자를 넘기는 경우: 먼저 넘기고 나감
          if (mm0?.isAdmin && newAdmin) {
            const target = p.members.find((m) => m.userId === newAdmin && m.teamId === mm0.teamId && m.role !== 'pending')
            if (!target) return prev
            p = {
              ...p,
              members: p.members.map((m) => (m.teamId !== mm0.teamId ? m : m.userId === newAdmin ? { ...m, isAdmin: true } : m.userId === me ? { ...m, isAdmin: false } : m)),
              notices: notify(p, newAdmin, { kind: 'result', text: '관리자 권한을 넘겨받았어요. 이제 팀 관리 메뉴를 쓸 수 있어요.' }),
            }
          }
          const mm = currentRow(p, me)
          if (!me || !mm) return prev
          const others = p.members.filter((m) => m.teamId === mm.teamId && m.userId !== me)
          if (mm.isAdmin && others.length > 0) return prev // 관리자는 다른 사람이 남아 있으면 나갈 수 없음
          const teamGone = others.length === 0
          // 이 팀에서만 나가고, 다른 팀이 남아 있으면 일정·할 일은 그대로
          const members = p.members.filter((m) => !(m.userId === me && m.teamId === mm.teamId))
          const gone = !members.some((m) => m.userId === me)
          const { [me]: _drop, ...restTeams } = p.currentTeams ?? {}
          void _drop
          return {
            ...p,
            teams: teamGone ? p.teams.filter((t) => t.id !== mm.teamId) : p.teams,
            members,
            currentTeams: restTeams,
            events: gone ? p.events.filter((e) => e.ownerId !== me) : p.events,
            todos: gone ? p.todos.filter((t) => t.ownerId !== me) : p.todos,
            requests: p.requests.filter((r) => r.requesterId !== me && r.leaderId !== me),
            messages: teamGone ? p.messages.filter((x) => x.teamId !== mm.teamId) : p.messages,
          }
        }),

      addEvent: (e, ownerId) =>
        set((p) => {
          // 가상 팀원 일정: 그 사람 이름으로, 항상 팀에 공유 (참석자는 주최자 빼고 그대로 반영)
          const owner = ownerId && canManage(ownerId) ? ownerId : p.currentUserId!
          const virt = owner !== p.currentUserId
          // 새 참석자는 나·가상 팀원·팀장이면 바로 "참석", 일반 팀원은 "응답 대기" (주최자는 빼고)
          const ev: EventItem = { ...e, id: uid(), ownerId: owner, ...(virt ? { shared: true } : {}), attendees: cleanAttendees(p, e.attendees, owner, []) }
          return syncMeeting({ ...p, events: [...p.events, ev] }, undefined, ev)
        }),
      updateEvent: (id, patch) =>
        set((p) => {
          const before = p.events.find((e) => e.id === id)
          const fix = (e: EventItem): EventItem => ({ ...e, ...patch, ...('attendees' in patch ? { attendees: cleanAttendees(p, patch.attendees, e.ownerId, e.attendees ?? []) } : {}) })
          const next = flagLeaderChanges(p, p.events, p.events.map((e) => (e.id === id ? fix(e) : e)))
          return syncMeeting(next, before, next.events.find((e) => e.id === id))
        }),
      deleteEvent: (id) => set((p) => cancelByEvent(syncMeeting({ ...p, events: p.events.filter((e) => e.id !== id) }, p.events.find((e) => e.id === id), undefined), id)),
      respondInvite: (eventId, status) => set((p) => respondDemo(p, eventId, status)),
      busyOf: async (userIds, from, to) =>
        userIds.flatMap((u) => db.events
          .filter((e) => goesTo(e, u) && e.date <= to && (e.repeat !== 'none' || (e.endDate ?? e.date) >= from) && (!e.until || e.until >= from))
          .map((e): BusyEvent => ({ id: e.id, userId: u, date: e.date, endDate: e.endDate, start: e.start, end: e.end, repeat: e.repeat, until: e.until, category: e.category }))),
      meetingRooms: (db.meetingRooms ?? []).filter((r) => r.teamId === myMember?.teamId).sort((a, b) => a.position - b.position),
      addMeetingRoom: (r) =>
        set((p) => {
          const tm = p.members.find((m) => m.userId === p.currentUserId && m.teamId === myMember?.teamId)
          if (!tm?.isAdmin) return p
          const mine = (p.meetingRooms ?? []).filter((x) => x.teamId === tm.teamId)
          const position = mine.reduce((a, x) => Math.max(a, x.position), -1) + 1
          return { ...p, meetingRooms: [...(p.meetingRooms ?? []), { ...r, name: r.name.slice(0, 40), id: 'rm_' + uid(), teamId: tm.teamId, position }] }
        }),
      updateMeetingRoom: (id, patch) =>
        set((p) => ({ ...p, meetingRooms: (p.meetingRooms ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
      deleteMeetingRoom: (id) =>
        set((p) => ({
          ...p,
          meetingRooms: (p.meetingRooms ?? []).filter((x) => x.id !== id),
          // 일정은 남기고 예약만 푼다
          events: p.events.map((e) => (e.roomId === id ? { ...e, roomId: undefined } : e)),
        })),
      roomBookings: async (from, to) => {
        const rooms = new Set((db.meetingRooms ?? []).filter((r) => r.teamId === myMember?.teamId).map((r) => r.id))
        return db.events
          .filter((e) => e.roomId && rooms.has(e.roomId) && e.date <= to && (e.repeat !== 'none' || e.date >= from) && (!e.until || e.until >= from))
          .map((e): RoomBooking => ({ id: e.id, roomId: e.roomId!, ownerId: e.ownerId, title: e.shared || e.ownerId === db.currentUserId ? e.title : null, date: e.date, start: e.start, end: e.end, repeat: e.repeat, until: e.until }))
      },
      confirmEvent: (id) =>
        set((p) => {
          const e = p.events.find((x) => x.id === id)
          const me = p.currentUserId
          if (!e || !e.changedAt || !me || e.ownerId === me) return p
          return {
            ...p,
            confirms: [...(p.confirms ?? []).filter((c) => !(c.eventId === id && c.userId === me)), { eventId: id, userId: me, changedAt: e.changedAt }],
            notices: p.notices.map((n) => (n.kind === 'confirm' && n.eventId === id && n.userId === me ? { ...n, read: true } : n)),
          }
        }),

      createRequest: (r) =>
        set((p) => {
          const leader = p.members.find((m) => m.teamId === myMember?.teamId && m.role === 'leader')
          if (!leader || !p.currentUserId) return p
          const id = 'r_' + uid()
          const verb = r.type === 'add' ? '추가' : r.type === 'edit' ? '수정' : '삭제'
          return {
            ...p,
            requests: [
              ...p.requests,
              { id, requesterId: p.currentUserId, leaderId: leader.userId, status: 'pending', createdAt: Date.now(), ...r },
            ],
            notices: notify(p, leader.userId, {
              kind: 'request', refId: id,
              text: `${userOf(p.currentUserId).name}님이 일정 ${verb}을(를) 요청했습니다.`,
            }),
          }
        }),

      decideRequest: (id, accept, reason) =>
        set((p) => {
          const r = p.requests.find((x) => x.id === id)
          if (!r || r.status !== 'pending') return p
          let events = p.events
          let added: EventItem | undefined
          let edited: [EventItem | undefined, EventItem | undefined] = [undefined, undefined]
          if (accept) {
            if (r.type === 'add') {
              const { attendees: people, ...rest } = r.payload
              const multi = !!rest.endDate && rest.endDate >= rest.date
              // 참석자: 팀장과 같은 팀의 활동 중인 사람만 (팀장 본인·여러 날 일정은 제외)
              const ok = new Set(p.members.filter((m) => m.teamId === p.members.find((x) => x.userId === r.leaderId)?.teamId && m.role !== 'pending').map((m) => m.userId))
              const att = multi ? undefined : cleanAttendees(p, (people ?? []).filter((u) => ok.has(u)).map((u) => ({ userId: u, status: 'pending' as const })), r.leaderId, [])
              added = {
                id: uid(), ownerId: r.leaderId, category: 'meeting', shared: true, repeat: 'none', ...rest, endDate: rest.endDate ?? undefined, ...(att ? { attendees: att } : {}),
              }
              events = [...events, added]
            } else if (r.type === 'edit' && r.eventId) {
              const { attendees: _a, ...pl } = r.payload
              void _a
              events = events.map((e) => (e.id === r.eventId
                ? { ...e, ...pl, date: e.repeat === 'none' ? pl.date : e.date, endDate: e.repeat === 'none' ? pl.endDate ?? undefined : e.endDate }
                : e))
              edited = [p.events.find((e) => e.id === r.eventId), events.find((e) => e.id === r.eventId)]
            } else if (r.type === 'delete' && r.eventId) {
              events = events.filter((e) => e.id !== r.eventId)
            }
          }
          const verb = r.type === 'add' ? '추가' : r.type === 'edit' ? '수정' : '삭제'
          // 팀장 일정이 요청대로 바뀌었으면 팀원 확인을 받는다
          const flagged0 = flagLeaderChanges(p, p.events, events)
          // 승인으로 만들어진 회의의 참석자에게 초대 알림
          // 팀장 일정이 바뀌면 참석자에게도 알림 (시간 변경 · 제목/장소 변경)
          const flagged = added ? syncMeeting(flagged0, undefined, added)
            : edited[0] && edited[1] ? syncMeeting(flagged0, edited[0], edited[1]) : flagged0
          return {
            ...flagged,
            requests: p.requests.map((x) =>
              x.id === id ? { ...x, status: accept ? 'accepted' : 'rejected', reason } : x,
            ),
            // notify 는 기존 알림 목록까지 포함해 돌려주므로, 읽음 처리한 목록을 넘겨 한 번만 합친다 (중복 방지)
            notices: notify(
              { ...flagged, notices: flagged.notices.map((n) => (n.refId === id && n.userId === r.leaderId ? { ...n, read: true } : n)) },
              r.requesterId,
              {
                kind: 'result', refId: id,
                text: accept
                  ? `팀장이 일정 ${verb} 요청을 승인했어요. (${r.payload.title})`
                  : `팀장이 일정 ${verb} 요청을 반려했어요. (${r.payload.title})${reason ? ' 사유: ' + reason : ''}`,
              },
            ).slice(0, 200),
          }
        }),

      addTodo: (text, date, priority = false) =>
        set((p) => ({
          ...p,
          todos: [...p.todos, { id: uid(), ownerId: p.currentUserId!, text, date, done: false, priority, stars: priority ? 1 : 0 }],
        })),
      // 상위 할 일을 끝내면 하위 할 일도 모두 끝낸다
      toggleTodo: (id) =>
        set((p) => {
          const x = p.todos.find((t) => t.id === id)
          if (!x) return p
          const done = !x.done
          const next = { ...p, todos: p.todos.map((t) => (t.id === id || (done && t.parentId === id) ? { ...t, done, ...(done ? {} : { assignerAck: false }) } : t)) }
          // 배정받은 업무를 끝내면 배정한 사람에게 알림
          if (done && x.assignedBy && x.assignedBy !== x.ownerId) {
            const name = p.users.find((u) => u.id === x.ownerId)?.name ?? ''
            return { ...next, notices: [demoNotice(x.assignedBy, 'done', `${name}님이 배정한 업무를 끝냈어요: ${x.text}`), ...p.notices] }
          }
          return next
        }),
      togglePriority: (id) =>
        set((p) => ({ ...p, todos: p.todos.map((t) => (t.id === id ? { ...t, priority: !t.priority } : t)) })),
      renameTodo: (id, text) => {
        const body = text.trim()
        if (!body) return
        set((p) => ({ ...p, todos: p.todos.map((t) => (t.id === id ? { ...t, text: body } : t)) }))
      },
      setStars: (id, n) => {
        const v = Math.max(0, Math.min(3, Math.round(n)))
        set((p) => ({ ...p, todos: p.todos.map((t) => (t.id === id ? { ...t, stars: v, priority: v > 0 } : t)) }))
      },
      // 하위 할 일도 함께 지우고, 함께 옮긴다
      removeTodo: (id) => set((p) => {
        const x = p.todos.find((t) => t.id === id)
        const next = { ...p, todos: p.todos.filter((t) => t.id !== id && t.parentId !== id) }
        // 배정한 사람이 끝나지 않은 업무를 지우면(취소) 담당자에게 알림
        if (x?.assignedBy && x.assignedBy === p.currentUserId && x.ownerId !== p.currentUserId && !x.done) {
          const name = p.users.find((u) => u.id === x.assignedBy)?.name ?? ''
          return { ...next, notices: [demoNotice(x.ownerId, 'assign', `${name}님이 배정한 업무를 취소했어요: ${x.text}`), ...p.notices] }
        }
        return next
      }),
      absences: (db.absences ?? []).filter((a) => a.teamId === myMember?.teamId),
      requestAbsence: async ({ kind, date, endDate, place = '', reason = '' }) => {
        const meId = db.currentUserId
        if (!meId || !myMember || myMember.role === 'pending') return tr('팀에 참여한 뒤에 신청할 수 있어요')
        if (kind === 'trip' && !place.trim()) return tr('출장지를 적어 주세요')
        const end = isHalf(kind) || !endDate || endDate <= date ? undefined : endDate
        const list = db.absences ?? []
        if (overlaps(list, meId, myMember.teamId, kind, date, end)) return tr('이미 신청한 기간과 겹쳐요')
        const days = countDays(kind, date, end)
        if (deducts(kind) && leaveSummary(list, meId, myMember.teamId, myMember.leaveTotal ?? DEFAULT_LEAVE, date.slice(0, 4)).left < days) return tr('남은 연차가 부족해요')
        set((p) => {
          const a: Absence = { id: uid(), teamId: myMember.teamId, userId: meId, kind, date, endDate: end, place: place.trim(), reason: reason.trim(), days, status: 'pending', createdAt: Date.now() }
          const name = p.users.find((u) => u.id === meId)?.name ?? ''
          const who = approversOf(p.members, a.teamId, meId)
          // 관리자 본인 · 자동 승인 · 승인할 사람이 없으면 바로 승인
          const now = myMember.isAdmin || autoCovers(team?.autoApprove, kind) || who.length === 0
          let next: DB = { ...p, absences: [a, ...(p.absences ?? [])] }
          if (now) next = applyAbsence(next, a.id, myMember.isAdmin ? meId : undefined, !myMember.isAdmin)
          const noun = kind === 'trip' ? ['출장을', '출장이'] : ['휴가를', '휴가가']
          const text = now ? `${name}님의 ${noun[1]} ${myMember.isAdmin ? '등록됐어요' : '자동 승인됐어요'}: ${absenceNoticeText(a)}` : `${name}님이 ${noun[0]} 신청했어요: ${absenceNoticeText(a)}`
          return { ...next, notices: [...who.map((u) => ({ ...demoNotice(u, 'absence', text), absenceId: a.id })), ...next.notices] }
        })
      },
      decideAbsence: async (id, ok, reason) => {
        const a = (db.absences ?? []).find((x) => x.id === id)
        if (!a || !(a.status === 'pending' || (a.status === 'approved' && a.cancelRequested))) return tr('이미 처리된 신청이에요')
        if (!canApprove(db.members, db.currentUserId, a)) return tr('승인 권한이 없어요')
        // 취소 요청 처리: 승인하면 일정을 지우고 "취소", 반려하면 휴가 그대로
        if (a.status === 'approved') {
          set((p) => {
            const meId = p.currentUserId!
            const noun = a.kind === 'trip' ? '출장' : '휴가'
            const absences = (p.absences ?? []).map((x) => (x.id === id ? { ...x, status: ok ? 'canceled' as const : x.status, cancelRequested: undefined, ...(ok ? { decidedBy: meId } : {}) } : x))
            const text = ok ? `${noun} 취소가 승인됐어요: ${absenceNoticeText(a)}` : `${noun} 취소 요청이 반려됐어요: ${absenceNoticeText(a)}${reason?.trim() ? ` 사유: ${reason.trim()}` : ''}`
            const notices = p.notices.map((n) => (n.absenceId === id && n.userId !== a.userId ? { ...n, read: true } : n))
            return { ...p, absences, events: ok && a.eventId ? p.events.filter((e) => e.id !== a.eventId) : p.events, notices: [{ ...demoNotice(a.userId, 'absence', text), absenceId: id }, ...notices] }
          })
          return
        }
        set((p) => {
          const meId = p.currentUserId!
          const noun = a.kind === 'trip' ? '출장' : '휴가'
          let next: DB = ok ? applyAbsence(p, id, meId, false)
            : { ...p, absences: (p.absences ?? []).map((x) => (x.id === id ? { ...x, status: 'rejected' as const, rejectReason: reason?.trim() || undefined, decidedBy: meId } : x)) }
          const text = ok ? `${noun} 신청이 승인됐어요: ${absenceNoticeText(a)}` : `${noun} 신청이 반려됐어요: ${absenceNoticeText(a)}${reason?.trim() ? ` 사유: ${reason.trim()}` : ''}`
          next = { ...next, notices: next.notices.map((n) => (n.absenceId === id && n.userId !== a.userId ? { ...n, read: true } : n)) }
          return { ...next, notices: [{ ...demoNotice(a.userId, 'absence', text), absenceId: id }, ...next.notices] }
        })
      },
      cancelAbsence: async (id) => {
        const a = (db.absences ?? []).find((x) => x.id === id)
        if (!a || a.userId !== db.currentUserId) return tr('신청을 찾을 수 없어요')
        if (a.status !== 'pending' && a.status !== 'approved') return tr('이미 처리된 신청이에요')
        if (a.cancelRequested) return tr('이미 취소를 요청했어요')
        // 승인받아야 하면 취소 요청만 남기고 승인자에게 알린다 (휴가는 그대로)
        if (cancelNeedsOk(db.members, db.teams.find((x) => x.id === a.teamId)?.autoApprove, a)) {
          set((p) => {
            const name = p.users.find((u) => u.id === a.userId)?.name ?? ''
            const text = `${name}님이 ${a.kind === 'trip' ? '출장' : '휴가'} 취소를 요청했어요: ${absenceNoticeText(a)}`
            return {
              ...p,
              absences: (p.absences ?? []).map((x) => (x.id === id ? { ...x, cancelRequested: true } : x)),
              notices: [...approversOf(p.members, a.teamId, a.userId).map((u) => ({ ...demoNotice(u, 'absence', text), absenceId: a.id })), ...p.notices],
            }
          })
          return
        }
        set((p) => {
          if (a.status === 'approved' && a.eventId) return cancelByEvent({ ...p, events: p.events.filter((e) => e.id !== a.eventId) }, a.eventId)
          const next = { ...p, absences: (p.absences ?? []).map((x) => (x.id === id ? { ...x, status: 'canceled' as const } : x)), notices: p.notices.map((n) => (n.absenceId === id ? { ...n, read: true } : n)) }
          return { ...next, notices: [...cancelNotices(next, a), ...next.notices] }
        })
      },
      setAutoApprove: (mode) => set((p) => ({ ...p, teams: p.teams.map((x) => (x.id === myMember?.teamId ? { ...x, autoApprove: mode } : x)) })),
      setLeaveTotal: (userId, total) => set((p) => ({ ...p, members: p.members.map((m) => (m.userId === userId && m.teamId === myMember?.teamId ? { ...m, leaveTotal: total } : m)) })),
      assignTask: async ({ text, userIds, dueDate, dueTime, note }) => {
        if (!isLeader && !isAdmin) return tr('팀장이나 관리자만 업무를 배정할 수 있어요')
        if (!text.trim()) return tr('업무 내용을 적어 주세요')
        set((p) => {
          const me = p.currentUserId!
          const name = p.users.find((u) => u.id === me)?.name ?? ''
          const who = userIds.filter((u) => u !== me && p.members.some((m) => m.userId === u && m.teamId === myMember?.teamId && m.role !== 'pending'))
          const due = dueDate ? ` (${noticeDate(dueDate)}${dueTime ? ' ' + dueTime : ''} 마감)` : ''
          return {
            ...p,
            todos: [...p.todos, ...who.map((u): Todo => ({ id: uid(), ownerId: u, text: text.trim(), date: todayStr(), done: false, priority: false, assignedBy: me, dueDate, dueTime: dueTime || undefined, note: note?.trim() || undefined }))],
            notices: [...who.map((u) => demoNotice(u, 'assign', `${name}님이 업무를 배정했어요: ${text.trim()}${due}`)), ...p.notices],
          }
        })
      },
      ackAssigned: (id) => set((p) => ({ ...p, todos: p.todos.map((t) => (t.id === id && t.assignedBy === p.currentUserId && t.done ? { ...t, assignerAck: true } : t)) })),
      editAssigned: (id, patch) => set((p) => {
        const x = p.todos.find((t) => t.id === id)
        if (!x || x.assignedBy !== p.currentUserId) return p
        const y: Todo = { ...x, ...('text' in patch ? { text: patch.text! } : {}), ...('dueDate' in patch ? { dueDate: patch.dueDate || undefined } : {}), ...('dueTime' in patch ? { dueTime: patch.dueTime || undefined } : {}), ...('note' in patch ? { note: patch.note?.trim() || undefined } : {}) }
        const name = p.users.find((u) => u.id === x.assignedBy)?.name ?? ''
        const due = y.dueDate ? ` (${noticeDate(y.dueDate)}${y.dueTime ? ' ' + y.dueTime : ''} 마감)` : ''
        return { ...p, todos: p.todos.map((t) => (t.id === id ? y : t)), notices: [demoNotice(x.ownerId, 'assign', `${name}님이 배정한 업무를 바꿨어요: ${y.text}${due}`), ...p.notices] }
      }),
      moveTodo: (id, date) => set((p) => ({ ...p, todos: p.todos.map((t) => (t.id === id || t.parentId === id ? { ...t, date } : t)) })),
      restoreTodo: (t, children = []) => set((p) => {
        const pid = uid()
        const owner = p.currentUserId!
        return { ...p, todos: [...p.todos, { ...t, id: pid, ownerId: owner }, ...children.map((c) => ({ ...c, id: uid(), ownerId: owner, parentId: pid }))] }
      }),
      arrangeTodos: (updates) => set((p) => ({
        ...p,
        todos: p.todos.map((t) => {
          const u = updates.find((x) => x.id === t.id)
          if (!u) return t
          const { parentId: _old, ...rest } = t
          return { ...rest, ...(u.parentId ? { parentId: u.parentId } : {}), position: u.position }
        }),
      })),
      setGoal: (week, text) =>
        set((p) => {
          const me = p.currentUserId
          if (!me) return p
          const body = text.trim().slice(0, 100)
          const rest = (p.goals ?? []).filter((g) => !(g.ownerId === me && g.week === week))
          const old = (p.goals ?? []).find((g) => g.ownerId === me && g.week === week)
          // 빈 글이면 지우고, 글만 바뀌었으면 체크 상태는 그대로 둔다
          return { ...p, goals: body ? [...rest, { id: old?.id ?? uid(), ownerId: me, week, text: body, done: old?.done ?? false }] : rest }
        }),
      toggleGoal: (id) =>
        set((p) => ({ ...p, goals: (p.goals ?? []).map((g) => (g.id === id && g.ownerId === p.currentUserId ? { ...g, done: !g.done } : g)) })),
      finishWeekCard: (week) =>
        set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, weekCardSeen: week } : u)) })),
      loadMemo: async (date) => (db.memos ?? []).find((m) => m.ownerId === db.currentUserId && m.date === date)?.body ?? '',
      findMemos: async (q) => {
        const s = q.trim().toLowerCase()
        if (!s) return []
        return (db.memos ?? [])
          .filter((m) => m.ownerId === db.currentUserId && m.body.toLowerCase().includes(s))
          .sort((a, b) => b.date.localeCompare(a.date))
          .slice(0, 50)
          .map((m) => ({ date: m.date, body: m.body }))
      },
      findMessages: async (q) => {
        const s = q.trim().toLowerCase()
        if (!s) return []
        return [...messages, ...dms, ...rooms.flatMap((r) => roomMessages(r.id))]
          .filter((m) => !m.deleted && !m.system && m.body.toLowerCase().includes(s))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 50)
      },
      // 체험 모드는 대화를 모두 갖고 있어 따로 불러올 것이 없다
      revealMessage: async () => {},
      chatDays: async (scope, from, to) => {
        const me = db.currentUserId
        const out: Record<string, number> = {}
        if (!me) return out
        for (const m of db.messages) {
          if (m.deleted || m.system || m.teamId !== myMember?.teamId) continue
          if (chatScope(me, m) !== scope) continue
          const k = toStr(new Date(m.createdAt))
          if (k >= from && k <= to) out[k] = (out[k] ?? 0) + 1
        }
        return out
      },
      revealDay: async (scope, day) => {
        const me = db.currentUserId
        if (!me) return null
        const m = db.messages.find((x) => !x.deleted && !x.system && x.teamId === myMember?.teamId && chatScope(me, x) === scope && toStr(new Date(x.createdAt)) === day)
        return m?.id ?? null
      },
      memoDays: async () =>
        (db.memos ?? [])
          .filter((m) => m.ownerId === db.currentUserId && m.body.trim())
          .sort((a, b) => b.date.localeCompare(a.date))
          .slice(0, 500)
          .map((m) => ({ date: m.date, body: m.body })),
      addPage: (parentId, title = '') => {
        const id = uid()
        set((p) => {
          const me = p.currentUserId
          if (!me) return p
          const sibs = (p.pages ?? []).filter((x) => x.ownerId === me && x.parentId === parentId)
          const position = sibs.reduce((a, x) => Math.max(a, x.position), -1) + 1
          return { ...p, pages: [...(p.pages ?? []), { id, ownerId: me, parentId, position, title: title.slice(0, 200), body: '' }] }
        })
        return id
      },
      renamePage: (id, title) =>
        set((p) => ({ ...p, pages: (p.pages ?? []).map((x) => (x.id === id && x.ownerId === p.currentUserId ? { ...x, title: title.slice(0, 200) } : x)) })),
      deletePage: (id) =>
        set((p) => {
          // 하위 메모까지 모두 찾아 함께 지운다
          const all = p.pages ?? []
          const gone = new Set([id])
          for (let grew = true; grew; ) {
            grew = false
            for (const x of all) if (x.parentId && gone.has(x.parentId) && !gone.has(x.id)) { gone.add(x.id); grew = true }
          }
          return { ...p, pages: all.filter((x) => !gone.has(x.id)) }
        }),
      arrangePages: (updates) =>
        set((p) => ({
          ...p,
          pages: (p.pages ?? []).map((x) => {
            const u = updates.find((y) => y.id === x.id)
            return u && x.ownerId === p.currentUserId ? { ...x, parentId: u.parentId, position: u.position } : x
          }),
        })),
      loadPage: async (id) => (db.pages ?? []).find((x) => x.id === id && x.ownerId === db.currentUserId)?.body ?? '',
      savePage: async (id, body) => {
        set((p) => ({ ...p, pages: (p.pages ?? []).map((x) => (x.id === id && x.ownerId === p.currentUserId ? { ...x, body: body.slice(0, 20000) } : x)) }))
        return true
      },
      dayPins: Object.fromEntries((db.memos ?? []).filter((m) => m.ownerId === db.currentUserId && m.pinnedAt && m.body.trim()).map((m) => [m.date, m.pinnedAt!])),
      pinDay: (date, on) =>
        set((p) => ({ ...p, memos: (p.memos ?? []).map((m) => (m.ownerId === p.currentUserId && m.date === date ? { ...m, pinnedAt: on ? Date.now() : undefined } : m)) })),
      pinPage: (id, on) =>
        set((p) => ({ ...p, pages: (p.pages ?? []).map((x) => (x.id === id && x.ownerId === p.currentUserId ? { ...x, pinnedAt: on ? Date.now() : undefined } : x)) })),
      restorePages: async (list) =>
        set((p) => ({ ...p, pages: [...(p.pages ?? []).filter((x) => !list.some((y) => y.id === x.id)), ...list] })),
      memoMd: async (id) => {
        const mine = (db.pages ?? []).filter((x) => x.ownerId === db.currentUserId)
        return toMd(treeOf(mine, id).map(({ page, depth }) => ({ title: page.title, body: page.body ?? '', depth })), tr('제목 없음'))
      },
      packMemo: async (id) => {
        const mine = (db.pages ?? []).filter((x) => x.ownerId === db.currentUserId)
        const list = treeOf(mine, id).map(({ page, depth }) => ({ title: page.title, body: page.body ?? '', depth }))
        if (!list.length) return null
        const md = toMd(list, tr('제목 없음'))
        if (md.length > SHARE_MAX) return null
        const sid = 'memo-' + uid()
        set((p) => ({ ...p, memoShares: { ...(p.memoShares ?? {}), [sid]: md } }))
        return { id: sid, name: (list[0].title.trim() || tr('제목 없음')) + '.md', size: new Blob([md]).size, mime: 'text/markdown', memo: { count: list.length - 1, preview: mdPreview(list) } }
      },
      packDay: async (date, title) => {
        const body = (db.memos ?? []).find((m) => m.ownerId === db.currentUserId && m.date === date)?.body ?? ''
        if (!body.trim()) return null
        const list = [{ title, body, depth: 0 }]
        const md = toMd(list, title)
        if (md.length > SHARE_MAX) return null
        const sid = 'memo-' + uid()
        set((p) => ({ ...p, memoShares: { ...(p.memoShares ?? {}), [sid]: md } }))
        return { id: sid, name: title + '.md', size: new Blob([md]).size, mime: 'text/markdown', memo: { count: 0, preview: mdPreview(list) } }
      },
      memoShareText: async (id) => {
        // 지운 메시지에 붙었던 메모는 읽을 수 없다
        const alive = db.messages.some((m) => !m.deleted && m.file?.memo && m.file.id === id)
        return alive ? db.memoShares?.[id] ?? null : null
      },
      importMemo: async (md, fileName) => {
        const me = db.currentUserId
        if (!me) return null
        const list = fromMd(md, fileName)
        const ids = list.map(() => uid())
        const par = parentsOf(list)
        set((p) => {
          const roots = (p.pages ?? []).filter((x) => x.ownerId === me && x.parentId === null)
          const top = roots.reduce((a, x) => Math.max(a, x.position), -1) + 1
          const fresh: MemoPage[] = list.map((x, i) => ({
            id: ids[i], ownerId: me, parentId: par[i] === null ? null : ids[par[i]!],
            position: par[i] === null ? top : i, title: x.title, body: x.body,
          }))
          return { ...p, pages: [...(p.pages ?? []), ...fresh] }
        })
        return ids[0]
      },
      saveMemo: async (date, body) => {
        set((p) => {
          const me = p.currentUserId
          if (!me) return p
          const rest = (p.memos ?? []).filter((m) => !(m.ownerId === me && m.date === date))
          const was = (p.memos ?? []).find((m) => m.ownerId === me && m.date === date)
          // 내용을 비우면 고정도 함께 풀린다
          return { ...p, memos: body.trim() ? [...rest, { ownerId: me, date, body: body.slice(0, 20000), ...(was?.pinnedAt ? { pinnedAt: was.pinnedAt } : {}) }] : rest }
        })
        return true
      },

      markAllRead: () =>
        set((p) => ({
          ...p,
          notices: p.notices.map((n) => (n.userId === p.currentUserId ? { ...n, read: true } : n)),
        })),

      sendMessage: (body, ref, toId, opts) => {
        const text = body.trim()
        if ((!text && !ref && !opts?.sticker && !opts?.file) || !myMember || !db.currentUserId) return
        const people = tableMembers.map((m) => ({ id: m.userId, name: userOf(m.userId).name }))
        // 1:1 대화·전달한 메시지에서는 @호출을 쓰지 않는다
        const { mentions, mentionAll } = toId || opts?.roomId || opts?.forwarded ? { mentions: [], mentionAll: false } : parseMentions(text, people)
        const m: Message = {
          id: uid(), teamId: myMember.teamId, authorId: db.currentUserId, body: text,
          mentions: mentions.filter((id) => id !== db.currentUserId), mentionAll, ref, createdAt: Date.now(),
          ...(toId ? { toId } : {}),
          ...(opts?.roomId ? { roomId: opts.roomId } : {}),
          ...(opts?.replyTo ? { replyTo: opts.replyTo } : {}),
          ...(opts?.forwarded ? { forwarded: true } : {}),
          ...(opts?.sticker ? { sticker: opts.sticker } : {}),
          ...(opts?.file ? { file: opts.file } : {}),
        }
        const rid = opts?.roomId
        set((p) => rid
          ? { ...p, messages: [...p.messages, m], rooms: (p.rooms ?? []).map((r) => (r.id === rid ? { ...r, members: r.members.map((x) => (x.userId === m.authorId ? { ...x, lastReadAt: m.createdAt } : x)) } : r)) }
          : toId
          ? { ...p, messages: [...p.messages, m], dmReads: { ...p.dmReads, [`${m.authorId}>${toId}`]: m.createdAt } }
          : { ...p, messages: [...p.messages, m], chatReads: { ...p.chatReads, [m.authorId]: m.createdAt } })
      },
      deleteMessage: (id) =>
        set((p) => ({
          ...p,
          // 메모를 보낸 메시지면 보관한 내용도 지운다
          memoShares: Object.fromEntries(Object.entries(p.memoShares ?? {}).filter(([k]) => !p.messages.some((m) => m.id === id && m.authorId === p.currentUserId && m.file?.id === k))),
          messages: p.messages.map((m) =>
            m.id === id && m.authorId === p.currentUserId
              ? { ...m, body: '', ref: undefined, file: undefined, mentions: [], mentionAll: false, deleted: true }
              : m,
          ),
          // 지운 메시지의 반응도 함께 지운다
          reactions: Object.fromEntries(Object.entries(p.reactions ?? {}).filter(([k]) => k !== id)),
        })),
      markChatRead: () => {
        const me = db.currentUserId
        if (!me) return
        const last = messages.length ? messages[messages.length - 1].createdAt : 0
        const lastRead = db.chatReads[me] ?? 0
        if (lastRead >= last) return
        const now = Date.now()
        const fresh = messages.filter((m) => m.authorId !== me && !m.deleted && m.createdAt > lastRead)
        set((p) => {
          const reads = { ...p.messageReads }
          fresh.forEach((m) => {
            if (!reads[m.id]?.[me]) reads[m.id] = { ...reads[m.id], [me]: now }
          })
          return { ...p, messageReads: reads, chatReads: { ...p.chatReads, [me]: Math.max(last, now) } }
        })
      },
      markDmRead: (peerId) => {
        const me = db.currentUserId
        if (!me) return
        const list = dmMessages(peerId)
        const last = list.length ? list[list.length - 1].createdAt : 0
        const key = `${me}>${peerId}`
        const lastRead = db.dmReads?.[key] ?? 0
        if (lastRead >= last) return
        const now = Date.now()
        const fresh = list.filter((m) => m.authorId !== me && !m.deleted && m.createdAt > lastRead)
        set((p) => {
          const reads = { ...p.messageReads }
          fresh.forEach((m) => {
            if (!reads[m.id]?.[me]) reads[m.id] = { ...reads[m.id], [me]: now }
          })
          return { ...p, messageReads: reads, dmReads: { ...p.dmReads, [key]: Math.max(last, now) } }
        })
      },
      // ── 그룹 대화방 (체험 모드: 브라우저에만 저장) ──
      createRoom: async (ids) => {
        const me = db.currentUserId
        const others = [...new Set(ids)].filter((x) => x !== me)
        if (!me || !myMember || others.length < 2) return null
        const now = Date.now()
        const id = uid()
        const room = { id, teamId: myMember.teamId, members: [me, ...others].map((userId) => ({ userId, joinedAt: now, lastReadAt: now })) }
        const notice: Message = { id: uid(), teamId: myMember.teamId, authorId: me, body: inviteNotice(userOf(me).name, others.map((x) => userOf(x).name)), mentions: [], mentionAll: false, createdAt: now, roomId: id, system: true }
        set((p) => ({ ...p, rooms: [...(p.rooms ?? []), room], messages: [...p.messages, notice] }))
        return id
      },
      inviteToRoom: (roomId, ids) => {
        const me = db.currentUserId
        const room = (db.rooms ?? []).find((r) => r.id === roomId)
        if (!me || !myMember || !room) return
        const fresh = [...new Set(ids)].filter((x) => !room.members.some((m) => m.userId === x))
        if (!fresh.length) return
        const now = Date.now()
        const notice: Message = { id: uid(), teamId: myMember.teamId, authorId: me, body: inviteNotice(userOf(me).name, fresh.map((x) => userOf(x).name)), mentions: [], mentionAll: false, createdAt: now, roomId, system: true }
        set((p) => ({
          ...p,
          rooms: (p.rooms ?? []).map((r) => (r.id === roomId ? { ...r, members: [...r.members, ...fresh.map((userId) => ({ userId, joinedAt: now, lastReadAt: now }))] } : r)),
          messages: [...p.messages, notice],
        }))
      },
      leaveRoom: (roomId) => {
        const me = db.currentUserId
        const room = (db.rooms ?? []).find((r) => r.id === roomId)
        if (!me || !myMember || !room) return
        const left = room.members.filter((m) => m.userId !== me)
        // 마지막 사람이 나가면 방과 대화를 지운다
        if (!left.length) {
          set((p) => ({ ...p, rooms: (p.rooms ?? []).filter((r) => r.id !== roomId), messages: p.messages.filter((m) => m.roomId !== roomId) }))
          return
        }
        const notice: Message = { id: uid(), teamId: myMember.teamId, authorId: me, body: leaveNotice(userOf(me).name), mentions: [], mentionAll: false, createdAt: Date.now(), roomId, system: true }
        set((p) => ({ ...p, rooms: (p.rooms ?? []).map((r) => (r.id === roomId ? { ...r, members: left } : r)), messages: [...p.messages, notice] }))
      },
      markRoomRead: (roomId) => {
        const me = db.currentUserId
        const r = rooms.find((x) => x.id === roomId)
        if (!me || !r || r.unread === 0) return
        const now = Date.now()
        const fresh = roomMessages(roomId).filter((m) => m.authorId !== me && !m.deleted && !m.system)
        set((p) => {
          const reads = { ...p.messageReads }
          fresh.forEach((m) => { if (!reads[m.id]?.[me]) reads[m.id] = { ...reads[m.id], [me]: now } })
          return { ...p, messageReads: reads, rooms: (p.rooms ?? []).map((x) => (x.id === roomId ? { ...x, members: x.members.map((y) => (y.userId === me ? { ...y, lastReadAt: now } : y)) } : x)) }
        })
      },
      getCalendarUrl: async () => null,
      pins,
      pinMessage: (m) => {
        const me = db.currentUserId
        if (!me || m.deleted || m.system) return
        const pin: ChatPin = { scope: chatScope(me, m), messageId: m.id, body: m.body, authorId: m.authorId, pinnedBy: me, pinnedAt: Date.now() }
        set((p) => ({ ...p, pins: [...(p.pins ?? []).filter((x) => x.scope !== pin.scope), pin] }))
      },
      unpin: (scope) => set((p) => ({ ...p, pins: (p.pins ?? []).filter((x) => x.scope !== scope) })),
      hidePin: (scope, messageId) => set((p) => ({ ...p, users: p.users.map((u) => (u.id === p.currentUserId ? { ...u, hiddenPins: { ...(u.hiddenPins ?? {}), [scope]: messageId } } : u)) })),
      scheduled,
      scheduleMessage: async (body, sendAt, toId, opts) => {
        const text = body.trim()
        if (!text || sendAt <= Date.now()) return false
        const people = tableMembers.map((m) => ({ id: m.userId, name: userOf(m.userId).name }))
        const { mentions, mentionAll } = toId || opts?.roomId ? { mentions: [] as string[], mentionAll: false } : parseMentions(text, people)
        const s: ScheduledMessage = {
          id: uid(), body: text, sendAt, mentions: mentions.filter((id) => id !== db.currentUserId), mentionAll,
          ...(toId ? { toId } : {}), ...(opts?.roomId ? { roomId: opts.roomId } : {}), ...(opts?.replyTo ? { replyTo: opts.replyTo } : {}),
        }
        set((p) => ({ ...p, scheduled: [...(p.scheduled ?? []), s] }))
        return true
      },
      reschedule: (id, sendAt) => set((p) => ({ ...p, scheduled: (p.scheduled ?? []).map((x) => (x.id === id ? { ...x, sendAt } : x)) })),
      editScheduled: (id, body) => {
        const text = body.trim()
        if (text) set((p) => ({ ...p, scheduled: (p.scheduled ?? []).map((x) => (x.id === id ? { ...x, body: text } : x)) }))
      },
      cancelScheduled: (id) => set((p) => ({ ...p, scheduled: (p.scheduled ?? []).filter((x) => x.id !== id) })),
      // 체험 모드: 보낼 시각을 지금으로 당기면 아래 타이머가 바로 보낸다
      sendScheduledNow: (id) => set((p) => ({ ...p, scheduled: (p.scheduled ?? []).map((x) => (x.id === id ? { ...x, sendAt: Date.now() - 1 } : x)) })),
      getReadReceipts: async (messageId) => {
        const m = db.messages.find((x) => x.id === messageId)
        if (!m || m.authorId !== db.currentUserId) return {}
        return { ...(db.messageReads[messageId] ?? {}) }
      },
      reactions: db.reactions ?? {},
      react: (messageId, emoji) => {
        const me = db.currentUserId
        if (!me) return
        set((p) => {
          const cur = { ...(p.reactions?.[messageId] ?? {}) }
          if (emoji) cur[me] = emoji
          else delete cur[me]
          return { ...p, reactions: { ...p.reactions, [messageId]: cur } }
        })
      },
    }
  }, [db, typing.typingIn, typing.send])

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>
}
