// 외부 캘린더(애플 가족 iCloud 등 webcal/ICS 링크) → Weekendar '나만 보기(shared: false)' 동기화 API
//  POST /api/extcal  (Authorization: Bearer <Supabase JWT>)
//   · { action: 'list' }
//   · { action: 'add', name?: string, url: string }
//   · { action: 'sync', id?: string, auto?: boolean }
//   · { action: 'remove', id: string }

const SB = process.env.VITE_SUPABASE_URL || 'https://lgloslfmoetlojuaqage.supabase.co'
const ANON = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_O1eG2Jw3q3BKdAtpba8Khw_ayIyJCMj'
const SR = process.env.SUPABASE_SERVICE_ROLE_KEY || ''

type ExtCal = {
  id: string
  user_id: string
  name: string
  url: string
  category: string
  color: string
  visible: boolean
  last_synced_at: string | null
  last_error: string
}

type ParsedEvent = {
  uid: string
  title: string
  date: string
  end_date: string | null
  start_time: string
  end_time: string
  place: string
  memo: string
  repeat_rule: 'none' | 'daily' | 'weekly' | 'monthly'
  until: string | null
}

async function getAuthUser(req: any): Promise<string | null> {
  const h = String(req.headers?.authorization || '')
  const jwt = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  if (!jwt) return null
  const r = await fetch(`${SB}/auth/v1/user`, {
    headers: { apikey: ANON, Authorization: `Bearer ${jwt}` },
  })
  if (!r.ok) return null
  const u: any = await r.json().catch(() => null)
  return typeof u?.id === 'string' ? u.id : null
}

async function db(path: string, init: RequestInit = {}) {
  const key = SR || ANON
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  })
  if (!r.ok) {
    const txt = await r.text().catch(() => '')
    throw new Error(`DB ${r.status}: ${txt.slice(0, 180)}`)
  }
  const ct = r.headers.get('content-type') || ''
  return ct.includes('application/json') ? r.json() : null
}

/** SSRF 방지: 외부 공개 http(s)/webcal URL만 허용 (사설 IP·로컬호스트 차단) */
function normalizeCalUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/^webcals?:\/\//i, 'https://')
  let u: URL
  try { u = new URL(trimmed) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase()
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\.|^10\.|^192\.168\.|^169\.254\.|^0\.|^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '::1'
  ) {
    return null
  }
  return u.toString()
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const fmtDate = (d: Date) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
const addDaysUTC = (iso: string, delta: number) => {
  const [y, m, d] = iso.split('-').map(Number)
  return fmtDate(new Date(Date.UTC(y, m - 1, d + delta)))
}
const addHourStr = (hhmm: string) => {
  const mins = Math.min(23 * 60 + 59, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) + 60)
  return `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`
}

function unescapeIcs(s: string): string {
  return s.replace(/\\n/gi, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\\\/g, '\\').trim()
}

/** ICS 날짜/시각 문자열을 KST 기준 { date, time, allDay } 로 변환 */
function parseIcsDate(val: string, params: string): { date: string; time: string; allDay: boolean } | null {
  const v = val.trim()
  const isDateOnly = /VALUE=DATE\b/i.test(params) || /^\d{8}$/.test(v)
  if (isDateOnly) {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})/)
    if (!m) return null
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: '09:00', allDay: true }
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/)
  if (!m) return null
  const [, yy, mm, dd, hh, mi, , isZ] = m
  if (isZ) {
    // UTC → KST (+9시간)
    const dt = new Date(Date.UTC(Number(yy), Number(mm) - 1, Number(dd), Number(hh) + 9, Number(mi)))
    return {
      date: fmtDate(dt),
      time: `${pad2(dt.getUTCHours())}:${pad2(dt.getUTCMinutes())}`,
      allDay: false,
    }
  }
  return { date: `${yy}-${mm}-${dd}`, time: `${hh}:${mi}`, allDay: false }
}

function parseIcs(icsText: string): ParsedEvent[] {
  // RFC 5545 줄 접기(folding) 해제
  const unfolded = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '')
  const lines = unfolded.split(/\r?\n/)

  // 최근 30일 ~ 앞으로 365일 범위의 일정만 유지 (수년 전 과거 데이터 과다 적재 방지)
  const nowKst = new Date(Date.now() + 9 * 3600 * 1000)
  const minDate = addDaysUTC(fmtDate(nowKst), -30)
  const maxDate = addDaysUTC(fmtDate(nowKst), 365)

  const out: ParsedEvent[] = []
  let inEv = false
  let cur: Record<string, { val: string; params: string }> = {}

  const flush = () => {
    const dtStartRaw = cur['DTSTART']
    const summaryRaw = cur['SUMMARY']
    if (!dtStartRaw || !summaryRaw) return
    const st = parseIcsDate(dtStartRaw.val, dtStartRaw.params)
    if (!st) return

    const dtEndRaw = cur['DTEND']
    const en = dtEndRaw ? parseIcsDate(dtEndRaw.val, dtEndRaw.params) : null

    const title = unescapeIcs(summaryRaw.val)
    if (!title) return

    const uid = (cur['UID']?.val || `${st.date}-${st.time}-${title}`).trim().slice(0, 240)
    const place = cur['LOCATION'] ? unescapeIcs(cur['LOCATION'].val).slice(0, 200) : ''
    const memo = cur['DESCRIPTION'] ? unescapeIcs(cur['DESCRIPTION'].val).slice(0, 500) : ''

    let repeat_rule: 'none' | 'daily' | 'weekly' | 'monthly' = 'none'
    let until: string | null = null
    const rr = cur['RRULE']?.val || ''
    if (rr && !st.allDay) {
      if (/FREQ=DAILY\b/i.test(rr)) repeat_rule = 'daily'
      else if (/FREQ=WEEKLY\b/i.test(rr)) repeat_rule = 'weekly'
      else if (/FREQ=MONTHLY\b/i.test(rr)) repeat_rule = 'monthly'
      const um = rr.match(/UNTIL=(\d{4})(\d{2})(\d{2})/i)
      if (um) until = `${um[1]}-${um[2]}-${um[3]}`
    }

    let end_date: string | null = null
    let start_time = st.time
    let end_time = en && !en.allDay ? en.time : addHourStr(st.time)

    if (st.allDay) {
      // ICS 종일 일정의 DTEND는 다음 날(미포함)이므로 하루 빼준다
      const rawEnd = en?.date ? addDaysUTC(en.date, -1) : st.date
      end_date = rawEnd >= st.date ? rawEnd : st.date
      start_time = '09:00'
      end_time = '18:00'
    } else if (en && en.date > st.date && en.time === '00:00') {
      end_time = '23:59'
    } else if (end_time <= start_time) {
      end_time = addHourStr(start_time)
    }

    // 범위 필터: 반복 일정은 종료일(until)이 최근 30일 이후면 유지
    if (repeat_rule === 'none') {
      const effectiveEnd = end_date ?? st.date
      if (effectiveEnd < minDate || st.date > maxDate) return
    } else if (until && until < minDate) {
      return
    }

    out.push({ uid, title, date: st.date, end_date, start_time, end_time, place, memo, repeat_rule, until })
  }

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { inEv = true; cur = {}; continue }
    if (line === 'END:VEVENT') { if (inEv) flush(); inEv = false; continue }
    if (!inEv) continue
    const idx = line.indexOf(':')
    if (idx < 1) continue
    const left = line.slice(0, idx)
    const val = line.slice(idx + 1)
    const semi = left.indexOf(';')
    const key = (semi >= 0 ? left.slice(0, semi) : left).toUpperCase()
    const params = semi >= 0 ? left.slice(semi + 1) : ''
    cur[key] = { val, params }
  }

  return out
}

async function syncOne(cal: ExtCal): Promise<{ count: number; error?: string }> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 12000)
    const resp = await fetch(cal.url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Weekendar/1.0 (Calendar Sync)' },
    }).finally(() => clearTimeout(timer))
    if (!resp.ok) throw new Error(`캘린더 응답 오류 (${resp.status})`)
    const text = await resp.text()
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error('올바른 캘린더(.ics) 주소가 아니에요')

    const parsed = parseIcs(text)
    // 같은 UID 중복 제거
    const byUid = new Map<string, ParsedEvent>()
    for (const ev of parsed) byUid.set(ev.uid, ev)
    const unique = [...byUid.values()]

    // 기존에 이 외부 캘린더에서 가져온 일정 UID 목록 조회
    const existing: { id: string; external_uid: string }[] =
      (await db(`events?external_calendar_id=eq.${cal.id}&select=id,external_uid`)) || []
    const existingMap = new Map(existing.map((e) => [e.external_uid, e.id]))

    // 1) 업서트 (나만 보기 shared: false)
    if (unique.length > 0) {
      const rows = unique.map((ev) => ({
        owner_id: cal.user_id,
        title: ev.title,
        date: ev.date,
        end_date: ev.end_date,
        start_time: ev.start_time,
        end_time: ev.end_time,
        place: ev.place,
        memo: ev.memo,
        category: cal.category || 'personal',
        repeat_rule: ev.repeat_rule,
        until: ev.until,
        shared: false,
        external_calendar_id: cal.id,
        external_uid: ev.uid,
      }))
      await db('events?on_conflict=external_calendar_id,external_uid', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows),
      })
    }

    // 2) 원본 캘린더에서 지워진 일정은 Weekendar에서도 정리
    const toDelete = [...existingMap.entries()]
      .filter(([uid]) => !byUid.has(uid))
      .map(([, id]) => id)
    if (toDelete.length > 0) {
      const inList = toDelete.map((id) => `"${id}"`).join(',')
      await db(`events?id=in.(${inList})&external_calendar_id=eq.${cal.id}`, { method: 'DELETE' })
    }

    await db(`external_calendars?id=eq.${cal.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ last_synced_at: new Date().toISOString(), last_error: '' }),
    })
    return { count: unique.length }
  } catch (e: any) {
    const msg = String(e?.message || '동기화에 실패했어요').slice(0, 200)
    await db(`external_calendars?id=eq.${cal.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ last_error: msg }),
    }).catch(() => {})
    return { count: 0, error: msg }
  }
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  const uid = await getAuthUser(req)
  if (!uid) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  if (!SR) {
    res.status(500).json({ error: 'Server not configured' })
    return
  }

  const body = req.body || {}
  const action = String(body.action || '')

  try {
    if (action === 'list') {
      const rows = (await db(`external_calendars?user_id=eq.${uid}&order=created_at.asc`)) || []
      res.status(200).json({ calendars: rows })
      return
    }

    if (action === 'add') {
      const url = normalizeCalUrl(String(body.url || ''))
      if (!url) {
        res.status(400).json({ error: '올바른 캘린더 주소(webcal:// 또는 https://)를 입력해 주세요' })
        return
      }
      const name = String(body.name || '').trim().slice(0, 60) || '가족 캘린더'
      const inserted: ExtCal[] = await db('external_calendars', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ user_id: uid, name, url, category: 'personal' }),
      })
      const cal = inserted?.[0]
      if (!cal) {
        res.status(500).json({ error: '저장에 실패했어요' })
        return
      }
      const result = await syncOne(cal)
      const fresh = (await db(`external_calendars?user_id=eq.${uid}&order=created_at.asc`)) || []
      res.status(200).json({ calendars: fresh, count: result.count, error: result.error })
      return
    }

    if (action === 'sync') {
      const id = typeof body.id === 'string' ? body.id : null
      const auto = !!body.auto
      const q = id
        ? `external_calendars?id=eq.${id}&user_id=eq.${uid}`
        : `external_calendars?user_id=eq.${uid}&order=created_at.asc`
      const cals: ExtCal[] = (await db(q)) || []
      let total = 0
      let synced = 0
      let firstErr: string | undefined
      for (const cal of cals) {
        // 자동 동기화는 최근 5분 이내에 이미 돌았으면 건너뛴다
        if (auto && cal.last_synced_at && Date.now() - Date.parse(cal.last_synced_at) < 5 * 60 * 1000) continue
        const r = await syncOne(cal)
        synced++
        total += r.count
        if (r.error && !firstErr) firstErr = r.error
      }
      const fresh = (await db(`external_calendars?user_id=eq.${uid}&order=created_at.asc`)) || []
      res.status(200).json({ calendars: fresh, count: total, synced, error: firstErr })
      return
    }

    if (action === 'update') {
      const id = String(body.id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) {
        res.status(400).json({ error: 'Invalid id' })
        return
      }
      const patch: Record<string, unknown> = {}
      if (typeof body.color === 'string' && /^#[0-9a-f]{6}$/i.test(body.color)) patch.color = body.color
      if (typeof body.visible === 'boolean') patch.visible = body.visible
      if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 60)
      if (Object.keys(patch).length > 0) {
        await db(`external_calendars?id=eq.${id}&user_id=eq.${uid}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        })
      }
      const fresh = (await db(`external_calendars?user_id=eq.${uid}&order=created_at.asc`)) || []
      res.status(200).json({ calendars: fresh })
      return
    }

    if (action === 'remove') {
      const id = String(body.id || '')
      if (!/^[0-9a-f-]{36}$/i.test(id)) {
        res.status(400).json({ error: 'Invalid id' })
        return
      }
      await db(`external_calendars?id=eq.${id}&user_id=eq.${uid}`, { method: 'DELETE' })
      const fresh = (await db(`external_calendars?user_id=eq.${uid}&order=created_at.asc`)) || []
      res.status(200).json({ calendars: fresh })
      return
    }

    res.status(400).json({ error: 'Unknown action' })
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message || '오류가 발생했어요') })
  }
}
