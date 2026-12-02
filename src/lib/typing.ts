import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * "입력 중…" 표시 (DB에 저장하지 않고 실시간 신호로만 주고받는다)
 * - 입력하는 쪽: 글자를 칠 때 3초에 한 번만 신호를 보낸다
 * - 받는 쪽: 신호를 받으면 6초 동안 "입력 중"으로 보고, 새 신호가 없으면 저절로 지운다
 */
export interface TypingSignal { uid: string; scope: string; stop?: boolean }

const SHOW_MS = 6000
const SEND_EVERY = 3000

export function useTyping(me: string | null | undefined, post: (s: TypingSignal) => void) {
  // 대화 범위(scope) → 사람 → 표시를 끝낼 시각
  const [map, setMap] = useState<Record<string, Record<string, number>>>({})
  const lastSent = useRef<Record<string, number>>({})

  // 신호 받기 (내 신호는 무시)
  const receive = useCallback((s: TypingSignal) => {
    if (!s || !s.uid || !s.scope || s.uid === me) return
    setMap((p) => {
      const cur = { ...(p[s.scope] ?? {}) }
      if (s.stop) delete cur[s.uid]
      else cur[s.uid] = Date.now() + SHOW_MS
      return { ...p, [s.scope]: cur }
    })
  }, [me])

  // 시간이 지난 표시 지우기 (누군가 입력 중일 때만 1초마다 확인)
  const busy = Object.values(map).some((x) => Object.keys(x).length > 0)
  useEffect(() => {
    if (!busy) return
    const id = window.setInterval(() => {
      const now = Date.now()
      setMap((p) => {
        let changed = false
        const out: typeof p = {}
        for (const [sc, users] of Object.entries(p)) {
          const keep = Object.fromEntries(Object.entries(users).filter(([, until]) => until > now))
          if (Object.keys(keep).length !== Object.keys(users).length) changed = true
          out[sc] = keep
        }
        return changed ? out : p
      })
    }, 1000)
    return () => window.clearInterval(id)
  }, [busy])

  // 신호 보내기: stop 은 바로, 그 외에는 3초에 한 번
  const send = useCallback((scope: string, stop?: boolean) => {
    if (!me) return
    const now = Date.now()
    if (stop) {
      if (!lastSent.current[scope]) return // 보낸 적이 없으면 멈춤 신호도 필요 없다
      delete lastSent.current[scope]
      post({ uid: me, scope, stop: true })
      return
    }
    if (now - (lastSent.current[scope] ?? 0) < SEND_EVERY) return
    lastSent.current[scope] = now
    post({ uid: me, scope })
  }, [me, post])

  const typingIn = useCallback((scope: string) => Object.keys(map[scope] ?? {}), [map])
  return { receive, send, typingIn }
}
