// 아이폰 Scriptable 홈 화면 위젯용 읽기 전용 JSON API: /widget/<토큰>.json
// 기존 캘린더 구독 토큰을 그대로 사용하며, 오늘 일정과 미완료 할 일을 돌려준다.
const URL_ = process.env.VITE_SUPABASE_URL || 'https://lgloslfmoetlojuaqage.supabase.co'
const KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_O1eG2Jw3q3BKdAtpba8Khw_ayIyJCMj'

export default async function handler(req: any, res: any) {
  const raw = String((req.query && req.query.token) || '')
  const token = raw.replace(/\.json$/, '')
  if (!/^[a-f0-9]{32,128}$/.test(token)) {
    res.status(404).json({ error: 'Not found' })
    return
  }
  const dateParam = typeof req.query?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
    ? req.query.date
    : null
  try {
    const r = await fetch(`${URL_}/rest/v1/rpc/widget_feed`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(dateParam ? { p_token: token, p_date: dateParam } : { p_token: token }),
    })
    if (!r.ok) {
      res.status(502).json({ error: 'Widget feed unavailable' })
      return
    }
    const data = await r.json()
    if (!data) {
      res.status(404).json({ error: 'Not found' })
      return
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'private, max-age=60')
    res.status(200).json(data)
  } catch {
    res.status(502).json({ error: 'Widget feed unavailable' })
  }
}
