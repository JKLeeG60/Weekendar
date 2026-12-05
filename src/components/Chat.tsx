import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { occurrencesOn } from '../lib/events'
import { addDays, dowHeads, fmtHead, fmtLong, fmtMonthDay, monthGrid, monthTitle, todayStr, weekDays } from '../lib/date'
import { ALL, ALL_EN, chatScope, mentionsMe, retentionLabel, splitMentions, timeLabel, unreadBy } from '../lib/chat'
import { getLang, localize, t } from '../lib/i18n'
import type { ChatPin, ChatRef, FileMeta, Message, ScheduledMessage } from '../lib/types'
import { DriveRelink, MAX_FILE, connectDrive, downloadUrl, driveStatus, kindOf, shareWith, sizeLabel, uploadFile, viewUrl } from '../lib/drive'
import { Avatar, Icon } from './ui'
import { STICKER_PACKS, stickerLabel, stickerUrl } from '../lib/stickers'
import { downloadMd, markNew } from '../lib/memoShare'

/** 자주 쓰는 반응 이모지 */
// 공감 고르기 (맨 앞 ☑️ 는 두 번 톡톡 눌러 바로 다는 기본 공감)
const QUICK = ['☑️', '❤️', '👍', '😂', '😮', '😢']
const QUICK_CHECK = '☑️'

/** 공감 하나 그리기: 기본 공감(☑️)은 휴대폰마다 모양이 달라서 앱에서 그린 파란 동그라미 체크로 */
function RxEmoji({ e, size = 16 }: { e: string; size?: number }) {
  if (e !== QUICK_CHECK) return <>{e}</>
  return (
    <svg className="rx-check" width={size} height={size} viewBox="0 0 16 16" role="img" aria-label="✓">
      <circle cx="8" cy="8" r="8" fill="#007aff" />
      <path d="M4.4 8.3l2.4 2.4 4.8-5.1" fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** 답장·전달 미리보기용 한 줄 요약 */
const snippet = (m: Message | undefined) =>
  !m ? t('원본 메시지를 찾을 수 없어요')
    : m.deleted ? t('삭제된 메시지예요')
    : m.sticker ? t('(이모티콘)')
    : m.file ? '📎 ' + m.file.name
    : m.body ? m.body.split('\n')[0]
    : m.ref ? t('일정을 공유했어요') + ' · ' + m.ref.title
    : ''

/** Esc 로 닫기 (대화창 전체가 닫히지 않게 먼저 가로챈다) */
function useEsc(onClose: () => void) {
  useEffect(() => {
    const h = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [onClose])
}

const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 상단 툴바의 말풍선: 안 읽은 수, 나를 호출하면 @가 붙는다 */
export function ChatButton() {
  const { chatUnread: teamUnread, chatMentions, dmUnread } = useStore()
  const { chatOpen, setChatOpen } = useUI()
  // 팀 대화 + 1:1 대화 안 읽은 수
  const chatUnread = teamUnread + dmUnread
  const label = chatMentions > 0 ? t('나를 호출한 메시지 포함 안 읽은 대화 {n}개', { n: chatUnread }) : t('안 읽은 대화 {n}개', { n: chatUnread })
  return (
    <button
      className={'icon-btn tb-chat' + (chatOpen ? ' open' : '')}
      onClick={() => setChatOpen(!chatOpen)}
      aria-label={t('팀 대화') + (chatUnread ? ` (${label})` : '')}
      title={t('팀 대화')}
    >
      <Icon name="chat" />
      {chatUnread > 0 && (
        <span className={'chat-badge' + (chatMentions > 0 ? ' at' : '')}>
          {chatMentions > 0 && <i>@</i>}
          {chatUnread > 99 ? '99+' : chatUnread}
        </span>
      )}
    </button>
  )
}

/** 데스크탑: 오른쪽 위에 뜨는 대화창 */
export function ChatWindow() {
  const { chatOpen, setChatOpen, modal, chatTab } = useUI()
  const { chatUnread: teamUnread, dmUnread } = useStore()
  // 맥 창처럼: 노랑 = 아래로 내리기(오른쪽 아래 알약), 초록 = 크게(화면 오른쪽에 꽉 차게)
  const [mini, setMini] = useState(false)
  const [big, setBig] = useState(false)
  // 처음 한 번만 동그라미 안내
  const [tip, setTip] = useState(false)
  useEffect(() => {
    if (!chatOpen) return
    let seen = true
    try { seen = localStorage.getItem('wk-tip-chatbar') === '1'; localStorage.setItem('wk-tip-chatbar', '1') } catch { /* 무시 */ }
    if (seen) return
    setTip(true)
    const a = setTimeout(() => setTip(false), 4500)
    return () => clearTimeout(a)
  }, [chatOpen])
  // 위 툴바 말풍선으로 다시 열면 알약은 없앤다
  useEffect(() => { if (chatOpen) setMini(false) }, [chatOpen])
  useEffect(() => {
    if (!chatOpen) return
    const h = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !modal) setChatOpen(false)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [chatOpen, modal, setChatOpen])
  // 위쪽(제목 줄)을 끌어서 창을 옮긴다. null 이면 기본 자리(오른쪽)
  const [pos, setPos] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const winRef = useRef<HTMLDivElement>(null)
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = winRef.current
    if (!el || e.button !== 0) return
    const target = e.target as HTMLElement
    if (big || !target.closest('.chat-titlebar, .chat-head, .chat-tabs') || target.closest('button')) return
    const r = el.getBoundingClientRect()
    const dx = e.clientX - r.left
    const dy = e.clientY - r.top
    setPos({ x: r.left, y: r.top, w: r.width, h: r.height })
    setDragging(true)
    e.preventDefault()
    const move = (ev: PointerEvent) =>
      setPos({ w: r.width, h: r.height, x: clamp(ev.clientX - dx, 8, innerWidth - r.width - 8), y: clamp(ev.clientY - dy, 8, innerHeight - r.height - 8) })
    const up = () => {
      setDragging(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  // 브라우저 창이 작아지면 옮긴 창이 화면 밖으로 나가지 않게 다시 맞춘다
  useEffect(() => {
    if (!pos) return
    const fit = () => setPos((p) => p && { ...p, x: clamp(p.x, 8, Math.max(8, innerWidth - p.w - 8)), y: clamp(p.y, 8, Math.max(8, innerHeight - p.h - 8)) })
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [pos])
  const unread = teamUnread + dmUnread
  const lights = (
    <span className="tl-lights">
      <button className="r" onClick={() => { setMini(false); setChatOpen(false) }} aria-label={t('대화창 닫기')} title={t('닫기 (Esc)')}><Icon name="x" size={8} /></button>
      <button className="y" onClick={() => { setMini(true); setChatOpen(false) }} aria-label={t('아래로 내리기')} title={t('아래로 내리기')}><Icon name="down" size={9} /></button>
      <button className="g" onClick={() => { setMini(false); if (!chatOpen) setChatOpen(true); setBig((v) => !v) }} aria-label={big ? t('원래 크기로') : t('크게')} title={big ? t('원래 크기로') : t('크게')}><Icon name={big ? 'chevD' : 'plus'} size={8} /></button>
    </span>
  )
  // 내려 둔 대화창: 오른쪽 아래 알약 (누르면 다시 펼침)
  if (!chatOpen) {
    if (!mini) return null
    return (
      <div className="chat-mini" role="button" tabIndex={0} onClick={(e) => { if (!(e.target as HTMLElement).closest('.tl-lights')) setChatOpen(true) }} onKeyDown={(e) => { if (e.key === 'Enter') setChatOpen(true) }} aria-label={t('대화창 펼치기')}>
        {lights}
        <span className="chat-mini-t">{chatTab === 'dm' ? t('개인 대화') : t('팀 대화')}</span>
        {unread > 0 && <b className="chat-mini-n">{unread > 99 ? '99+' : unread}</b>}
      </div>
    )
  }
  return (
    <div
      ref={winRef}
      className={'chat-window' + (dragging ? ' dragging' : '') + (big ? ' big' : '')}
      role="dialog"
      aria-label={t('팀 대화')}
      onPointerDown={startDrag}
      style={pos && !big ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto', width: pos.w, height: pos.h } : undefined}
    >
      {/* 맨 위 창 막대: 잡고 끌면 옮겨지고, 왼쪽 동그라미는 닫기·내리기·크게 */}
      <div className="chat-titlebar" onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button')) setBig((v) => !v) }}>
        {lights}
        <span className="chat-titlebar-t">{chatTab === 'dm' ? t('개인 대화') : t('팀 대화')}</span>
        {tip && <span className="chat-titlebar-tip">{t('● 닫기 · ● 내리기 · ● 크게')}</span>}
      </div>
      <ChatPanel />
    </div>
  )
}

/** 대화창: [팀 대화 | 1:1 대화] 탭 (데스크탑 창과 모바일 탭에서 함께 사용) */
export function ChatPanel({ onClose }: { onClose?: () => void }) {
  const { chatMembers: tableMembers, userOf, chatUnread, dmUnread, rooms, me, createRoom, inviteToRoom, leaveRoom, dmThreads, markDmRead, markRoomRead } = useStore()
  const { chatTab, setChatTab, dmPeer, setDmPeer, showToast } = useUI()
  /** 개인 대화 탭: 1:1·그룹 대화를 모두 읽음으로 (팀 대화는 그대로) */
  const readAllDirect = () => {
    dmThreads.filter((x) => x.unread > 0).forEach((x) => markDmRead(x.peerId))
    rooms.filter((r) => r.unread > 0).forEach((r) => markRoomRead(r.id))
    showToast(t('개인 대화를 모두 읽음으로 표시했어요'))
  }
  const sel = chatTab === 'dm' ? dmPeer : null
  // "room:방id" 이면 그룹 대화방, 아니면 1:1 상대 id
  const roomId = sel?.startsWith('room:') ? sel.slice(5) : null
  const peer = roomId ? null : sel
  const peerMember = tableMembers.find((m) => m.userId === peer)
  const room = roomId ? rooms.find((r) => r.id === roomId) : undefined
  const roomOthers = room ? room.memberIds.filter((x) => x !== me?.id) : []
  const [invite, setInvite] = useState(false)
  // 제목 줄은 1:1·그룹 대화방에서만 (뒤로가기·이름·초대·나가기 자리). 팀 대화·개인 대화 목록은 탭이 맨 위
  const showHead = !!(room || peer)
  // 방이 없어지면(나가기 등) 목록으로
  useEffect(() => { if (roomId && !room) setDmPeer(null) }, [roomId, room, setDmPeer])
  return (
    <section className="chat">
      {showHead && (
      <header className="chat-head">
        {room ? (
          <>
            <button className="icon-btn dm-back" onClick={() => setDmPeer(null)} aria-label={t('개인 대화 목록')}>
              <Icon name="chevL" size={18} />
            </button>
            <GroupAvatar ids={roomOthers} size={30} />
            <div className="dm-who">
              <strong>{roomOthers.map((x) => userOf(x).name).join(', ')}</strong>
              <small>{t('그룹 대화 · {n}명', { n: room.memberIds.length })}</small>
            </div>
            <button className="icon-btn dm-tool" onClick={() => setInvite(true)} aria-label={t('대화상대 초대')} title={t('대화상대 초대')}>
              <Icon name="userPlus" size={18} />
            </button>
            <button
              className="icon-btn dm-tool"
              onClick={() => { if (window.confirm(t('이 대화방에서 나갈까요? 나가면 대화 내용이 내 목록에서 사라져요.'))) leaveRoom(room.id) }}
              aria-label={t('대화방 나가기')}
              title={t('대화방 나가기')}
            >
              <Icon name="logout" size={17} />
            </button>
          </>
        ) : peer ? (
          <>
            <button className="icon-btn dm-back" onClick={() => setDmPeer(null)} aria-label={t('개인 대화 목록')}>
              <Icon name="chevL" size={18} />
            </button>
            <Avatar uid={peer} name={userOf(peer).name} size={28} />
            <div className="dm-who">
              <strong>{userOf(peer).name}</strong>
              <small>{peerMember?.role === 'leader' ? t('팀장') + ' · ' : peerMember?.title ? peerMember.title + ' · ' : ''}{t('1:1 대화')}</small>
            </div>
            <button className="icon-btn dm-tool" onClick={() => setInvite(true)} aria-label={t('대화상대 초대')} title={t('대화상대 초대')}>
              <Icon name="userPlus" size={18} />
            </button>
          </>
        ) : null}
        {onClose && (
          <button className="icon-btn chat-close" onClick={onClose} aria-label={t('대화창 닫기')} title={t('닫기 (Esc)')}>
            <Icon name="x" size={16} />
          </button>
        )}
      </header>
      )}
      <div className="chat-tabs">
      <div className="chat-seg" role="tablist" aria-label={t('대화 종류')}>
        <button role="tab" aria-selected={chatTab === 'team'} className={chatTab === 'team' ? 'on' : ''} onClick={() => setChatTab('team')}>
          {t('팀 대화')}{chatUnread > 0 && <em>{chatUnread > 99 ? '99+' : chatUnread}</em>}
        </button>
        <button role="tab" aria-selected={chatTab === 'dm'} className={chatTab === 'dm' ? 'on' : ''} onClick={() => setChatTab('dm')}>
          {t('개인 대화')}{dmUnread > 0 && <em>{dmUnread > 99 ? '99+' : dmUnread}</em>}
        </button>
      </div>
      {!showHead && onClose && (
        <button className="icon-btn chat-close" onClick={onClose} aria-label={t('대화창 닫기')} title={t('닫기 (Esc)')}>
          <Icon name="x" size={16} />
        </button>
      )}
      </div>
      {chatTab === 'team' ? <ChatBody key="team" /> : room ? <ChatBody key={sel!} room={room.id} /> : peer ? <ChatBody key={peer} peer={peer} /> : (
        <>
          {dmUnread > 0 && <div className="dm-readall"><button className="chat-readall" onClick={readAllDirect}>{t('모두 읽음')}</button></div>}
          <DmList onPick={setDmPeer} />
        </>
      )}
      {invite && (peer || room) && (
        <InviteSheet
          locked={room ? room.memberIds.filter((x) => x !== me?.id) : [peer!]}
          group={!!room}
          onClose={() => setInvite(false)}
          onDone={async (ids) => {
            setInvite(false)
            if (room) { inviteToRoom(room.id, ids); return }
            const id = await createRoom([peer!, ...ids])
            if (id) setDmPeer('room:' + id)
          }}
        />
      )}
    </section>
  )
}

/** 1:1 대화 목록: 대화한 사람(최근 먼저) + 아직 대화하지 않은 팀원 */
function DmList({ onPick }: { onPick: (id: string) => void }) {
  const { dmThreads, chatMembers: tableMembers, userOf, me, rooms } = useStore()
  // 1:1 대화와 그룹 대화방을 최근 대화 순서로 함께
  const rows = [
    ...dmThreads.map((th) => ({ kind: 'dm' as const, at: th.last.createdAt, th })),
    ...rooms.map((r) => ({ kind: 'room' as const, at: r.last?.createdAt ?? r.joinedAt, r })),
  ].sort((a, b) => b.at - a.at)
  const lastText = (m: Message) => m.system ? localize(m.body) : m.deleted ? t('삭제된 메시지예요') : m.sticker ? t('(이모티콘)') : m.file ? '📎 ' + m.file.name : m.body || (m.ref ? t('일정을 공유했어요') : '')
  const talked = new Set(dmThreads.map((x) => x.peerId))
  const others = tableMembers.filter((m) => m.userId !== me?.id && !talked.has(m.userId))
  const sub = (id: string) => {
    const m = tableMembers.find((x) => x.userId === id)
    return m?.role === 'leader' ? t('팀장') : m?.title ?? ''
  }
  return (
    <div className="dm-list">
      {rows.map((row) => {
        if (row.kind === 'room') {
          const r = row.r
          const others = r.memberIds.filter((x) => x !== me?.id)
          return (
            <button key={'room:' + r.id} className="dm-row" onClick={() => onPick('room:' + r.id)}>
              <GroupAvatar ids={others} size={38} />
              <span className="dm-txt">
                <b>{others.map((x) => userOf(x).name).join(', ')} <small>{r.memberIds.length}</small></b>
                <span>{r.last ? (r.last.system || r.last.authorId === me?.id ? '' : userOf(r.last.authorId).name + ': ') + lastText(r.last) : t('그룹 대화를 시작했어요')}</span>
              </span>
              <span className="dm-side">
                {r.last && <time>{timeLabel(r.last.createdAt)}</time>}
                {r.unread > 0 && <em>{r.unread}</em>}
              </span>
            </button>
          )
        }
        const th = row.th
        return (
        <button key={th.peerId} className="dm-row" onClick={() => onPick(th.peerId)}>
          <Avatar uid={th.peerId} name={userOf(th.peerId).name} size={38} />
          <span className="dm-txt">
            <b>{userOf(th.peerId).name} <small>{sub(th.peerId)}</small></b>
            <span>{lastText(th.last)}</span>
          </span>
          <span className="dm-side">
            <time>{timeLabel(th.last.createdAt)}</time>
            {th.unread > 0 && <em>{th.unread}</em>}
          </span>
        </button>
        )
      })}
      {others.length > 0 && <div className="dm-label">{rows.length ? t('새 대화 시작') : t('대화할 팀원을 고르세요')}</div>}
      {others.map((m) => (
        <button key={m.userId} className="dm-row new" onClick={() => onPick(m.userId)}>
          <Avatar uid={m.userId} name={userOf(m.userId).name} size={38} />
          <span className="dm-txt">
            <b>{userOf(m.userId).name} <small>{sub(m.userId)}</small></b>
          </span>
          <span className="dm-side"><Icon name="chat" size={16} /></span>
        </button>
      ))}
      {rows.length === 0 && others.length === 0 && <p className="chat-empty">{t('대화할 팀원이 아직 없어요.')}</p>}
    </div>
  )
}

/** 메시지 목록 + 입력창. peer 가 있으면 그 사람과의 1:1 대화 */
function ChatBody({ peer, room }: { peer?: string; room?: string }) {
  const { mode, messages: teamMessages, team, me, chatMembers: tableMembers, userOf, online, typingIn, sendTyping, sendMessage, deleteMessage, markChatRead, db, getReadReceipts, dmMessages, markDmRead, reactions, react, rooms, roomMessages, markRoomRead, pins, pinMessage, unpin, scheduled, scheduleMessage } = useStore()
  // 대화 종류: 그룹 대화방 / 1:1 / 팀 대화
  const roomInfo = room ? rooms.find((r) => r.id === room) : undefined
  const messages = room ? roomMessages(room) : peer ? dmMessages(peer) : teamMessages
  const markRead = room ? () => markRoomRead(room) : peer ? () => markDmRead(peer) : markChatRead
  const priv = !!(peer || room) // 1:1·그룹은 @호출 없음
  // 말풍선 옆 노란 숫자(안 읽은 사람 수)를 계산할 재료
  const readCtx = {
    people: db.members.filter((x) => x.teamId === team?.id && x.role !== 'pending' && !userOf(x.userId).virtual),
    chatReads: db.chatReads,
    dmReads: db.dmReads,
    room: room ? db.rooms?.find((r) => r.id === room) : undefined, // 읽은 시각이 든 원본 방 정보
  }
  // 이 대화방의 공지 / 이 대화방으로 예약해 둔 메시지
  const scope = me ? chatScope(me.id, { toId: peer, roomId: room }) : 'team'
  // 온라인 · 입력 중 (DB 없이 실시간 신호로만)
  const typers = typingIn(scope)
  const who = room ? (roomInfo?.memberIds ?? []) : peer ? [peer] : tableMembers.filter((x) => x.role !== 'pending').map((x) => x.userId)
  const onNow = who.filter((id) => online.includes(id))
  const statusLine = typers.length
    ? (typers.length === 1 ? t('{a}님이 입력 중…', { a: userOf(typers[0]).name })
      : typers.length === 2 ? t('{a}, {b}님이 입력 중…', { a: userOf(typers[0]).name, b: userOf(typers[1]).name })
      : t('{a} 외 {n}명이 입력 중…', { a: userOf(typers[0]).name, n: typers.length - 1 }))
    : peer && !room ? (onNow.length ? t('온라인') : '')
    : who.length > 1 ? t('{n}명 중 {m}명 온라인', { n: who.length, m: onNow.length }) : ''
  // 화면을 떠나면 "입력 중" 표시를 바로 지운다
  useEffect(() => () => sendTyping(scope, true), [scope, sendTyping])
  // ••• 말풍선이 생기면, 맨 아래를 보고 있던 경우에만 따라 내려간다
  const typingOn = typers.length > 0
  useEffect(() => {
    const el = listRef.current
    if (typingOn && el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight
  }, [typingOn])
  const pin = pins[scope]
  // 보낼 시각이 지난 예약은 서버가 보내는 중이라 숨긴다 (20초마다 다시 확인)
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => { const id = window.setInterval(() => setNowTick(Date.now()), 20000); return () => window.clearInterval(id) }, [])
  const mySched = scheduled.filter((x) => x.sendAt > nowTick && (room ? x.roomId === room : peer ? x.toId === peer && !x.roomId : !x.toId && !x.roomId))
  // 보내기 꾹 → '보내기 예약' / 날짜·시간 고르기 / 예약 목록
  const [schedHint, setSchedHint] = useState(false)
  const [schedPick, setSchedPick] = useState(false)
  const [schedList, setSchedList] = useState(false)
  const [calOpen, setCalOpen] = useState(false) // 대화 달력
  const sendHold = useRef<number | undefined>(undefined)
  const sendHeld = useRef(false)
  const { openModal, isMobile, showToast } = useUI()
  // 내 말풍선을 한 번 누르면 그 아래에 읽은 사람 목록을 펼친다 (메시지 id)
  const [readsOf, setReadsOf] = useState<string | null>(null)
  // 답장할 메시지, 메시지 메뉴, 이모지 줄·전체 고르기, 반응한 사람, 전달하기
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [menu, setMenu] = useState<{ m: Message; rect: DOMRect } | null>(null)
  const [tray, setTray] = useState<string | null>(null)
  // 반응 선택창: 바깥을 누르거나 Esc 를 누르면 닫는다
  useEffect(() => {
    if (!tray) return
    const down = (e: PointerEvent) => {
      const el = e.target as Element | null
      if (!el?.closest('.rx-tray, .rx-btn')) setTray(null)
    }
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setTray(null) }
    }
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  }, [tray])
  const [picker, setPicker] = useState<string | null>(null)
  const [whoRx, setWhoRx] = useState<{ id: string; emoji: string; rect: DOMRect } | null>(null)
  const [forward, setForward] = useState<Message | null>(null)
  const byId = useMemo(() => new Map(db.messages.map((x) => [x.id, x])), [db.messages])
  const { selected, setSelected } = useUI()
  const listRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const [caret, setCaret] = useState(0)
  const [pickIdx, setPickIdx] = useState(0)
  const [ref, setRef] = useState<ChatRef | null>(null)
  // 첨부: 'menu' 고르기(일정/파일) → 'events' 이번 주 일정 목록
  const [attachOpen, setAttachOpen] = useState<false | 'menu' | 'events'>(false)
  // 파일 보내기 (구글 드라이브 경유): 올리는 중인 파일, 처음 연결 안내, 연결 상태
  const fileRef = useRef<HTMLInputElement>(null)
  const [ups, setUps] = useState<{ key: string; name: string; size: number; pct: number; err?: string; file: File }[]>([])
  const [driveAsk, setDriveAsk] = useState(false)
  const [drive, setDrive] = useState<'unknown' | 'ok' | 'none'>(mode === 'cloud' ? 'unknown' : 'ok')
  useEffect(() => {
    if (mode !== 'cloud') return
    driveStatus().then((s) => setDrive(s.connected && !s.broken ? 'ok' : 'none'))
  }, [mode])
  const [stickerOpen, setStickerOpen] = useState(false)
  const composing = useRef(false)
  const nextCaret = useRef<number | null>(null)

  // 사람을 고른 직후 커서를 바로 이름 뒤로 옮긴다 (빠르게 이어 쳐도 순서가 섞이지 않게)
  useLayoutEffect(() => {
    if (nextCaret.current === null || !taRef.current) return
    taRef.current.focus()
    taRef.current.setSelectionRange(nextCaret.current, nextCaret.current)
    nextCaret.current = null
  }, [text])

  const names = useMemo(() => tableMembers.map((m) => userOf(m.userId).name), [tableMembers, userOf])

  // 보이는 동안은 읽음 처리, 새 메시지가 오면 맨 아래로
  useEffect(() => {
    markRead()
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length])

  // @ 입력 중이면 팀원 목록
  // 1:1 대화에서는 @호출 목록을 띄우지 않는다
  const q = priv ? null : /@(\S*)$/.exec(text.slice(0, caret))
  const people = tableMembers
    .filter((m) => m.userId !== me?.id)
    .map((m) => ({ id: m.userId, name: userOf(m.userId).name, sub: m.role === 'leader' ? t('팀장') : m.title }))
  // 팀 모두 부르기: 한국어 화면은 @전체, 영어 화면은 @all
  const allName = getLang() === 'en' ? ALL_EN : ALL
  const options = q ? [...people, { id: 'all', name: allName, sub: t('팀 모두에게') }].filter((o) => o.name.toLowerCase().startsWith(q[1].toLowerCase())) : []

  function pick(name: string) {
    if (!q) return
    const start = caret - q[0].length
    const next = text.slice(0, start) + '@' + name + ' ' + text.slice(caret)
    const pos = start + name.length + 2
    nextCaret.current = pos
    setText(next)
    setCaret(pos)
    setPickIdx(0)
  }

  /** 예약: 고른 시각에 보내도록 하고 입력칸을 비운다 */
  async function schedule(at: number) {
    const ok = await scheduleMessage(text, at, peer, { ...(replyTo ? { replyTo: replyTo.id } : {}), ...(room ? { roomId: room } : {}) })
    if (!ok) return
    setText('')
    setCaret(0)
    setReplyTo(null)
    setSchedPick(false)
    showToast(t('{when}에 보내도록 예약했어요', { when: fmtWhen(at) }))
  }

  /** 이 대화에서 파일을 받을 사람들의 이메일 (나 빼고) */
  function recipients(): string[] {
    const ids = room ? roomInfo?.memberIds ?? [] : peer ? [peer] : tableMembers.map((x) => x.userId)
    return ids.filter((id) => id !== me?.id).map((id) => userOf(id).email).filter(Boolean)
  }

  /** [파일 보내기]: 드라이브가 연결돼 있으면 바로 파일 고르기, 아니면 처음 한 번 연결 안내 */
  function pickFile() {
    setAttachOpen(false)
    if (drive === 'none') { setDriveAsk(true); return }
    fileRef.current?.click()
  }

  /** 고른 파일 보내기: 내 구글 드라이브에 올리고 → 대화 상대에게 보기 권한 → 대화에 파일 카드 */
  async function sendFile(file: File, key = Math.random().toString(36).slice(2)) {
    if (file.size > MAX_FILE) { showToast(t('파일은 100MB까지 보낼 수 있어요')); return }
    const set = (p: Partial<{ pct: number; err: string }>) => setUps((l) => l.map((u) => (u.key === key ? { ...u, ...p } : u)))
    setUps((l) => [...l.filter((u) => u.key !== key), { key, name: file.name, size: file.size, pct: 0, file }])
    const opts = { ...(room ? { roomId: room } : {}) }
    try {
      let meta: FileMeta
      if (mode !== 'cloud') {
        // 체험 모드: 실제로 올리지 않고 진행만 보여 준다
        for (let i = 1; i <= 10; i++) { await new Promise((r) => setTimeout(r, 90)); set({ pct: i / 10 }) }
        meta = { id: 'demo-' + key, name: file.name, size: file.size, mime: file.type, shared: recipients().length || 1 }
      } else {
        const up = await uploadFile(file, (pct) => set({ pct: Math.min(0.98, pct) }))
        const shared = await shareWith(up.id, recipients())
        meta = { ...up, shared }
      }
      sendMessage(file.name, undefined, peer, { ...opts, file: meta })
      setUps((l) => l.filter((u) => u.key !== key))
    } catch (e) {
      if (e instanceof DriveRelink) { setUps((l) => l.filter((u) => u.key !== key)); setDrive('none'); setDriveAsk(true); return }
      set({ err: (e as Error).message || t('보내지 못했어요') })
    }
  }

  function send() {
    if (sendHeld.current) { sendHeld.current = false; return } // 꾹 누른 뒤 손을 뗀 것은 보내기가 아님
    if (!text.trim() && !ref) return
    sendTyping(scope, true)
    sendMessage(text, ref ?? undefined, peer, room || replyTo ? { ...(replyTo ? { replyTo: replyTo.id } : {}), ...(room ? { roomId: room } : {}) } : undefined)
    setText('')
    setCaret(0)
    setRef(null)
    setReplyTo(null)
  }

  /** 이모티콘 보내기: 누르면 바로 보낸다 (답장 중이면 답장으로) */
  function sendSticker(code: string) {
    sendMessage('', undefined, peer, { sticker: code, ...(replyTo ? { replyTo: replyTo.id } : {}), ...(room ? { roomId: room } : {}) })
    setReplyTo(null)
    setStickerOpen(false)
  }

  /** 반응 달기: 같은 이모지를 다시 고르면 취소, 다른 이모지면 바꾼다 (1개만) */
  function pickReaction(id: string, emoji: string) {
    const mineNow = me ? reactions[id]?.[me.id] : undefined
    react(id, mineNow === emoji ? null : emoji)
    setTray(null)
    setPicker(null)
    setMenu(null)
  }

  // 검색 결과에서 왔으면 그 메시지로 이동 (불러오는 중이면 메시지가 생길 때까지 기다린다)
  const { chatJump, setChatJump } = useUI()
  useEffect(() => {
    if (!chatJump) return
    // 대화 달력에서 왔으면 'day:날짜:메시지id' → 그날 날짜 표시로 이동
    const dayJump = chatJump.startsWith('day:') ? { day: chatJump.slice(4, 14), id: chatJump.slice(15) } : null
    const id = dayJump ? dayJump.id : chatJump
    if (!messages.some((m) => m.id === id)) return
    const tm = window.setTimeout(() => { setChatJump(null); if (dayJump) jumpDay(dayJump.day, id); else jump(id) }, 120)
    return () => window.clearTimeout(tm)
  }, [chatJump, messages]) // eslint-disable-line react-hooks/exhaustive-deps

  /** 답장 인용을 누르면 원본 메시지로 이동해서 잠깐 반짝인다 */
  function jump(id: string) {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-mid="${id}"]`)
    if (!el) { showToast(t('원본 메시지를 찾을 수 없어요')); return }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.remove('flash')
    void el.offsetWidth // 애니메이션을 처음부터 다시
    el.classList.add('flash')
    window.setTimeout(() => el.classList.remove('flash'), 1700)
  }

  /** 대화 달력: 그날 날짜 표시를 맨 위로 올리고 잠깐 반짝인다 */
  function jumpDay(day: string, id: string) {
    const el = listRef.current?.querySelector<HTMLElement>(`.chat-day[data-day="${day}"]`)
    if (!el) { jump(id); return }
    el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    el.classList.remove('flash')
    void el.offsetWidth
    el.classList.add('flash')
    window.setTimeout(() => el.classList.remove('flash'), 1800)
  }

  function startReply(m: Message) {
    setReplyTo(m)
    setMenu(null)
    window.setTimeout(() => taRef.current?.focus(), 0)
  }

  async function copy(m: Message) {
    setMenu(null)
    try {
      await navigator.clipboard.writeText(m.body)
      showToast(t('복사했어요'))
    } catch {
      showToast(t('복사하지 못했어요'))
    }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (composing.current || e.nativeEvent.isComposing) return // 한글 조합 중에는 무시
    if (options.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setPickIdx((i) => (i + 1) % options.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setPickIdx((i) => (i - 1 + options.length) % options.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(options[Math.min(pickIdx, options.length - 1)].name); return }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  // 첨부할 수 있는 일정: 이번 주 팀 표에 보이는 일정
  const attachables = useMemo(() => {
    const out: (ChatRef & { key: string })[] = []
    for (const d of weekDays(selected)) {
      for (const m of tableMembers) {
        const evs = db.events.filter((e) => e.ownerId === m.userId && (e.shared || e.ownerId === me?.id))
        for (const o of occurrencesOn(evs, d)) {
          out.push({ key: o.id + d, date: d, start: o.start, end: o.end, title: o.title, ownerName: userOf(m.userId).name })
        }
      }
    }
    return out.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))
  }, [selected, tableMembers, db.events, me?.id, userOf])

  return (
    <>
      {pin && (
        <PinBar
          pin={pin}
          by={userOf(pin.pinnedBy).name}
          canJump={messages.some((m) => m.id === pin.messageId)}
          onJump={() => jump(pin.messageId)}
          onUnpin={() => { unpin(scope); showToast(t('공지를 내렸어요')) }}
        />
      )}
      {statusLine && (
        <div className={'chat-status' + (typers.length ? ' typing' : '')} aria-live="polite">
          {typers.length ? <span className="typing-dots" aria-hidden><i /><i /><i /></span> : <span className="chat-online-dot" aria-hidden />}
          <span>{statusLine}</span>
        </div>
      )}
      <div className="chat-list" ref={listRef}>
        {messages.length === 0 && (
          <p className="chat-empty">
            {peer && !room ? t('{name}님과 아직 대화가 없어요. 첫 메시지를 남겨보세요.', { name: userOf(peer).name }) : t('아직 대화가 없어요. 첫 메시지를 남겨보세요.')}
          </p>
        )}
        {team?.chatRetentionDays && messages.length > 0 && (
          <p className="chat-ret"><Icon name="clock" size={13} />{t('이 팀의 대화는 {period} 동안 보관돼요', { period: retentionLabel(team.chatRetentionDays) })}</p>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1]
          const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt)
          const grouped = !newDay && prev && !prev.system && prev.authorId === m.authorId && m.createdAt - prev.createdAt < 5 * 60000
          // 초대·나가기 안내는 가운데 회색 글씨
          if (m.system) return (
            <Fragment key={m.id}>
              {newDay && <span className="chat-day" data-day={dayKey(m.createdAt)}>{fmtLong(dayKey(m.createdAt))}</span>}
              <span className="chat-sys">{localize(m.body)}</span>
            </Fragment>
          )
          return (
            <Fragment key={m.id}>
              {newDay && <span className="chat-day" data-day={dayKey(m.createdAt)}>{fmtLong(dayKey(m.createdAt))}</span>}
              <Bubble
                m={m}
                mine={m.authorId === me?.id}
                hit={mentionsMe(m, me?.id)}
                grouped={!!grouped}
                unread={unreadBy(m, readCtx)}
                names={names}
                author={userOf(m.authorId).name}
                isLeader={tableMembers.find((x) => x.userId === m.authorId)?.role === 'leader'}
                quote={m.replyTo ? { author: byId.get(m.replyTo) ? userOf(byId.get(m.replyTo)!.authorId).name : '', text: snippet(byId.get(m.replyTo)) } : null}
                rx={reactions[m.id] ?? {}}
                meId={me?.id}
                trayOpen={tray === m.id}
                onTray={() => setTray((v) => (v === m.id ? null : m.id))}
                onReact={(e) => pickReaction(m.id, e)}
                onMore={() => { setTray(null); setPicker(m.id) }}
                onChip={(emoji, rect) => setWhoRx({ id: m.id, emoji, rect })}
                onQuote={() => m.replyTo && jump(m.replyTo)}
                onDelete={() => deleteMessage(m.id)}
                onRef={(r) => setSelected(r.date)}
                onMenu={(rect) => { setTray(null); setMenu({ m, rect }) }}
                onDouble={() => pickReaction(m.id, QUICK_CHECK)}
                onTap={m.authorId === me?.id ? () => setReadsOf((v) => (v === m.id ? null : m.id)) : undefined}
                reads={readsOf === m.id ? (
                  <ReadReceipts
                    m={m}
                    load={getReadReceipts}
                    people={tableMembers.filter((x) => x.userId !== m.authorId && (room ? !!roomInfo?.memberIds.includes(x.userId) : !peer || x.userId === peer)).map((x) => ({ id: x.userId, name: userOf(x.userId).name, leader: x.role === 'leader' }))}
                  />
                ) : null}
                onWho={(x, y) => openModal({ type: 'member', userId: m.authorId, ...(isMobile ? {} : { x, y }) })}
              />
            </Fragment>
          )
        })}
        {typers.length > 0 && (
          // 입력 중인 사람의 ••• 말풍선
          <div className="bub-row typing-row" aria-hidden>
            <span className="bub-av"><Avatar uid={typers[0]} name={userOf(typers[0]).name} size={28} /></span>
            <div className="bub typing-bub"><span className="typing-dots"><i /><i /><i /></span></div>
          </div>
        )}
        {ups.map((u) => (
          <div key={u.key} className="bub-row mine">
            <div className="bub-col">
              <div className="bub-line">
                <div className="bub file">
                  <FileCard f={{ id: '', name: u.name, size: u.size, mime: '' }} pct={u.err ? undefined : u.pct} err={u.err} />
                </div>
                {u.err && (
                  <span className="bub-meta up-acts">
                    <button onClick={() => void sendFile(u.file, u.key)}>{t('다시 보내기')}</button>
                    <button onClick={() => setUps((l) => l.filter((x) => x.key !== u.key))}>{t('취소')}</button>
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {driveAsk && <DriveAsk email={me?.email} onClose={() => setDriveAsk(false)} />}

      {menu && (
        <MsgMenu
          m={menu.m}
          rect={menu.rect}
          mine={menu.m.authorId === me?.id}
          myEmoji={me ? reactions[menu.m.id]?.[me.id] : undefined}
          onReact={(e) => pickReaction(menu.m.id, e)}
          onMore={() => { setPicker(menu.m.id); setMenu(null) }}
          onReply={() => startReply(menu.m)}
          onForward={() => { setForward(menu.m); setMenu(null) }}
          onCopy={() => copy(menu.m)}
          onDelete={() => { deleteMessage(menu.m.id); setMenu(null); if (replyTo?.id === menu.m.id) setReplyTo(null) }}
          pinned={pin?.messageId === menu.m.id}
          onPin={() => {
            if (pin?.messageId === menu.m.id) { unpin(scope); showToast(t('공지를 내렸어요')) }
            else { pinMessage(menu.m); showToast(t('공지로 등록했어요')) }
            setMenu(null)
          }}
          onClose={() => setMenu(null)}
        />
      )}
      {picker && <EmojiPicker mobile={isMobile} onPick={(e) => pickReaction(picker, e)} onClose={() => setPicker(null)} />}
      {whoRx && (
        <ReactionWho
          rx={reactions[whoRx.id] ?? {}}
          emoji={whoRx.emoji}
          mobile={isMobile}
          meId={me?.id}
          nameOf={(id) => userOf(id).name}
          subOf={(id) => { const x = tableMembers.find((y) => y.userId === id); return x?.role === 'leader' ? t('팀장') : x?.title ?? '' }}
          onCancelMine={() => { const mineNow = me ? reactions[whoRx.id]?.[me.id] : undefined; if (mineNow) pickReaction(whoRx.id, mineNow); setWhoRx(null) }}
          onClose={() => setWhoRx(null)}
        />
      )}
      {forward && (
        <ForwardPicker
          m={forward}
          targets={tableMembers.filter((x) => x.userId !== me?.id).map((x) => ({ id: x.userId, name: userOf(x.userId).name, sub: x.role === 'leader' ? t('팀장') : x.title }))}
          onSend={(toId) => {
            sendMessage(forward.body, forward.ref, toId ?? undefined, { forwarded: true, ...(forward.sticker ? { sticker: forward.sticker } : {}) })
            setForward(null)
            showToast(toId ? t('{name}님에게 전달했어요', { name: userOf(toId).name }) : t('팀 대화로 전달했어요'))
          }}
          onClose={() => setForward(null)}
        />
      )}

      {peer && <div className="dm-lock">🔒 {t('두 사람만 볼 수 있는 대화예요')}</div>}
      {roomInfo && <div className="dm-lock">🔒 {t('{n}명만 볼 수 있는 대화예요', { n: roomInfo.memberIds.length })}</div>}
      <footer className="chat-foot">
        {options.length > 0 && (
          <div className="mention-pick" role="listbox" aria-label={t('호출할 사람')}>
            {options.map((o, i) => (
              <button
                key={o.id}
                role="option"
                aria-selected={i === pickIdx}
                className={i === pickIdx ? 'on' : ''}
                onMouseDown={(e) => { e.preventDefault(); pick(o.name) }}
              >
                {o.id === 'all' ? <span className="pick-all">@</span> : <Avatar uid={o.id} name={o.name} size={24} />}
                <span>{o.id === 'all' ? '@' + allName : o.name}</span>
                <small>{o.sub}</small>
              </button>
            ))}
          </div>
        )}
        {stickerOpen && <StickerPick onPick={sendSticker} onClose={() => setStickerOpen(false)} />}
        {calOpen && me && <ChatCalendar scope={scope} onClose={() => setCalOpen(false)} />}
        {attachOpen === 'menu' && (
          <>
            <div className="popover-scrim" onMouseDown={() => setAttachOpen(false)} />
            <div className="attach-menu" role="menu">
              <button role="menuitem" onClick={() => setAttachOpen('events')}>
                <i style={{ background: 'var(--accent)' }}><Icon name="eventCards" size={17} /></i>
                <span>{t('이번 주 일정')}<small>{t('팀 표의 일정을 카드로')}</small></span>
              </button>
              <button role="menuitem" onClick={pickFile}>
                <i style={{ background: 'var(--green)' }}><Icon name="addBox" size={17} /></i>
                <span>{t('파일 보내기')}<small>{t('내 구글 드라이브를 거쳐 전달')}</small></span>
              </button>
            </div>
          </>
        )}
        {attachOpen === 'events' && (
          <>
            <div className="popover-scrim" onMouseDown={() => setAttachOpen(false)} />
            <div className="attach-pick">
              <div className="attach-title">{t('이번 주 일정 첨부')}</div>
              {attachables.length === 0 && <p className="chat-empty">{t('이번 주 팀 표에 일정이 없어요.')}</p>}
              {attachables.map((a) => (
                <button key={a.key} onClick={() => { setRef(a); setAttachOpen(false); taRef.current?.focus() }}>
                  <b>{fmtHead(a.date)} {a.start}</b>
                  <span>{a.title}</span>
                  <small>{a.ownerName}</small>
                </button>
              ))}
            </div>
          </>
        )}
        {replyTo && (
          <div className="reply-bar">
            <div className="reply-txt">
              <b>{t('{name}님에게 답장', { name: userOf(replyTo.authorId).name })}</b>
              <span>{snippet(replyTo)}</span>
            </div>
            <button className="icon-btn" onClick={() => setReplyTo(null)} aria-label={t('답장 취소')}><Icon name="x" size={14} /></button>
          </div>
        )}
        {mySched.length > 0 && (
          <button className="sched-bar" onClick={() => setSchedList(true)}>
            <Icon name="clock" size={14} />
            <span>{t('예약된 메시지 {n}개', { n: mySched.length })}</span>
            <small>{fmtWhen(mySched[0].sendAt)}</small>
            <Icon name="chevR" size={13} />
          </button>
        )}
        {ref && (
          <div className="ref-draft">
            <RefCard r={ref} />
            <button className="icon-btn" onClick={() => setRef(null)} aria-label={t('첨부 취소')}><Icon name="x" size={14} /></button>
          </div>
        )}
        <div className="chat-input">
          <button className={'icon-btn chat-cal-btn' + (calOpen ? ' on' : '')} onClick={() => setCalOpen((v) => !v)} aria-label={t('대화 달력')} aria-expanded={calOpen} title={t('대화 달력')}>
            <Icon name="calClock" size={20} />
          </button>
          <button className="icon-btn" onClick={() => setAttachOpen((v) => (v ? false : 'menu'))} aria-label={t('첨부')} title={t('일정·파일 첨부')} aria-expanded={!!attachOpen}>
            <Icon name="eventCards" size={20} />
          </button>
          <input ref={fileRef} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void sendFile(f) }} />
          <textarea
            ref={taRef}
            rows={1}
            value={text}
            maxLength={1000}
            placeholder={room ? t('메시지 입력') : peer ? t('{name}님에게 메시지', { name: userOf(peer).name }) : t('메시지 입력 (@로 호출)')}
            onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setPickIdx(0); sendTyping(scope, !e.target.value.trim()) }}
            onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
            onKeyDown={onKey}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={(e) => { composing.current = false; setCaret((e.target as HTMLTextAreaElement).selectionStart) }}
            aria-label={t('메시지 입력')}
          />
          <button className={'icon-btn stk-btn' + (stickerOpen ? ' on' : '')} onClick={() => setStickerOpen((v) => !v)} aria-label={t('이모티콘')} aria-expanded={stickerOpen} title={t('이모티콘')}>
            <Icon name="smile" size={20} />
          </button>
          <button
            className="send-btn"
            onClick={send}
            disabled={!text.trim() && !ref}
            aria-label={t('보내기')}
            title={t('꾹 누르거나 오른쪽 클릭하면 보내기 예약')}
            // 꾹 누르기(0.5초)·오른쪽 클릭: '보내기 예약' 띄우기 (일정 첨부는 예약하지 않음)
            onPointerDown={(e) => {
              if (e.button !== 0 || !text.trim() || ref) return
              window.clearTimeout(sendHold.current)
              sendHold.current = window.setTimeout(() => { sendHeld.current = true; setSchedHint(true) }, 500)
            }}
            onPointerUp={() => window.clearTimeout(sendHold.current)}
            onPointerLeave={() => window.clearTimeout(sendHold.current)}
            onPointerCancel={() => window.clearTimeout(sendHold.current)}
            onContextMenu={(e) => { e.preventDefault(); if (text.trim() && !ref) setSchedHint(true) }}
          >
            <Icon name="send" size={16} />
          </button>
          {schedHint && (
            <>
              <div className="popover-scrim" onPointerDown={() => { setSchedHint(false); sendHeld.current = false }} />
              <button className="sched-hint" onClick={() => { setSchedHint(false); sendHeld.current = false; setSchedPick(true) }}>
                <Icon name="clock" size={15} />{t('보내기 예약')}
              </button>
            </>
          )}
        </div>
        {schedPick && <SchedulePicker text={text} onPick={schedule} onClose={() => setSchedPick(false)} />}
        {schedList && <ScheduledList items={mySched} onClose={() => setSchedList(false)} />}
      </footer>
    </>
  )
}

function RefCard({ r, onClick }: { r: ChatRef; onClick?: () => void }) {
  const body = (
    <>
      <b>{fmtHead(r.date)} {r.start}</b>
      <span>{r.title}</span>
      <small>{r.ownerName}</small>
    </>
  )
  return onClick ? (
    <button className="ref-card" onClick={onClick} title={t('이 주의 팀 표로 이동')}>{body}</button>
  ) : (
    <div className="ref-card">{body}</div>
  )
}

function Bubble(props: {
  m: Message; mine: boolean; hit: boolean; grouped: boolean; names: string[]; author: string; isLeader: boolean
  /** 아직 이 메시지를 안 읽은 사람 수 (0이면 숫자를 숨긴다) */
  unread: number
  /** 답장한 원본 (보낸 사람, 한 줄 요약) */
  quote: { author: string; text: string } | null
  /** 이 메시지의 반응: 사람 id → 이모지 */
  rx: Record<string, string>
  meId?: string
  trayOpen: boolean
  onTray: () => void
  onReact: (emoji: string) => void
  onMore: () => void
  onChip: (emoji: string, rect: DOMRect) => void
  onQuote: () => void
  onDelete: () => void; onRef: (r: ChatRef) => void
  /** 꾹 누르기·오른쪽 클릭: 말풍선 아래 작은 아이콘 줄 (말풍선 위치) */
  onMenu: (rect: DOMRect) => void
  /** 한 번 누르기 (내 말풍선만: 읽은 사람 펼치기·접기) */
  onTap?: () => void
  /** 두 번 톡톡 (PC 더블클릭): 기본 공감 ☑️ 달기·취소 */
  onDouble: () => void
  /** 말풍선 아래에 펼쳐 둔 읽은 사람 목록 */
  reads?: React.ReactNode
  /** 보낸 사람 이름·사진을 누르면 (누른 위치) */
  onWho: (x: number, y: number) => void
}) {
  const { m, mine, hit, grouped, names, author, isLeader, quote, rx, meId } = props
  const [confirm, setConfirm] = useState(false)
  const [pressed, setPressed] = useState(false)
  const timer = useRef<number | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const bubRef = useRef<HTMLDivElement>(null)
  const live = !m.deleted // 지운 메시지에는 메뉴·반응이 없다

  const cancel = () => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
    start.current = null
    setPressed(false)
  }
  // 꾹 눌러 메뉴를 연 직후 손을 떼며 생기는 클릭은 '한 번 누르기'로 치지 않는다
  const held = useRef(false)
  // 두 번 누르기 구별: 첫 번째 누른 시각 · 한 번 누르기를 잠깐 미뤄 두는 타이머
  const lastTap = useRef(0)
  const tapTimer = useRef<number | null>(null)
  useEffect(() => () => { if (tapTimer.current) window.clearTimeout(tapTimer.current) }, [])
  const open = () => {
    cancel()
    held.current = true
    const r = bubRef.current?.getBoundingClientRect()
    if (r) props.onMenu(r)
  }
  // 길게 누르기(휴대폰) · 오른쪽 클릭(PC) → 메시지 메뉴
  const hold = live
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          if (e.button !== 0) return
          held.current = false
          start.current = { x: e.clientX, y: e.clientY }
          setPressed(true)
          timer.current = window.setTimeout(() => open(), 500)
        },
        onPointerMove: (e: React.PointerEvent) => {
          if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 8) cancel()
        },
        onPointerUp: cancel,
        onPointerLeave: cancel,
        onPointerCancel: cancel,
        onContextMenu: (e: React.MouseEvent) => {
          e.preventDefault()
          open()
        },
        onClick: (e: React.MouseEvent) => {
          if (held.current) { held.current = false; return }
          // 파일·인용·일정 카드 같은 안쪽 버튼·링크는 그대로 둔다
          if ((e.target as HTMLElement).closest('button, a')) return
          const now = Date.now()
          if (now - lastTap.current < 300) {
            // 두 번째 누름: 미뤄 둔 한 번 누르기를 취소하고 공감
            lastTap.current = 0
            if (tapTimer.current) { window.clearTimeout(tapTimer.current); tapTimer.current = null }
            props.onDouble()
            return
          }
          lastTap.current = now
          // 내 말풍선은 두 번 누르기인지 잠깐 기다렸다가 읽은 사람을 펼친다
          if (props.onTap) {
            const tap = props.onTap
            tapTimer.current = window.setTimeout(() => { tapTimer.current = null; tap() }, 260)
          }
        },
      }
    : {}

  // 이모지별로 모으기 (먼저 달린 순서)
  const groups: { emoji: string; ids: string[] }[] = []
  for (const [uid, e] of Object.entries(rx)) {
    const g = groups.find((x) => x.emoji === e)
    if (g) g.ids.push(uid)
    else groups.push({ emoji: e, ids: [uid] })
  }
  const myEmoji = meId ? rx[meId] : undefined

  return (
    <div className={'bub-row' + (mine ? ' mine' : '') + (hit ? ' hit' : '') + (grouped ? ' grouped' : '')} data-mid={m.id}>
      {!mine && (
        <span className="bub-av">
          {!grouped && (
            <button className="who-btn" onClick={(e) => props.onWho(e.clientX, e.clientY)} aria-label={t('{name}님 메뉴', { name: author })}>
              <Avatar name={author} size={30} />
            </button>
          )}
        </span>
      )}
      <div className="bub-col">
        {!mine && !grouped && (
          <button className="bub-name who-btn" onClick={(e) => props.onWho(e.clientX, e.clientY)}>{author}{isLeader ? ' · ' + t('팀장') : ''}</button>
        )}
        <div className="bub-line">
          <div
            ref={bubRef}
            className={'bub' + (m.deleted ? ' deleted' : '') + (m.sticker && !m.deleted ? ' stk' : '') + (m.file && !m.deleted ? ' file' : '') + (live ? ' holdable' : '') + (pressed ? ' pressed' : '') + (props.reads ? ' open' : '')}
            title={live ? (props.onTap ? t('누르면 읽은 사람, 길게 누르거나 오른쪽 클릭하면 메뉴') : t('길게 누르거나 오른쪽 클릭하면 메뉴가 열려요')) : undefined}
            {...hold}
          >
            {m.deleted ? t('삭제된 메시지예요') : (
              <>
                {m.forwarded && <span className="fwd-tag">↗ {t('전달됨')}</span>}
                {quote && (
                  <button className="quote" onClick={props.onQuote} title={t('원본 메시지로 이동')}>
                    {quote.author && <b>{quote.author}</b>}
                    <span>{quote.text}</span>
                  </button>
                )}
                {m.sticker && <img className="stk-img" src={stickerUrl(m.sticker)} alt={stickerLabel(m.sticker) || t('이모티콘')} draggable={false} />}
                {m.file && (m.file.memo ? <MemoFileCard f={m.file} /> : <FileCard f={m.file} mine={mine} />)}
                {m.body && !m.file && splitMentions(m.body, names).map((p, i) => (p.mention ? <span key={i} className="mn">{p.text}</span> : <Fragment key={i}>{p.text}</Fragment>))}
                {m.ref && <RefCard r={m.ref} onClick={() => props.onRef(m.ref!)} />}
              </>
            )}
          </div>
          <span className="bub-meta">
            {mine && !m.deleted && (
              confirm ? (
                <button className="bub-del sure" onClick={props.onDelete}>{t('삭제할까요?')}</button>
              ) : (
                <button className="bub-del" onClick={() => { setConfirm(true); setTimeout(() => setConfirm(false), 3000) }} aria-label={t('메시지 삭제')}>{t('삭제')}</button>
              )
            )}
            {props.unread > 0 && <b className="bub-unread" title={t('아직 안 읽은 사람 {n}명', { n: props.unread })}>{props.unread}</b>}
            <time>{timeLabel(m.createdAt)}</time>
          </span>
        </div>
        {props.reads}
        {groups.length > 0 && (
          <div className="rx-row">
            {groups.map((g) => (
              <button
                key={g.emoji}
                className={'rx-chip' + (g.emoji === myEmoji ? ' me' : '')}
                onClick={(e) => props.onChip(g.emoji, e.currentTarget.getBoundingClientRect())}
                aria-label={t('{emoji} 공감 {n}명', { emoji: g.emoji, n: g.ids.length })}
              >
                <span className="rx-e"><RxEmoji e={g.emoji} size={15} /></span>{g.ids.length}
              </button>
            ))}
          </div>
        )}
        {props.trayOpen && (
          <div className="rx-tray" role="menu" aria-label={t('이모지 반응')}>
            {QUICK.map((e) => (
              <button key={e} role="menuitem" className={e === myEmoji ? 'me' : ''} onClick={() => props.onReact(e)}><RxEmoji e={e} size={20} /></button>
            ))}
            <button className="rx-more" onClick={props.onMore} aria-label={t('다른 이모지 고르기')} title={t('다른 이모지 고르기')}>＋</button>
          </div>
        )}
      </div>
    </div>
  )
}

/** 메시지 메뉴: 꾹 누르거나 오른쪽 클릭한 말풍선 바로 아래에 작은 아이콘 줄 */
function MsgMenu(props: {
  m: Message
  rect: DOMRect
  mine: boolean
  /** 내가 단 공감 · 공감 달기 · 다른 이모지 고르기 */
  myEmoji?: string
  onReact: (e: string) => void
  onMore: () => void
  onReply: () => void
  onForward: () => void
  onCopy: () => void
  onDelete: () => void
  /** 이 메시지가 지금 공지인지 / 공지로 올리기·내리기 */
  pinned?: boolean
  onPin?: () => void
  onClose: () => void
}) {
  const { m, rect, mine, onClose } = props
  const [sure, setSure] = useState(false)
  useEsc(onClose)
  const ref = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; bl: number; bt: number } | null>(null)
  // 아이콘 줄은 말풍선 아래, 공감 고르기는 말풍선 위 (내 말풍선은 오른쪽 끝, 받은 말풍선은 왼쪽 끝에 맞춘다)
  // 자리가 없으면 아이콘 줄은 위로, 공감 고르기는 아래로 옮긴다
  useLayoutEffect(() => {
    const el = ref.current, bar = barRef.current
    if (!el || !bar) return
    const pad = 8
    const side = (w: number) => Math.min(Math.max(pad, mine ? rect.right - w : rect.left), window.innerWidth - w - pad)
    const w = el.offsetWidth, h = el.offsetHeight, bw = bar.offsetWidth, bh = bar.offsetHeight
    let top = rect.bottom + 6
    let bt = rect.top - bh - 6
    if (bt < pad) bt = Math.min(rect.bottom + 6, window.innerHeight - bh - pad)
    if (top + h > window.innerHeight - pad || bt === rect.bottom + 6) top = bt === rect.bottom + 6 ? bt + bh + 6 : Math.max(pad, rect.top - h - 6)
    setPos({ left: side(w), top, bl: side(bw), bt })
  }, [rect, mine, sure])
  // 길게 눌러 연 뒤 손가락을 떼는 순간, 그 자리 아이콘이 눌리지 않게:
  // 메뉴 안에서 새로 누른 경우(또는 키보드)만 누른 것으로 친다
  const pressed = useRef(false)
  const guard = {
    onPointerDownCapture: () => { pressed.current = true },
    onClickCapture: (e: React.MouseEvent) => {
      if (!pressed.current && e.detail !== 0) { e.preventDefault(); e.stopPropagation() }
    },
  }
  const btn = (icon: string, label: string, run: () => void, cls = '') => (
    <button className={cls} onClick={run} aria-label={label} title={label}><Icon name={icon} size={15} /></button>
  )
  return createPortal(
    <>
      <div className="mm-scrim" onPointerDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose() }} />
      <div ref={barRef} className="mm-react" role="menu" aria-label={t('공감')} style={pos ? { left: pos.bl, top: pos.bt } : { visibility: 'hidden' }} {...guard}>
        {QUICK.map((e) => (
          <button key={e} className={e === props.myEmoji ? 'me' : ''} onClick={() => props.onReact(e)} aria-label={e === QUICK_CHECK ? t('확인') : e}><RxEmoji e={e} size={24} /></button>
        ))}
        <button className="rx-more" onClick={props.onMore} aria-label={t('다른 이모지 고르기')}>＋</button>
      </div>
      <div ref={ref} className="mm-icons" role="menu" aria-label={t('메시지 메뉴')} style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }} {...guard}>
        {btn('reply', t('답장'), props.onReply)}
        {!m.file && btn('forward', t('전달'), props.onForward)}
        {m.body && !m.file && btn('copy', t('복사'), props.onCopy)}
        {props.onPin && m.body && !m.file && btn('megaphone', props.pinned ? t('공지 내리기') : t('공지로 등록'), props.onPin, props.pinned ? 'on' : '')}
        {mine && <span className="mm-icons-sep" />}
        {mine && (sure
          ? <button className="red sure" onClick={props.onDelete}>{t('삭제할까요?')}</button>
          : btn('trash', t('삭제'), () => setSure(true), 'red'))}
      </div>
    </>,
    document.body,
  )
}

/** 휴대폰 기본 이모지 전체 (국기·피부색 변형 제외, 직접 입력으로 고를 수 있음) */
const EMOJI_SECTIONS: { label: string; ranges: [number, number][] }[] = [
  { label: '표정', ranges: [[0x1f600, 0x1f64f], [0x1f910, 0x1f92f], [0x1f970, 0x1f97f], [0x1fae0, 0x1faef], [0x1f9d0, 0x1f9d0]] },
  { label: '손·사람', ranges: [[0x1f440, 0x1f450], [0x1f466, 0x1f487], [0x1f4aa, 0x1f4aa], [0x1f90c, 0x1f90f], [0x1f930, 0x1f93a], [0x1f9b0, 0x1f9b9], [0x1f9d1, 0x1f9df], [0x1faf0, 0x1faf8], [0x270a, 0x270b]] },
  { label: '하트', ranges: [[0x1f493, 0x1f49f], [0x1f5a4, 0x1f5a4], [0x1f90d, 0x1f90e], [0x1f9e1, 0x1f9e1], [0x1fa75, 0x1fa77], [0x1f48b, 0x1f48c], [0x1f4a2, 0x1f4af]] },
  { label: '동물·자연', ranges: [[0x1f400, 0x1f43f], [0x1f980, 0x1f9ae], [0x1f330, 0x1f344], [0x1fab0, 0x1fabf], [0x1f300, 0x1f32f]] },
  { label: '음식', ranges: [[0x1f345, 0x1f37f], [0x1f950, 0x1f96f], [0x1f9c0, 0x1f9cb], [0x1fad0, 0x1fadb]] },
  { label: '활동·물건', ranges: [[0x1f380, 0x1f3ff], [0x1f4b0, 0x1f4ff], [0x1f500, 0x1f5ff], [0x1f680, 0x1f6ff], [0x1f9e0, 0x1f9ff], [0x1fa70, 0x1faaf], [0x1f93b, 0x1f94f]] },
  { label: '기호', ranges: [[0x2600, 0x27bf], [0x2b00, 0x2bff]] },
]
let emojiCache: { label: string; list: string[] }[] | null = null
function emojiSections() {
  if (emojiCache) return emojiCache
  const seen = new Set<string>()
  const ok = /^\p{Emoji_Presentation}$/u
  emojiCache = EMOJI_SECTIONS.map((sec) => {
    const list: string[] = sec.label === '하트' ? ['❤️'] : []
    for (const [a, b] of sec.ranges) {
      for (let c = a; c <= b; c++) {
        const ch = String.fromCodePoint(c)
        if (ok.test(ch) && !seen.has(ch)) { seen.add(ch); list.push(ch) }
      }
    }
    return { label: sec.label, list }
  })
  return emojiCache
}

/** 입력한 글자에서 첫 이모지 하나를 꺼낸다 (국기·피부색 이모지도 그대로) */
function firstEmoji(text: string): string | null {
  // 글자 단위 나누기 (지원하지 않는 브라우저는 한 글자씩)
  const Seg = (Intl as any).Segmenter
  const parts: string[] = Seg
    ? [...new Seg(undefined, { granularity: 'grapheme' }).segment(text)].map((x: { segment: string }) => x.segment)
    : Array.from(text)
  // 국기는 지역 문자 2개가 모여야 완성
  return parts.find((p) => /\p{Extended_Pictographic}/u.test(p) || /^\p{Regional_Indicator}{2}$/u.test(p)) ?? null
}

/** 이모지 전체에서 고르기 */
function EmojiPicker({ mobile, onPick, onClose }: { mobile: boolean; onPick: (e: string) => void; onClose: () => void }) {
  useEsc(onClose)
  const sections = useMemo(emojiSections, [])
  const composing = useRef(false)
  const tryInput = (v: string) => {
    const e = firstEmoji(v)
    if (e) onPick(e)
  }
  return createPortal(
    <>
      <div className="mm-scrim dim" onPointerDown={onClose} />
      <div className={'emo-pick' + (mobile ? ' sheet' : '')} role="dialog" aria-label={t('이모지 고르기')}>
        <div className="emo-head">
          <b>{t('이모지 고르기')}</b>
          <button className="icon-btn" onClick={onClose} aria-label={t('닫기')}><Icon name="x" size={16} /></button>
        </div>
        <input
          className="emo-input"
          placeholder={t('휴대폰 이모지 키보드로 직접 입력')}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={(e) => { composing.current = false; tryInput(e.currentTarget.value) }}
          onChange={(e) => { if (!composing.current) tryInput(e.target.value) }}
          aria-label={t('이모지 직접 입력')}
        />
        <div className="emo-scroll">
          {sections.map((sec) => (
            <section key={sec.label}>
              <h5>{t(sec.label)}</h5>
              <div className="emo-grid">
                {sec.list.map((e) => <button key={e} onClick={() => onPick(e)}>{e}</button>)}
              </div>
            </section>
          ))}
        </div>
      </div>
    </>,
    document.body,
  )
}

/** 반응 칩을 누르면: 누가 어떤 이모지를 달았는지 + 나도 달기/취소 */
function ReactionWho(props: {
  rx: Record<string, string>
  /** 처음 열 탭 (누른 공감) */
  emoji: string
  mobile: boolean
  meId?: string
  nameOf: (id: string) => string
  /** 이름 옆 작은 글씨 (직급) */
  subOf: (id: string) => string
  onCancelMine: () => void
  onClose: () => void
}) {
  const { rx, meId, nameOf, subOf, onCancelMine, onClose, mobile } = props
  useEsc(onClose)
  const groups = new Map<string, string[]>()
  for (const [uid, e] of Object.entries(rx)) groups.set(e, [...(groups.get(e) ?? []), uid])
  const all = Object.keys(rx)
  const [tab, setTab] = useState<string>(groups.has(props.emoji) ? props.emoji : 'all')
  const list = tab === 'all' ? all : groups.get(tab) ?? []
  // 나를 맨 위로
  const people = [...list].sort((a, b) => (a === meId ? -1 : b === meId ? 1 : 0))
  return createPortal(
    <>
      <div className="mm-scrim dim" onPointerDown={onClose} />
      <div className={'rx-who' + (mobile ? ' sheet' : '')} role="dialog" aria-label={t('공감한 사람')}>
        {mobile && <div className="rx-grab" />}
        <div className="rx-who-h">
          <b>{t('공감한 사람')} {all.length}</b>
          {!mobile && <button className="icon-btn" onClick={onClose} aria-label={t('닫기')}><Icon name="x" size={16} /></button>}
        </div>
        <div className="rx-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>{t('전체')} {all.length}</button>
          {[...groups.entries()].map(([e, ids]) => (
            <button key={e} role="tab" aria-selected={tab === e} className={tab === e ? 'on' : ''} onClick={() => setTab(e)}>
              <span className="rx-e"><RxEmoji e={e} size={16} /></span>{ids.length}
            </button>
          ))}
        </div>
        <div className="rx-list">
          {people.map((id) => (
            <div key={id} className="rx-who-row">
              <Avatar uid={id} name={nameOf(id)} size={32} />
              <span className="rx-who-name">{nameOf(id)}<small>{id === meId ? t('나') : subOf(id)}</small></span>
              <span className="rx-e"><RxEmoji e={rx[id]} size={22} /></span>
            </div>
          ))}
        </div>
        {meId && rx[meId] && <button className="rx-who-btn" onClick={onCancelMine}>{t('내 공감 취소')}</button>}
      </div>
    </>,
    document.body,
  )
}

/** 전달하기: 팀 대화 또는 1:1 상대 고르기 */
export function ForwardPicker(props: {
  /** 전달할 메시지 (없으면 preview 를 보여 줌) */
  m?: Message
  preview?: string
  /** 창 제목 (기본 "전달하기") */
  title?: string
  targets: { id: string; name: string; sub: string }[]
  onSend: (toId: string | null) => void
  onClose: () => void
}) {
  const { m, targets, onSend, onClose } = props
  const title = props.title ?? t('전달하기')
  useEsc(onClose)
  const [pick, setPick] = useState<string | null | undefined>(undefined) // null = 팀 대화
  const pickName = pick === null ? t('팀 대화') : targets.find((x) => x.id === pick)?.name
  return createPortal(
    <>
      <div className="mm-scrim dim" onPointerDown={onClose} />
      <div className="fwd-pick" role="dialog" aria-label={title}>
        <div className="emo-head">
          <b>{title}</b>
          <button className="icon-btn" onClick={onClose} aria-label={t('닫기')}><Icon name="x" size={16} /></button>
        </div>
        <div className="fwd-preview">{m ? snippet(m) : props.preview}</div>
        <div className="fwd-list">
          <button className={'fwd-row' + (pick === null ? ' on' : '')} onClick={() => setPick(null)}>
            <span className="fwd-team"><Icon name="users" size={16} /></span>
            <span className="fwd-name">{t('팀 대화')}<small>{t('팀 모두에게')}</small></span>
            {pick === null && <Icon name="check" size={16} />}
          </button>
          {targets.map((x) => (
            <button key={x.id} className={'fwd-row' + (pick === x.id ? ' on' : '')} onClick={() => setPick(x.id)}>
              <Avatar name={x.name} size={30} />
              <span className="fwd-name">{x.name}<small>{x.sub}</small></span>
              {pick === x.id && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
        <button className="fwd-send" disabled={pick === undefined} onClick={() => pick !== undefined && onSend(pick)}>
          {pick === undefined ? t('보낼 곳을 고르세요') : pick === null ? t('팀 대화로 보내기') : t('{name}님에게 보내기', { name: pickName ?? '' })}
        </button>
      </div>
    </>,
    document.body,
  )
}

/** 내 말풍선을 한 번 눌렀을 때: 말풍선 아래에 펼치는 팀원별 읽은 시각 */
function ReadReceipts(props: {
  m: Message
  people: { id: string; name: string; leader: boolean }[]
  load: (id: string) => Promise<Record<string, number>>
}) {
  const { m, people, load } = props
  const [reads, setReads] = useState<Record<string, number> | null>(null)

  useEffect(() => {
    let alive = true
    load(m.id).then((r) => alive && setReads(r))
    return () => { alive = false }
  }, [m.id, load])

  const read = people.filter((p) => reads?.[p.id]).sort((a, b) => reads![a.id] - reads![b.id])
  const unread = people.filter((p) => !reads?.[p.id])

  return (
    <div className="rr inline" role="region" aria-label={t('읽은 사람')}>
      <h4>{reads ? t('{a}명 읽음 · {b}명 안 읽음', { a: read.length, b: unread.length }) : t('불러오는 중…')}</h4>
      {reads && (
        <>
          {read.map((p) => (
            <div key={p.id} className="rr-row">
              <Avatar uid={p.id} name={p.name} size={22} />
              <span>{p.name}{p.leader ? ' · ' + t('팀장') : ''}</span>
              <small>{timeLabel(reads[p.id])}</small>
            </div>
          ))}
          {unread.length > 0 && <div className="rr-sub">{t('안 읽음')}</div>}
          {unread.map((p) => (
            <div key={p.id} className="rr-row no">
              <Avatar uid={p.id} name={p.name} size={22} />
              <span>{p.name}{p.leader ? ' · ' + t('팀장') : ''}</span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}

/** 그룹 대화방 사진: 사람 사진을 최대 3장 겹쳐서 */
function GroupAvatar({ ids, size }: { ids: string[]; size: number }) {
  const { userOf } = useStore()
  const show = ids.slice(0, 3)
  const s = Math.round(size * 0.66)
  const spots = show.length === 1 ? [[0, 0]] : show.length === 2 ? [[0, 0], [size - s, size - s]] : [[0, 0], [size - s, 2], [(size - s) / 2, size - s]]
  return (
    <span className="group-av" style={{ width: size, height: size }} aria-hidden="true">
      {show.map((id, i) => (
        <span key={id} style={{ left: spots[i][0], top: spots[i][1] }}>
          <Avatar uid={id} name={userOf(id).name} size={show.length === 1 ? size : s} />
        </span>
      ))}
    </span>
  )
}

/**
 * 대화상대 초대: 팀원을 체크해서 고른다 (여러 명)
 * - locked: 이미 대화에 있는 사람 (회색 체크, 바꿀 수 없음)
 * - 1:1 대화에서 고르면 새 그룹 대화방, 그룹 대화방에서 고르면 그 방에 초대
 */
function InviteSheet({ locked, group, onClose, onDone }: { locked: string[]; group: boolean; onClose: () => void; onDone: (ids: string[]) => void }) {
  const { chatMembers: tableMembers, userOf, me } = useStore()
  const { isMobile } = useUI()
  useEsc(onClose)
  const [picked, setPicked] = useState<string[]>([])
  const people = tableMembers.filter((m) => m.userId !== me?.id)
  const toggle = (id: string) => setPicked((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]))
  const sub = (id: string) => {
    const m = tableMembers.find((x) => x.userId === id)
    return m?.role === 'leader' ? t('팀장') : m?.title ?? ''
  }
  const chosen = [...locked, ...picked]
  const label = picked.length === 0
    ? t('초대할 사람을 고르세요')
    : group
      ? t('{n}명 초대하기', { n: picked.length })
      : t('{n}명과 그룹 대화 시작', { n: chosen.length })
  return createPortal(
    <>
      <div className="mm-scrim dim" onPointerDown={onClose} />
      <div className={'inv-sheet' + (isMobile ? ' sheet' : '')} role="dialog" aria-label={t('대화상대 초대')}>
        <div className="emo-head">
          <b>{t('대화상대 초대')}</b>
          <button className="icon-btn" onClick={onClose} aria-label={t('닫기')}><Icon name="x" size={16} /></button>
        </div>
        <div className="inv-chips">
          {chosen.map((id) => (
            <button key={id} className="inv-chip" onClick={() => !locked.includes(id) && toggle(id)} disabled={locked.includes(id)} aria-label={userOf(id).name}>
              <Avatar uid={id} name={userOf(id).name} size={38} />
              <span>{userOf(id).name}</span>
              {!locked.includes(id) && <i><Icon name="x" size={10} /></i>}
            </button>
          ))}
        </div>
        <div className="inv-list">
          {people.map((m) => {
            const lock = locked.includes(m.userId)
            const on = lock || picked.includes(m.userId)
            return (
              <button key={m.userId} className="inv-row" onClick={() => !lock && toggle(m.userId)} disabled={lock} role="checkbox" aria-checked={on}>
                <Avatar uid={m.userId} name={userOf(m.userId).name} size={34} />
                <span className="inv-name">{userOf(m.userId).name} <small>{sub(m.userId)}</small></span>
                <span className={'inv-ck' + (lock ? ' lock' : on ? ' on' : '')}>{on && <Icon name="check" size={14} />}</span>
              </button>
            )
          })}
        </div>
        <button className="fwd-send" disabled={picked.length === 0} onClick={() => onDone(picked)}>{label}</button>
      </div>
    </>,
    document.body,
  )
}

/** 예약 시각 "오늘 오후 6:00" / "내일 오전 9:00" / "11. 30.(월) 오전 9:00" */
function fmtWhen(ms: number) {
  const d = new Date(ms)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const today = todayStr()
  const head = day === today ? t('오늘') : day === addDays(today, 1) ? t('내일') : fmtMonthDay(day)
  return `${head} ${timeLabel(ms)}`
}

/** 날짜·시간 입력칸 값 ↔ ms */
const toDateInput = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const toTimeInput = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const fromInputs = (date: string, time: string) => (date && time ? new Date(`${date}T${time}:00`).getTime() : NaN)
/** 처음 보여 줄 시각: 다음 정각 */
const nextHour = () => {
  const d = new Date()
  d.setHours(d.getHours() + 1, 0, 0, 0)
  return d.getTime()
}

/** 날짜·시간 고르기 (휴대폰은 기본 날짜·시간 휠이 열린다) */
function WhenFields({ at, onChange }: { at: number; onChange: (ms: number) => void }) {
  const date = Number.isNaN(at) ? '' : toDateInput(at)
  const time = Number.isNaN(at) ? '' : toTimeInput(at)
  return (
    <div className="sched-fields">
      <input type="date" value={date} min={todayStr()} onChange={(e) => onChange(fromInputs(e.target.value, time))} aria-label={t('날짜')} />
      <input type="time" value={time} onChange={(e) => onChange(fromInputs(date, e.target.value))} aria-label={t('시간')} />
    </div>
  )
}

/** '보내기 예약'을 누르면: 보낼 날짜·시간 고르기 */
function SchedulePicker({ text, onPick, onClose }: { text: string; onPick: (ms: number) => void; onClose: () => void }) {
  useEsc(onClose)
  const [at, setAt] = useState(nextHour)
  const ok = !Number.isNaN(at) && at > Date.now() + 30000
  return createPortal(
    <>
      <div className="mm-scrim dim" onPointerDown={onClose} />
      <div className="fwd-pick sched-pick" role="dialog" aria-label={t('보내기 예약')}>
        <div className="emo-head">
          <b>{t('보내기 예약')}</b>
          <button className="icon-btn" onClick={onClose} aria-label={t('닫기')}><Icon name="x" size={16} /></button>
        </div>
        <div className="fwd-preview">{text.trim()}</div>
        <WhenFields at={at} onChange={setAt} />
        <p className="sched-note">{ok ? t('{when}에 보내요', { when: fmtWhen(at) }) : t('지금보다 뒤의 시간을 골라 주세요')}</p>
        <button className="fwd-send" disabled={!ok} onClick={() => ok && onPick(at)}>{t('예약하기')}</button>
      </div>
    </>,
    document.body,
  )
}

/** 입력칸 위 '예약된 메시지 n개'를 누르면: 대화방처럼 날짜별 말풍선 목록. 말풍선을 누르면 메뉴 */
function ScheduledList({ items, onClose }: { items: ScheduledMessage[]; onClose: () => void }) {
  const { reschedule, cancelScheduled, sendScheduledNow, editScheduled } = useStore()
  const { showToast, isMobile } = useUI()
  // 메뉴가 열린 말풍선 / 시간 바꾸기 / 내용 고치기
  const [menu, setMenu] = useState<{ id: string; top: number } | null>(null)
  const [timeOf, setTimeOf] = useState<{ id: string; at: number } | null>(null)
  const [textOf, setTextOf] = useState<{ id: string; body: string } | null>(null)
  useEsc(() => { if (menu) setMenu(null); else if (timeOf) setTimeOf(null); else if (textOf) setTextOf(null); else onClose() })
  // 다 보내거나 취소하면 닫는다
  useEffect(() => { if (!items.length) onClose() }, [items.length, onClose])
  // 날짜별로 묶기 (보낼 시각 순)
  const days: { day: string; list: ScheduledMessage[] }[] = []
  for (const x of items) {
    const day = toDateInput(x.sendAt)
    const last = days[days.length - 1]
    if (last?.day === day) last.list.push(x)
    else days.push({ day, list: [x] })
  }
  const cur = items.find((x) => x.id === menu?.id)
  const timeOk = !!timeOf && !Number.isNaN(timeOf.at) && timeOf.at > Date.now() + 30000
  return createPortal(
    <>
      {!isMobile && <div className="mm-scrim dim" onPointerDown={onClose} />}
      <div className={'sched-view' + (isMobile ? ' mob' : '')} role="dialog" aria-label={t('예약된 메시지')}>
        <div className="sv-top">
          <button className="sv-back" onClick={onClose}>{isMobile ? <><Icon name="chevL" size={16} />{t('대화')}</> : null}</button>
          <b>{t('예약된 메시지')} <span>{items.length}</span></b>
          <span className="sv-side">{!isMobile && <button className="icon-btn" onClick={onClose} aria-label={t('닫기')}><Icon name="x" size={16} /></button>}</span>
        </div>
        <div className="sv-list">
          {days.map((g) => (
            <Fragment key={g.day}>
              <span className="chat-day">{fmtLong(g.day)}</span>
              {g.list.map((x) => (
                <div key={x.id} className="sv-row">
                  <span className="sv-time"><Icon name="clock" size={11} />{timeLabel(x.sendAt)}</span>
                  <button
                    className={'sv-bub' + (menu?.id === x.id ? ' sel' : '')}
                    onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ id: x.id, top: r.bottom + 6 }) }}
                  >{x.body}</button>
                </div>
              ))}
            </Fragment>
          ))}
        </div>
        <p className="sv-foot">{t('말풍선을 누르면 시간 바꾸기·지금 보내기·내용 고치기·취소를 할 수 있어요')}</p>
      </div>

      {menu && cur && (
        <>
          <div className="popover-scrim sv-scrim" onPointerDown={() => setMenu(null)} />
          <div className="sv-menu" role="menu" style={{ top: Math.min(menu.top, innerHeight - 210) }}>
            <button role="menuitem" onClick={() => { setTimeOf({ id: cur.id, at: cur.sendAt }); setMenu(null) }}><Icon name="clock" size={16} />{t('시간 바꾸기')}</button>
            <button role="menuitem" onClick={() => { sendScheduledNow(cur.id); setMenu(null); showToast(t('보냈어요')) }}><Icon name="send" size={16} />{t('지금 보내기')}</button>
            <button role="menuitem" onClick={() => { setTextOf({ id: cur.id, body: cur.body }); setMenu(null) }}><Icon name="note" size={16} />{t('내용 고치기')}</button>
            <button role="menuitem" className="red" onClick={() => { cancelScheduled(cur.id); setMenu(null); showToast(t('예약을 취소했어요')) }}><Icon name="trash" size={16} />{t('예약 취소')}</button>
          </div>
        </>
      )}

      {timeOf && (
        <>
          <div className="mm-scrim dim sv-over" onPointerDown={() => setTimeOf(null)} />
          <div className="fwd-pick sched-pick sv-over" role="dialog" aria-label={t('시간 바꾸기')}>
            <div className="emo-head">
              <b>{t('시간 바꾸기')}</b>
              <button className="icon-btn" onClick={() => setTimeOf(null)} aria-label={t('닫기')}><Icon name="x" size={16} /></button>
            </div>
            <WhenFields at={timeOf.at} onChange={(ms) => setTimeOf({ id: timeOf.id, at: ms })} />
            <p className="sched-note">{timeOk ? t('{when}에 보내요', { when: fmtWhen(timeOf.at) }) : t('지금보다 뒤의 시간을 골라 주세요')}</p>
            <button className="fwd-send" disabled={!timeOk} onClick={() => { reschedule(timeOf.id, timeOf.at); showToast(t('{when}으로 바꿨어요', { when: fmtWhen(timeOf.at) })); setTimeOf(null) }}>{t('저장')}</button>
          </div>
        </>
      )}

      {textOf && (
        <>
          <div className="mm-scrim dim sv-over" onPointerDown={() => setTextOf(null)} />
          <div className="fwd-pick sched-pick sv-over" role="dialog" aria-label={t('내용 고치기')}>
            <div className="emo-head">
              <b>{t('내용 고치기')}</b>
              <button className="icon-btn" onClick={() => setTextOf(null)} aria-label={t('닫기')}><Icon name="x" size={16} /></button>
            </div>
            <textarea className="sv-edit" value={textOf.body} maxLength={1000} autoFocus onChange={(e) => setTextOf({ id: textOf.id, body: e.target.value })} />
            <button className="fwd-send" disabled={!textOf.body.trim()} onClick={() => { editScheduled(textOf.id, textOf.body); showToast(t('고쳤어요')); setTextOf(null) }}>{t('저장')}</button>
          </div>
        </>
      )}
    </>,
    document.body,
  )
}

/** 대화방 맨 위 공지 띠: 누르면 그 메시지로, ⌄ 로 접기·내리기 */
function PinBar({ pin, by, canJump, onJump, onUnpin }: { pin: ChatPin; by: string; canJump: boolean; onJump: () => void; onUnpin: () => void }) {
  // 접기는 나에게만 (같은 공지는 다시 열 때까지 접힌 채로)
  const foldKey = 'weekendar-pin-fold'
  const readFold = () => { try { return (JSON.parse(localStorage.getItem(foldKey) ?? '{}') as Record<string, string>)[pin.scope] === pin.messageId } catch { return false } }
  const [folded, setFolded] = useState(readFold)
  const [open, setOpen] = useState(false) // 전체 내용 펼치기
  const [menu, setMenu] = useState(false)
  // 내 화면에서 지우기: 나에게만, 이 공지만 (새 공지가 올라오면 다시 보인다)
  const { showToast } = useUI()
  const { me, hidePin } = useStore()
  const hideKey = 'weekendar-pin-hide'
  // 계정에 저장된 기록(다시 로그인·다른 기기에서도 유지) + 예전에 이 기기에만 저장한 기록
  const readHide = () => me?.hiddenPins?.[pin.scope] === pin.messageId || (() => { try { return (JSON.parse(localStorage.getItem(hideKey) ?? '{}') as Record<string, string>)[pin.scope] === pin.messageId } catch { return false } })()
  const [hidden, setHidden] = useState(readHide)
  useEffect(() => { setFolded(readFold()); setHidden(readHide()); setOpen(false) }, [pin.scope, pin.messageId, me?.hiddenPins?.[pin.scope]]) // eslint-disable-line react-hooks/exhaustive-deps
  const hide = () => {
    try {
      const all = JSON.parse(localStorage.getItem(hideKey) ?? '{}') as Record<string, string>
      all[pin.scope] = pin.messageId
      localStorage.setItem(hideKey, JSON.stringify(all))
    } catch { /* 저장 못 해도 지금 화면에서는 지움 */ }
    hidePin(pin.scope, pin.messageId)
    setHidden(true)
    setMenu(false)
    showToast(t('내 화면에서 공지를 지웠어요. 새 공지가 올라오면 다시 보여요'))
  }
  const fold = (v: boolean) => {
    try {
      const all = JSON.parse(localStorage.getItem(foldKey) ?? '{}') as Record<string, string>
      if (v) all[pin.scope] = pin.messageId
      else delete all[pin.scope]
      localStorage.setItem(foldKey, JSON.stringify(all))
    } catch { /* 저장 못 해도 화면에서는 접힘 */ }
    setFolded(v)
    setMenu(false)
  }
  if (hidden) return null
  if (folded) {
    return (
      <button className="pin-folded" onClick={() => fold(false)} aria-label={t('공지 펼치기')} title={t('공지 펼치기')}>
        <Icon name="megaphone" size={15} />
      </button>
    )
  }
  return (
    <div className={'pin-bar' + (open ? ' open' : '')}>
      <span className="pin-ic"><Icon name="megaphone" size={16} /></span>
      <button className="pin-txt" onClick={() => (canJump ? onJump() : setOpen((v) => !v))}>
        <small>{t('공지 · {name}', { name: by })}</small>
        <span>{pin.body}</span>
      </button>
      <button className="icon-btn pin-more" onClick={() => setMenu((v) => !v)} aria-label={t('공지 메뉴')} aria-expanded={menu}>
        <Icon name="chevD" size={15} />
      </button>
      {menu && (
        <>
          <div className="popover-scrim" onPointerDown={() => setMenu(false)} />
          <div className="pin-menu" role="menu">
            <button role="menuitem" onClick={() => { setOpen((v) => !v); setMenu(false) }}>{open ? t('한 줄로 보기') : t('전체 보기')}</button>
            <button role="menuitem" onClick={() => fold(true)}>{t('접기')}</button>
            <button role="menuitem" onClick={hide}>{t('내 화면에서 지우기')}</button>
            <button role="menuitem" className="red" onClick={() => { setMenu(false); onUnpin() }}>{t('공지 내리기')}</button>
          </div>
        </>
      )}
    </div>
  )
}

/** 이모티콘 고르기 판 (입력칸 위). 누르면 바로 보낸다 */
function StickerPick({ onPick, onClose }: { onPick: (code: string) => void; onClose: () => void }) {
  useEsc(onClose)
  const [packId, setPackId] = useState(STICKER_PACKS[0].id)
  const pack = STICKER_PACKS.find((p) => p.id === packId) ?? STICKER_PACKS[0]
  return (
    <>
      <div className="popover-scrim" onMouseDown={onClose} />
      <div className="stk-pick" role="dialog" aria-label={t('이모티콘')}>
        <div className="stk-grid">
          {pack.items.map((x) => (
            <button key={x.id} onClick={() => onPick(pack.id + '/' + x.id)} title={x.label} aria-label={x.label}>
              <img src={stickerUrl(pack.id + '/' + x.id)} alt="" draggable={false} />
            </button>
          ))}
        </div>
        <div className="stk-tabs">
          {STICKER_PACKS.map((p) => (
            <button key={p.id} className={p.id === pack.id ? 'on' : ''} onClick={() => setPackId(p.id)} title={p.name} aria-label={p.name}>
              <img src={stickerUrl(p.id + '/' + p.icon)} alt="" draggable={false} />
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

/** 대화 달력: 대화가 있었던 날은 파랗게(많을수록 진하게), 없던 날은 연한 회색. 누르면 그날 대화로 이동 */
function ChatCalendar({ scope, onClose }: { scope: string; onClose: () => void }) {
  const { chatDays, revealDay } = useStore()
  const { setChatJump, showToast } = useUI()
  useEsc(onClose)
  const today = todayStr()
  const [ym, setYm] = useState(() => today.slice(0, 7))
  const [counts, setCounts] = useState<Record<string, number> | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5, 7)) - 1
  const grid = useMemo(() => monthGrid(y, mo), [y, mo])
  // 6주 중 이번 달이 없는 마지막 줄은 뺀다
  const cells = grid.slice(0, grid[35].slice(0, 7) === ym ? 42 : 35)
  useEffect(() => {
    let live = true
    setCounts(null)
    chatDays(scope, cells[0], cells[cells.length - 1]).then((c) => { if (live) setCounts(c) })
    return () => { live = false }
  }, [scope, ym]) // eslint-disable-line react-hooks/exhaustive-deps
  const shift = (n: number) => {
    const d = new Date(y, mo + n, 1)
    setYm(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  const level = (n: number) => (n >= 10 ? 3 : n >= 5 ? 2 : 1)
  async function pick(day: string) {
    if (busy) return
    setBusy(day)
    const id = await revealDay(scope, day)
    setBusy(null)
    if (!id) { showToast(t('그날 대화를 찾을 수 없어요')); return }
    setChatJump(`day:${day}:${id}`)
    onClose()
  }
  return (
    <>
      <div className="popover-scrim" onMouseDown={onClose} />
      <div className="ccal" role="dialog" aria-label={t('대화 달력')}>
        <div className="ccal-head">
          <strong>{monthTitle(y, mo)}</strong>
          <button className="icon-btn" onClick={() => shift(-1)} aria-label={t('이전 달')}><Icon name="chevL" size={16} /></button>
          <button className="icon-btn" onClick={() => shift(1)} disabled={ym >= today.slice(0, 7)} aria-label={t('다음 달')}><Icon name="chevR" size={16} /></button>
        </div>
        <div className="ccal-dow">{dowHeads().map((d, i) => <span key={i}>{d}</span>)}</div>
        <div className={'ccal-grid' + (counts ? '' : ' loading')}>
          {cells.map((d) => {
            const n = counts?.[d] ?? 0
            const other = d.slice(0, 7) !== ym
            const label = t('{date} · 대화 {n}개', { date: fmtMonthDay(d), n })
            return n > 0 && !other ? (
              <button key={d} className={'ccal-d l' + level(n) + (d === today ? ' today' : '') + (busy === d ? ' busy' : '')} onClick={() => pick(d)} data-tip={label} aria-label={label}>
                {Number(d.slice(8))}
              </button>
            ) : (
              <span key={d} className={'ccal-d none' + (other ? ' other' : '') + (d === today ? ' today' : '')}>{Number(d.slice(8))}</span>
            )
          })}
        </div>
        <div className="ccal-foot">
          <span>{t('날짜를 누르면 그날 대화로 이동해요')}</span>
          <span className="ccal-legend" aria-hidden>{t('적음')}<i className="l1" /><i className="l2" /><i className="l3" />{t('많음')}</span>
        </div>
      </div>
    </>
  )
}

/** 대화의 파일 카드: 누르면 구글 드라이브에서 열고, ↓ 는 바로 내려받기. 올리는 중이면 진행 막대 */
function FileCard({ f, mine, pct, err }: { f: FileMeta; mine?: boolean; pct?: number; err?: string }) {
  const { showToast } = useUI()
  const k = kindOf(f.name)
  const demo = f.id.startsWith('demo-')
  const uploading = pct !== undefined || !!err
  const open = (url: string) => {
    if (demo) { showToast(t('체험 모드에서는 실제 파일을 보내지 않아요')); return }
    window.open(url, '_blank', 'noopener')
  }
  const meta = err ? err
    : pct !== undefined ? t('보내는 중 {p}%', { p: Math.round(pct * 100) }) + ' · ' + sizeLabel(f.size)
    : mine ? sizeLabel(f.size) + ' · ' + t('{n}명에게 공유됨', { n: f.shared ?? 0 })
    : sizeLabel(f.size)
  return (
    <div className={'fcard' + (err ? ' err' : '')}>
      <button className="fcard-main" onClick={() => !uploading && open(viewUrl(f))} disabled={uploading} title={uploading ? undefined : t('구글 드라이브에서 열기')}>
        <span className="fcard-ext" style={{ background: k.color }}>{k.ext}</span>
        <span className="fcard-txt">
          <b>{f.name}</b>
          <small>{meta}</small>
        </span>
      </button>
      {!uploading && !mine && (
        <button className="fcard-dl" onClick={() => open(downloadUrl(f.id))} aria-label={t('내려받기')} title={t('내려받기')}><Icon name="download" size={16} /></button>
      )}
      {pct !== undefined && !err && <i className="fcard-bar" style={{ width: Math.max(4, pct * 100) + '%' }} />}
    </div>
  )
}

/** 대화로 받은 메모(.md): 미리보기 + [내 메모에 추가] [내려받기] */
function MemoFileCard({ f }: { f: FileMeta }) {
  const { memoShareText, importMemo } = useStore()
  const { showToast } = useUI()
  const [busy, setBusy] = useState(false)
  const n = f.memo?.count ?? 0
  async function get(): Promise<string | null> {
    const md = await memoShareText(f.id)
    if (md === null) showToast(t('메모를 불러올 수 없어요. 보낸 사람이 지웠을 수 있어요.'))
    return md
  }
  async function add() {
    if (busy) return
    setBusy(true)
    try {
      const md = await get()
      if (md === null) return
      const id = await importMemo(md, f.name)
      if (!id) return
      markNew(id)
      showToast(t('‘{name}’ 메모를 내 메모에 추가했어요', { name: f.name.replace(/\.md$/i, '') }))
    } finally { setBusy(false) }
  }
  async function save() {
    const md = await get()
    if (md !== null) downloadMd(md, f.name)
  }
  return (
    <div className="fcard mcard">
      <div className="fcard-main mcard-main">
        <span className="fcard-ext mcard-ext">MD</span>
        <span className="fcard-txt">
          <b>{f.name}</b>
          <small>{t('메모') + (n ? ' · ' + t('하위 메모 {n}개 포함', { n }) : '') + ' · ' + sizeLabel(f.size)}</small>
        </span>
      </div>
      {f.memo?.preview && <p className="mcard-prev">{f.memo.preview}</p>}
      <div className="mcard-btns">
        <button className="pri" onClick={add} disabled={busy}>{busy ? t('추가하는 중…') : t('내 메모에 추가')}</button>
        <button onClick={save}>{t('내려받기')}</button>
      </div>
    </div>
  )
}

/** 처음 파일을 보낼 때 한 번: 구글 드라이브 연결 안내 */
function DriveAsk({ email, onClose }: { email?: string; onClose: () => void }) {
  useEsc(onClose)
  return createPortal(
    <>
      <div className="drive-dim" onClick={onClose} />
      <div className="drive-ask" role="dialog" aria-modal="true" aria-label={t('구글 드라이브로 파일 보내기')}>
        <span className="drive-ic"><Icon name="addBox" size={26} /></span>
        <h3>{t('구글 드라이브로 파일 보내기')}</h3>
        <ul>
          <li><b>1</b><span>{t("파일은 내 구글 드라이브의 'Weekendar' 폴더에 올라가요.")}</span></li>
          <li><b>2</b><span>{t('이 대화에 있는 사람에게만 보기 권한이 자동으로 공유돼요.')}</span></li>
          <li><b>3</b><span>{t('Weekendar 서버에는 파일이 저장되지 않아요. 받는 사람은 누르면 바로 열려요.')}</span></li>
        </ul>
        <button className="drive-go" onClick={() => void connectDrive(email)}>{t('구글 드라이브 연결')}</button>
        <button className="drive-later" onClick={onClose}>{t('다음에')}</button>
      </div>
    </>,
    document.body,
  )
}
