import { useRef, useState } from 'react'
import { useStore } from '../lib/store'
import { useUI } from '../lib/ui'
import { resizeToJpeg } from '../lib/photo'
import { t } from '../lib/i18n'
import { Avatar, Icon, Modal } from './ui'

/** 입력칸: 입력 중에는 화면에만 반영하고, 칸을 벗어나거나 Enter 를 누를 때 한 번만 저장 (한글 입력이 끊기지 않게) */
function Field({ label, value, placeholder, onSave, tel, max }: { label: string; value: string; placeholder?: string; onSave: (v: string) => void; tel?: boolean; max: number }) {
  const [draft, setDraft] = useState(value)
  const focused = useRef(false)
  // 밖에서 값이 바뀌면(다른 기기 등) 입력 중이 아닐 때만 따라간다
  if (!focused.current && draft !== value) setDraft(value)
  const commit = () => { const v = draft.trim(); if (v !== value) onSave(v); else setDraft(value) }
  return (
    <label className="pf-row">
      <span>{label}</span>
      <input
        value={draft}
        maxLength={max}
        placeholder={placeholder}
        inputMode={tel ? 'tel' : undefined}
        autoComplete="off"
        onFocus={() => { focused.current = true }}
        onBlur={() => { focused.current = false; commit() }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur() }}
      />
    </label>
  )
}

/* ───────── 내 프로필 고치기 (설정 → 내 프로필) ───────── */
export function MyProfileModal() {
  const { me, myMember, team, solo, updateProfile, setPhoto } = useStore()
  const { closeModal, showToast } = useUI()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  if (!me) return null
  const role = myMember?.role === 'leader' ? t('팀장') : myMember?.title || ''

  async function pick(f: File | undefined) {
    if (!f) return
    if (!f.type.startsWith('image/')) { showToast(t('사진 파일을 골라 주세요')); return }
    setBusy(true)
    try {
      const err = await setPhoto(await resizeToJpeg(f))
      showToast(err ?? t('프로필 사진을 바꿨어요'))
    } catch {
      showToast(t('이 사진은 열 수 없어요. 다른 사진을 골라 주세요'))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <Modal title={t('내 프로필')} onClose={closeModal} width={420} className="profile-modal" footer={<button className="btn primary" onClick={closeModal}>{t('완료')}</button>}>
      <div className="pf-photo">
        <button type="button" className="pf-ava" onClick={() => fileRef.current?.click()} disabled={busy} aria-label={t('사진 바꾸기')}>
          <Avatar uid={me.id} name={me.name} size={92} />
          <span className="pf-cam"><Icon name="camera" size={15} /></span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
        <div className="pf-photo-acts">
          <button type="button" className="link-btn" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? t('올리는 중…') : t('사진 바꾸기')}</button>
          {me.photoUrl && !busy && <button type="button" className="link-btn red" onClick={async () => showToast((await setPhoto(null)) ?? t('프로필 사진을 지웠어요'))}>{t('사진 지우기')}</button>}
        </div>
      </div>

      <div className="pf-group">
        <Field label={t('이름')} value={me.name} max={50} onSave={(v) => { if (v) void updateProfile({ name: v }) }} />
        <Field label={t('사무실 전화')} value={me.officePhone ?? ''} placeholder="02-0000-0000" tel max={30} onSave={(v) => void updateProfile({ officePhone: v })} />
        <Field label={t('휴대전화')} value={me.mobilePhone ?? ''} placeholder="010-0000-0000" tel max={30} onSave={(v) => void updateProfile({ mobilePhone: v })} />
        <Field label={t('사무실 위치')} value={me.officeLocation ?? ''} placeholder={t('예: 본관 5층 502호')} max={60} onSave={(v) => void updateProfile({ officeLocation: v })} />
      </div>
      <p className="pf-note">{solo ? t('입력이 끝나면 자동으로 저장돼요.') : t('입력이 끝나면 자동으로 저장돼요. 연락처는 같은 팀원에게만 보여요.')}</p>

      <div className="pf-group">
        <div className="pf-row ro"><span>{t('이메일')}</span><em>{me.email}</em></div>
        {!solo && <div className="pf-row ro"><span>{t('소속 팀')}</span><em>{team?.name ?? '–'}</em></div>}
        {!solo && <div className="pf-row ro"><span>{t('직급')}</span><em>{role || t('직급 미지정')}<small>{myMember?.role === 'leader' ? '' : ' · ' + t('관리자가 정해요')}</small></em></div>}
      </div>
    </Modal>
  )
}

/* ───────── 프로필 보기 (팀원 메뉴 · 검색에서) — 화면 가운데 팝업 ───────── */
export function ProfileModal({ userId }: { userId: string }) {
  const { userOf, tableMembers, team, me, solo } = useStore()
  const { closeModal, openModal, openLayer, openDM } = useUI()
  const u = userOf(userId)
  const m = tableMembers.find((x) => x.userId === userId)
  const mine = userId === me?.id
  const role = m?.role === 'leader' ? t('팀장') : m?.title || ''
  const sub = [solo ? '' : team?.name, role].filter(Boolean).join(' · ')
  const office = u.officePhone ?? ''
  const mobile = u.mobilePhone ?? ''
  // 번호가 있으면 누르면 전화가 걸린다 (비어 있으면 빈칸)
  const tel = (v: string) => v.replace(/[^\d+]/g, '')
  return (
    <Modal title={t('프로필')} onClose={closeModal} width={400} className="profile-modal view">
      <div className="pf-hero">
        <Avatar uid={userId} name={u.name} size={92} />
        <b>{u.name}</b>
        {sub && <small>{sub}</small>}
      </div>
      <div className="pf-acts">
        {office ? <a href={'tel:' + tel(office)}><Icon name="deskphone" size={18} />{t('사무실')}</a> : <span className="off"><Icon name="deskphone" size={18} />{t('사무실')}</span>}
        {mobile ? <a href={'tel:' + tel(mobile)}><Icon name="phone" size={18} />{t('휴대전화')}</a> : <span className="off"><Icon name="phone" size={18} />{t('휴대전화')}</span>}
        {mine ? <span className="off"><Icon name="chat" size={18} />{t('대화')}</span> : <button onClick={() => openDM(userId)}><Icon name="chat" size={18} />{t('대화')}</button>}
        {!mine && u.email ? <button onClick={() => openLayer({ type: 'mail', userId })}><Icon name="mail" size={18} />{t('메일')}</button> : <span className="off"><Icon name="mail" size={18} />{t('메일')}</span>}
      </div>
      <div className="pf-group">
        <div className="pf-row ro"><span>{t('사무실 전화')}</span>{office ? <a href={'tel:' + tel(office)}>{office}</a> : <em />}</div>
        <div className="pf-row ro"><span>{t('휴대전화')}</span>{mobile ? <a href={'tel:' + tel(mobile)}>{mobile}</a> : <em />}</div>
        <div className="pf-row ro"><span>{t('사무실 위치')}</span><em>{u.officeLocation ?? ''}</em></div>
        <div className="pf-row ro"><span>{t('이메일')}</span>{u.email ? <a href={'mailto:' + u.email}>{u.email}</a> : <em />}</div>
      </div>
      {mine && <button className="btn ghost pf-edit" onClick={() => openModal({ type: 'myprofile' })}>{t('내 프로필 고치기')}</button>}
    </Modal>
  )
}
