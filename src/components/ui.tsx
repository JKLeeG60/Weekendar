import { useContext, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { t } from '../lib/i18n'
import { Ctx } from '../lib/store'

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 480,
  big,
  at,
  className,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  /** 제목을 크게 (일정 상세처럼 제목이 곧 내용일 때) */
  big?: boolean
  /** 이 위치(누른 자리) 옆에 작은 창으로 띄우기 (데스크탑 팀원 메뉴) */
  at?: { x: number; y: number }
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // 브라우저 기본 창(<dialog>)으로 연다: 뒤 화면 막기, 초점 가두기, 닫은 뒤 초점 돌려주기를 브라우저가 해 준다
  useLayoutEffect(() => {
    const d = ref.current
    if (!d) return
    // React 의 autoFocus 는 창이 열리기 전에 실행되어 무시되므로, 연 뒤에 그 입력칸에 다시 초점을 준다
    const want = d.querySelector<HTMLElement>('[data-autofocus]')
    if (!d.open) d.showModal()
    // 누른 자리 옆에 띄우되 화면 밖으로 나가지 않게
    if (at) {
      // 크기는 열리는 효과(살짝 작게 시작)의 영향을 받지 않는 offset 값으로 잰다
      const r = { width: d.offsetWidth, height: d.offsetHeight }
      d.style.left = Math.max(8, Math.min(at.x + 8, innerWidth - r.width - 8)) + 'px'
      const top = Math.max(8, Math.min(at.y + 8, innerHeight - r.height - 8))
      d.style.top = top + 'px'
      // 말풍선 꼬리: 누른 자리 높이에 맞춘다 (휴대폰 팀원 메뉴)
      d.style.setProperty('--tail-y', Math.max(14, Math.min(at.y + 30 - top, r.height - 22)) + 'px')
    }
    // 초점을 줄 입력칸이 없으면 창 자체에 초점 (첫 버튼에 파란 초점 테두리가 생기지 않게)
    if (want) want.focus()
    else d.focus()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={'modal' + (at ? ' at' : '') + (className ? ' ' + className : '')}
      style={{ width: `${width / 16}rem` }}
      aria-labelledby={titleId}
      tabIndex={-1}
      // Esc 키·안드로이드 뒤로가기: 브라우저가 직접 닫지 않게 막고, 앱 상태(onClose)로 닫는다
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      // 창 바깥(어두운 배경)을 누르면 닫기. 배경을 누르면 이벤트 대상이 <dialog> 자신이 된다
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal-head">
        <h2 id={titleId} className={big ? 'big' : undefined}>{title}</h2>
        <button className="icon-btn" onClick={onClose} aria-label={t('닫기')}>
          <Icon name="x" />
        </button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </dialog>
  )
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={'switch' + (on ? ' on' : '')}
      onClick={() => onChange(!on)}
    >
      <span />
    </button>
  )
}

export function Avatar({ name, size = 28, online, uid }: { name: string; size?: number; online?: boolean; uid?: string }) {
  // uid 를 주면 그 사람의 프로필 사진을 보여 준다 (사진이 없으면 이름 첫 글자)
  const photo = useContext(Ctx)?.db.users.find((u) => u.id === uid)?.photoUrl
  const hues = [210, 262, 150, 28, 340, 190, 100]
  const h = hues[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length]
  return (
    <span
      className={'avatar' + (online ? ' on' : '')}
      title={online ? t('접속 중') : undefined}
      style={{
        width: size / 16 + 'rem',
        height: size / 16 + 'rem',
        fontSize: size * 0.42 / 16 + 'rem',
        background: `hsl(${h} 70% 92%)`,
        color: `hsl(${h} 55% 32%)`,
      }}
    >
      {photo ? <img src={photo} alt="" draggable={false} /> : name.slice(0, 1)}
    </span>
  )
}

const PATHS: Record<string, ReactNode> = {
  x: <path d="M6 6l12 12M18 6L6 18" />,
  chevL: <path d="M15 5l-7 7 7 7" />,
  chevR: <path d="M9 5l7 7-7 7" />,
  chevD: <path d="M6 9l6 6 6-6" />,
  chevU: <path d="M6 15l6-6 6 6" />,
  search: <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM20 20l-4.8-4.8" />,
  key: <path d="M14.5 3.5a5 5 0 11-4.7 6.7L3.5 16.5V20h3.5v-2.5h2.5V15l1.2-1.2a5 5 0 013.8-10.3zM16 7.5h.01" />,
  plus: <path d="M12 5v14M5 12h14" />,
  bell: <path d="M6 9a6 6 0 1112 0c0 5 2 6 2 6H4s2-1 2-6zM10 19a2 2 0 004 0" />,
  users: <path d="M16 20v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM21 20v-1a4 4 0 00-3-3.9M15.5 4.2a3.5 3.5 0 010 6.6" />,
  moon: <path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z" />,
  sun: <path d="M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />,
  panel: <path d="M4 5h16v14H4zM15 5v14" />,
  expand: <path d="M15 4h5v5M20 4l-6 6M9 20H4v-5M4 20l6-6" />,
  shrink: <path d="M14 5v5h5M20 4l-6 6M10 19v-5H5M4 20l6-6" />,
  /** 압정 (메모 고정) */
  tack: <path d="M12 17v5M9 10.8a2 2 0 01-1.1 1.8l-1.8.9A2 2 0 005 15.2v.8a1 1 0 001 1h12a1 1 0 001-1v-.8a2 2 0 00-1.1-1.8l-1.8-.9a2 2 0 01-1.1-1.8V7a1 1 0 011-1 2 2 0 000-4H8a2 2 0 000 4 1 1 0 011 1z" />,
  /** 압정 빼기 (고정 해제) */
  untack: <path d="M12 17v5M15 9.3V7a1 1 0 011-1 2 2 0 000-4H8a2 2 0 00-.9.2M9 9v1.8a2 2 0 01-1.1 1.8l-1.8.9A2 2 0 005 15.2v.8a1 1 0 001 1h11M3 3l18 18" />,
  pin: <path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11zM12 12a2 2 0 100-4 2 2 0 000 4z" />,
  clock: <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2" />,
  up: <path d="M6 14l6-6 6 6" />,
  down: <path d="M6 10l6 6 6-6" />,
  grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
  swap: <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
  star: <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" />,
  pen: <path d="M4 20h4L19 9a2.1 2.1 0 00-3-3L5 17zM14.5 7.5l3 3" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  flag: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  print: <path d="M7 9V4h10v5M7 17H5a2 2 0 01-2-2v-4a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2h-2M7 14h10v6H7z" />,
  download: <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14" />,
  megaphone: <path d="M4 10v4a1 1 0 001 1h2l6 4V5L7 9H5a1 1 0 00-1 1zM17 9a4 4 0 010 6M8 15l1 5" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  copy: <path d="M9 9h11v11H9zM5 15V4h11" />,
  cal: <path d="M5 6h14v14H5zM5 10h14M9 3v4M15 3v4" />,
  // 일정 카드 묶음: 둥근 큰 네모 안에 연한 일정 카드 2개 + 왼쪽 색 띠 (팀 일정 카드 모양)
  // 업무 배정: 클립보드 + 체크
  assign: (
    <>
      <rect x="4.5" y="4.5" width="15" height="16" rx="3" />
      <path d="M9 3.5h6v3H9z" />
      <path d="M8.8 13.2l2.2 2.2 4.4-4.6" />
    </>
  ),
  eventCards: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4.2" />
      <rect x="7" y="7.6" width="10" height="3.6" rx="1.5" fill="currentColor" fillOpacity=".28" stroke="none" />
      <rect x="7" y="12.8" width="10" height="3.6" rx="1.5" fill="currentColor" fillOpacity=".28" stroke="none" />
      <rect x="7" y="7.6" width="1.6" height="3.6" rx=".8" fill="currentColor" stroke="none" />
      <rect x="7" y="12.8" width="1.6" height="3.6" rx=".8" fill="currentColor" stroke="none" />
    </>
  ),
  calClock: <path d="M20 11V7a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2h5M4 10h16M8 3v4M16 3v4M17 22a5 5 0 100-10 5 5 0 000 10zM17 15v2.2l1.5 1" />,
  person: <path d="M12 12a4 4 0 100-8 4 4 0 000 8zM4 20a8 8 0 0116 0" />,
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />,
  note: <path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h5" />,
  chat: <path d="M4 5h16v11H9l-5 4z" />,
  send: <path d="M12 19V5M5 12l7-7 7 7" />,
  logout: <path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" />,
  user: <path d="M12 12a4 4 0 100-8 4 4 0 000 8zM5 20v-1a5 5 0 015-5h4a5 5 0 015 5v1" />,
  camera: <path d="M4 8h3l1.5-2h7L17 8h3v11H4zM12 17a3.5 3.5 0 100-7 3.5 3.5 0 000 7z" />,
  deskphone: <path d="M5 5c0 8 6 14 14 14l1-3.2-4-1.8-2 2c-2-1-4-3-5-5l2-2L9 4z" />,
  mail: <path d="M4 6h16v12H4zM4 7l8 6 8-6" />,
  share: <path d="M12 15V4M8 8l4-4 4 4M6 11v8h12v-8" />,
  addBox: <path d="M5 5h14v14H5zM12 9v6M9 12h6" />,
  install: <path d="M12 4v10M8 10l4 4 4-4M5 19h14" />,
  smile: <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM8.5 14.5a4.2 4.2 0 007 0M9 9.5h.01M15 9.5h.01" />,
  more: <path d="M6.5 12a1 1 0 11-2 0 1 1 0 012 0zM13 12a1 1 0 11-2 0 1 1 0 012 0zM19.5 12a1 1 0 11-2 0 1 1 0 012 0z" />,
  reply: <path d="M9 7l-5 5 5 5M4 12h10a6 6 0 016 6v1" />,
  forward: <path d="M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6v1" />,
  eye: <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 100-6 3 3 0 000 6z" />,
  userPlus: <path d="M9 11.5a4 4 0 100-8 4 4 0 000 8zM2.5 20.5c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5M19 8v6M16 11h6" />,
  keyboard: <path d="M3 7.5A1.5 1.5 0 014.5 6h15A1.5 1.5 0 0121 7.5v9a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 16.5zM7 10h.01M11 10h.01M15 10h.01M7 14h10" />,
  contrast: <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM12 3v18" />,
  globe: <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />,
  carry: <path d="M4 7h11a5 5 0 010 10H9M12 13l-4 4 4 4" />,
  help: <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2.2M12 17h.01" />,
  phone: <path d="M8 3h8a1.5 1.5 0 011.5 1.5v15A1.5 1.5 0 0116 21H8a1.5 1.5 0 01-1.5-1.5v-15A1.5 1.5 0 018 3zM11 18h2" />,
  // 부재 관리: 여행 가방
  suitcase: (
    <>
      <rect x="3.5" y="7.5" width="17" height="12" rx="2.5" />
      <path d="M9 7.5V5.5a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 5.5v2M3.5 12.5h17" />
    </>
  ),
  // 출장: 비행기
  plane: <path d="M10.5 3.5c.8-.8 2.2-.8 3 0 .4.4.5 1 .5 1.5v4.5l6.5 4v2l-6.5-2v3.8l2 1.7v1.5l-3.5-1-3.5 1V19l2-1.7v-3.8L4 15.5v-2l6.5-4V5c0-.5.1-1.1.5-1.5z" />,
  // 새로고침: 둥근 화살표
  refresh: <path d="M20 12a8 8 0 11-2.34-5.66M20 4v4h-4" />,
  gear: <path d="M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" />,
}

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[name]}
    </svg>
  )
}

export function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 010-9.4l-7.9-6.1a24 24 0 000 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  )
}
