// 구글 드라이브로 파일 보내기 (migration_042)
//  POST {kind:'token'}  ← 앱이 호출 (로그인 토큰): 내 드라이브용 짧은 열쇠(1시간)를 돌려준다
//  · 파일은 앱(브라우저)에서 구글 드라이브로 바로 올린다. 이 서버는 파일을 받지 않는다
//  · 권한은 'Weekendar 가 만든 파일만' 다루는 drive.file
// 비밀값: SUPABASE_SERVICE_ROLE_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (Vercel 환경 변수)
const SB = process.env.VITE_SUPABASE_URL || 'https://lgloslfmoetlojuaqage.supabase.co'
const ANON = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_O1eG2Jw3q3BKdAtpba8Khw_ayIyJCMj'
const SR = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const GID = process.env.GOOGLE_CLIENT_ID || ''
const GSECRET = process.env.GOOGLE_CLIENT_SECRET || ''

async function db(path: string, init: RequestInit = {}) {
  const headers: Record<string, string> = { apikey: SR, 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) }
  if (SR.startsWith('eyJ')) headers.Authorization = `Bearer ${SR}`
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers })
  if (!r.ok) throw new Error(`db ${r.status} ${await r.text()}`)
  const t = await r.text()
  return t ? JSON.parse(t) : null
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') { res.status(405).end(); return }
  if (!SR || !GID || !GSECRET) { res.status(503).json({ error: 'google not configured' }); return }
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}
  if (body.kind !== 'token') { res.status(400).json({ error: 'bad request' }); return }
  try {
    // 누가 요청했는지 (Weekendar 로그인 확인)
    const u = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: ANON, Authorization: String(req.headers.authorization || '') } })
    if (!u.ok) { res.status(401).json({ error: 'login required' }); return }
    const userId = (await u.json()).id as string
    const rows = await db(`drive_links?user_id=eq.${userId}&select=refresh_token,status`)
    const link = rows && rows[0]
    if (!link) { res.status(404).json({ error: 'not linked' }); return }
    // 저장해 둔 연결 열쇠로 짧은 열쇠를 새로 받는다
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: GID, client_secret: GSECRET, refresh_token: link.refresh_token, grant_type: 'refresh_token' }),
    })
    const j: any = await r.json().catch(() => ({}))
    if (!r.ok || !j.access_token) {
      // 사용자가 구글에서 권한을 끊었으면 "다시 연결" 이 필요
      if (j.error === 'invalid_grant') await db(`drive_links?user_id=eq.${userId}`, { method: 'PATCH', body: JSON.stringify({ status: 'error' }) })
      res.status(409).json({ error: 'relink' })
      return
    }
    res.setHeader('Cache-Control', 'no-store')
    res.status(200).json({ token: j.access_token, expiresIn: Number(j.expires_in) || 3600 })
  } catch (e: any) {
    res.status(500).json({ error: String((e && e.message) || e) })
  }
}
