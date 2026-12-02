import { useState } from 'react'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { t } from '../lib/i18n'
import { Avatar, Icon } from './ui'
import { PrintShareItems } from './PrintShare'
import { Notifications } from './Notifications'
import { canApprove, DEFAULT_LEAVE, leaveSummary } from '../lib/absence'

/** ⚙ 탭에 붙는 빨간 숫자: 안 읽은 알림 + 내가 승인할 휴가·출장 */
export function useMenuBadge() {
  const { unreadCount, absences, db, me } = useStore()
  return unreadCount + absences.filter((a) => canApprove(db.members, me?.id, a)).length
}

/**
 * 휴대폰 ⚙ 탭: 예전 위쪽 제목 줄의 아이콘(검색·알림·팀 관리·내 계정)을 한 곳에 모은 시트.
 * 아래에서 올라오고, 바깥을 누르면 닫힌다.
 */
export function MobileMenu({ onClose }: { onClose: () => void }) {
  const { me, team, myMember, myTeams, switchTeam, isAdmin, solo, unreadCount, absences, db, mode, login, logout } = useStore()
  const { openModal, setSearchOpen, showToast } = useUI()
  const [notif, setNotif] = useState(false)
  const toApprove = absences.filter((a) => canApprove(db.members, me?.id, a)).length
  const leaveLeft = me && myMember ? leaveSummary(absences, me.id, myMember.teamId, myMember.leaveTotal ?? DEFAULT_LEAVE).left : 0
  const role = myMember ? (myMember.role === 'leader' ? t('팀장') : myMember.title || '') : ''
  const go = (f: () => void) => { onClose(); f() }

  // 알림은 기존 알림 목록을 그대로 띄운다
  if (notif) return <Notifications onClose={onClose} />

  return (
    <>
      <div className="mm2-scrim" onClick={onClose} />
      <div className="mm2-sheet" role="dialog" aria-label={t('메뉴')}>
        <button className="mm2-me" onClick={() => go(() => openModal({ type: 'myprofile' }))} aria-label={t('내 프로필')}>
          <Avatar uid={me?.id} name={me?.name ?? '?'} size={44} />
          <div>
            <b>{me?.name}</b>
            <small>{solo ? me?.email : [team?.name, role].filter(Boolean).join(' · ')}</small>
          </div>
          <Icon name="chevR" size={16} />
        </button>

        {/* 두 팀 이상이면 팀 바꾸기 */}
        {myTeams.length > 1 && (
          <div className="mm2-teams">
            {myTeams.map((x) => (
              <button
                key={x.id}
                className={'mm2-team' + (x.current ? ' on' : '')}
                disabled={x.role === 'pending'}
                onClick={() => go(() => { if (!x.current) { void switchTeam(x.id); showToast(t('{team}(으)로 바꿨어요', { team: x.name })) } })}
              >
                {x.name}{x.role === 'pending' && <small>{t('승인 대기 중')}</small>}
              </button>
            ))}
          </div>
        )}

        <div className="mm2-list">
          <button className="mm2-item" onClick={() => go(() => setSearchOpen(true))}>
            <Icon name="search" size={19} /><span>{t('검색')}</span>
          </button>
          <button className="mm2-item" onClick={() => setNotif(true)}>
            <Icon name="bell" size={19} /><span>{t('알림')}</span>
            {unreadCount > 0 && <b className="mm2-count">{unreadCount}</b>}
          </button>
          {isAdmin && !solo && (
            <button className="mm2-item" onClick={() => go(() => openModal({ type: 'admin' }))}>
              <Icon name="users" size={19} /><span>{t('팀 관리')}</span>
            </button>
          )}
          {!solo && myMember && myMember.role !== 'pending' && (
            <button className="mm2-item" onClick={() => go(() => openModal({ type: 'absence' }))}>
              <Icon name="suitcase" size={19} /><span>{t('부재 관리')}</span>
              {toApprove > 0 ? <b className="mm2-count">{t('승인 {n}', { n: toApprove })}</b> : <small>{t('연차 {n}일', { n: leaveLeft })}</small>}
            </button>
          )}
        </div>

        {/* 인쇄·공유 (예전 계정 메뉴와 같은 항목) */}
        <div className="mm2-list mm2-print">
          <PrintShareItems onDone={onClose} />
        </div>

        {mode === 'demo' && (
          <div className="mm2-list">
            <div className="menu-label">{t('데모 계정 전환')}</div>
            <div className="mm2-demo">
              {['u_admin', 'u_leader', 'u_m2', 'u_m3', 'u_m4', 'u_m5'].map((id) => {
                const u = db.users.find((x) => x.id === id)
                if (!u) return null
                return (
                  <button key={id} className={u.id === me?.id ? 'on' : ''} onClick={() => go(() => login(id))}>{u.name}</button>
                )
              })}
            </div>
          </div>
        )}

        <div className="mm2-list">
          <button className="mm2-item" onClick={() => go(() => openModal({ type: 'settings' }))}>
            <Icon name="gear" size={19} /><span>{t('설정')}</span>
          </button>
          <button className="mm2-item red" onClick={() => go(logout)}>
            <Icon name="logout" size={19} /><span>{t('로그아웃')}</span>
          </button>
        </div>
      </div>
    </>
  )
}
