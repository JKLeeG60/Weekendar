import { useEffect, useState } from 'react'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { fmtHead, holidayLabel, holidayName, parse, todayStr, weekDays } from '../lib/date'
import { bookingsOn, roomNow } from '../lib/rooms'
import { t } from '../lib/i18n'
import type { RoomBooking } from '../lib/types'
import { Avatar } from './ui'

/**
 * 회의실 주간표 (데스크탑): 줄 = 회의실, 칸 = 요일
 * - 칸마다 그 방의 예약: 시간 · 제목(나만 보는 남의 일정은 "예약됨") · 예약한 사람
 * - 빈 곳을 누르면 그 회의실로 새 일정, 예약을 누르면 일정 상세
 */
export function RoomTable() {
  const { db, me, meetingRooms, roomBookings, userOf, isAdmin } = useStore()
  const { selected, openModal, showToast } = useUI()
  const days = weekDays(selected)
  const today = todayStr()
  const [list, setList] = useState<RoomBooking[]>([])
  const from = days[0] ?? selected
  const to = days[days.length - 1] ?? selected
  // 일정이 바뀌면(내가 잡거나 지우면) 다시 불러온다
  useEffect(() => {
    let alive = true
    roomBookings(from, to).then((r) => { if (alive) setList(r) })
    return () => { alive = false }
  }, [from, to, db.events, meetingRooms, roomBookings])
  // 지금 상태 (1분마다)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const h = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(h) }, [])
  const nowHM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  if (meetingRooms.length === 0) {
    return (
      <div className="room-empty">
        <p>{t('아직 회의실이 없어요.')}</p>
        {isAdmin
          ? <button className="btn primary" onClick={() => openModal({ type: 'admin' })}>{t('팀 관리에서 회의실 추가')}</button>
          : <small>{t('관리자가 팀 관리에서 회의실을 추가하면 여기서 예약 현황을 볼 수 있어요.')}</small>}
      </div>
    )
  }

  function openBooking(b: RoomBooking, date: string) {
    const base = db.events.find((e) => e.id === b.id)
    if (base) { openModal({ type: 'detail', occ: { ...base, date, baseId: base.id } }); return }
    showToast(t('{name}님이 예약했어요. 나만 보는 일정이라 내용은 볼 수 없어요.', { name: userOf(b.ownerId).name }))
  }

  return (
    <div className="table-wrap">
      <table className="team-table room-table">
        <colgroup>
          <col style={{ width: '11rem' }} />
          {days.map((d) => <col key={d} />)}
        </colgroup>
        <thead>
          <tr>
            <th className="corner">{t('회의실')}</th>
            {days.map((d) => (
              <th key={d} className={'day' + (d === today ? ' today' : '') + (holidayName(d) ? ' holiday' : '') + (parse(d).getDay() === 6 ? ' sat' : parse(d).getDay() === 0 ? ' sun' : '')}>
                <span>{fmtHead(d)}</span>
                {holidayName(d) && <small className="hol-name">{holidayLabel(d)}</small>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {meetingRooms.map((r) => {
            const st = roomNow(list, r, today, nowHM)
            return (
              <tr key={r.id} style={{ height: `${100 / meetingRooms.length}%` }}>
                <th className="who" scope="row">
                  <div className="room-who">
                    <span className="room-ic" style={{ background: r.color }}>{r.name.replace(/^(소|대)?회의실\s*/, '').slice(0, 1) || r.name.slice(0, 1)}</span>
                    <div>
                      <div className="who-name">{r.name}</div>
                      <div className="who-title">{[r.capacity ? t('최대 {n}명', { n: r.capacity }) : '', r.equipment].filter(Boolean).join(' · ')}</div>
                      <span className={'room-now ' + st.kind}>
                        {st.kind === 'busy' ? t('사용 중 ~{t}', { t: st.until }) : st.kind === 'next' ? t('{t} 예약', { t: st.at }) : t('비어 있음')}
                      </span>
                    </div>
                  </div>
                </th>
                {days.map((d) => {
                  const day = bookingsOn(list, r.id, d)
                  const past = d < today
                  return (
                    <td
                      key={d}
                      className={'cell' + (past ? '' : ' clickable') + (d === today ? ' today' : '') + (holidayName(d) ? ' holiday' : '')}
                      title={past ? undefined : t('클릭해서 {room} 예약', { room: r.name })}
                      onClick={() => { if (!past) openModal({ type: 'event', date: d, draft: { date: d, roomId: r.id, place: r.name, category: 'meeting' } }) }}
                    >
                      <div className="cell-inner">
                        {day.map((b) => {
                          const who = userOf(b.ownerId)
                          return (
                            <button
                              key={b.id + d}
                              className={'chip roomy room-chip' + (b.ownerId === me?.id ? ' mine' : '') + (b.title === null ? ' hidden' : '')}
                              data-cat="meeting"
                              style={{ ['--room' as string]: r.color }}
                              title={`${b.start}–${b.end} ${b.title ?? t('예약됨')} · ${who.name}`}
                              onClick={(ev) => { ev.stopPropagation(); openBooking(b, d) }}
                            >
                              <span className="chip-time">{b.start}–{b.end}</span>
                              <span className="chip-title">{b.title ?? t('예약됨')}</span>
                              <span className="room-by"><Avatar uid={who.id} name={who.name} size={15} />{who.name}</span>
                            </button>
                          )
                        })}
                      </div>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
