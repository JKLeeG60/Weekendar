// 아이폰 Scriptable 홈 화면 위젯용 API: /widget/<토큰>.json
// - GET /widget/<토큰>.json : 오늘 일정·주간 일정·할 일 JSON 반환
// - GET /widget/<토큰>.json?toggle=<todoId> : 할 일 완료 체크 토글 후 최신 JSON 반환
const URL_ = process.env.VITE_SUPABASE_URL || 'https://lgloslfmoetlojuaqage.supabase.co'
const KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_O1eG2Jw3q3BKdAtpba8Khw_ayIyJCMj'

export default async function handler(req: any, res: any) {
  const raw = String((req.query && req.query.token) || '')
  const token = raw.replace(/\.json$/, '')
  if (!/^[a-f0-9]{32,128}$/.test(token)) {
    res.status(404).json({ error: 'Not found' })
    return
  }
  const toggleId = typeof req.query?.toggle === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.toggle)
    ? req.query.toggle
    : null
  const dateParam = typeof req.query?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
    ? req.query.date
    : null

  try {
    if (toggleId) {
      await fetch(`${URL_}/rest/v1/rpc/widget_toggle_todo`, {
        method: 'POST',
        headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: token, p_todo_id: toggleId }),
      })
    }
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
    res.setHeader('Cache-Control', toggleId ? 'no-store' : 'private, max-age=30')
    res.status(200).json(data)
  } catch {
    res.status(502).json({ error: 'Widget feed unavailable' })
  }
}
