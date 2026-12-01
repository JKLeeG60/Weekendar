import { supabase } from './supabase'
import { t } from './i18n'
import type { FileMeta } from './types'

/**
 * 대화에서 파일 보내기 (구글 드라이브 경유)
 * - 보낸 사람의 구글 드라이브 'Weekendar' 폴더에 올리고, 대화 상대에게만 보기 권한을 준다
 * - 파일은 브라우저에서 구글로 바로 올라간다 (Weekendar 서버·DB 에는 파일이 없다)
 * - 권한은 'Weekendar 가 만든 파일만' 다루는 가장 좁은 drive.file
 */
const SCOPE = 'https://www.googleapis.com/auth/drive.file'
const PENDING = 'weekendar-drive-pending'
const FOLDER = 'weekendar-drive-folder'
export const MAX_FILE = 100 * 1024 * 1024 // 100MB

export type DriveStatus = { connected: boolean; broken: boolean }

export async function driveStatus(): Promise<DriveStatus> {
  const { data, error } = await supabase.rpc('drive_link_status')
  if (error || !data || !data[0]) return { connected: false, broken: false }
  return { connected: true, broken: data[0].status === 'error' }
}

/** 구글 권한 화면으로 이동 (돌아오면 finishDriveConnect 가 마무리). email: 지금 계정 (계정 고르는 화면 건너뜀) */
export async function connectDrive(email?: string) {
  try { localStorage.setItem(PENDING, '1') } catch { /* 무시 */ }
  await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
      scopes: SCOPE,
      queryParams: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', ...(email ? { login_hint: email } : {}) },
    },
  })
}

/** 구글 화면에서 돌아온 직후: 연결 열쇠를 저장. 안내 문구를 돌려준다 (드라이브 연결 중이 아니었으면 null) */
export async function finishDriveConnect(): Promise<string | null> {
  let pending = false
  try { pending = localStorage.getItem(PENDING) === '1'; localStorage.removeItem(PENDING) } catch { /* 무시 */ }
  if (!pending) return null
  const { data } = await supabase.auth.getSession()
  const refresh = data.session?.provider_refresh_token
  if (!refresh) return t('구글 드라이브 권한을 받지 못했어요. 권한 화면에서 드라이브 항목을 체크했는지 확인 후 다시 연결해 주세요.')
  const { error } = await supabase.rpc('save_drive_link', { p_refresh: refresh })
  if (error) return t('구글 드라이브 연결을 저장하지 못했어요. (migration_042 실행 여부 확인)')
  token = null
  return t('구글 드라이브에 연결했어요. 이제 대화에서 파일을 보낼 수 있어요')
}

// 짧은 열쇠 (1시간). 만료 1분 전까지 다시 쓴다
let token: { v: string; until: number } | null = null
export class DriveRelink extends Error {}

async function getToken(): Promise<string> {
  if (token && token.until > Date.now()) return token.v
  const { data } = await supabase.auth.getSession()
  const r = await fetch('/api/drive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ kind: 'token' }),
  })
  if (r.status === 404 || r.status === 409) throw new DriveRelink('relink')
  const j = await r.json().catch(() => null)
  if (!r.ok || !j?.token) throw new Error(t('구글 드라이브 열쇠를 받지 못했어요'))
  token = { v: j.token, until: Date.now() + (j.expiresIn - 60) * 1000 }
  return j.token
}

async function g(path: string, init: RequestInit = {}) {
  const tk = await getToken()
  const r = await fetch('https://www.googleapis.com/drive/v3' + path, {
    ...init,
    headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
  })
  if (r.status === 204) return null
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new Error(`drive ${r.status} ${j?.error?.message ?? ''}`)
  return j
}

/** 내 드라이브의 'Weekendar' 폴더 (없으면 만든다. 이 기기에 id 를 기억) */
async function folderId(): Promise<string> {
  const saved = (() => { try { return localStorage.getItem(FOLDER) } catch { return null } })()
  if (saved) {
    const f = await g(`/files/${saved}?fields=id,trashed`).catch(() => null)
    if (f && !f.trashed) return saved
  }
  const q = encodeURIComponent("name='Weekendar' and mimeType='application/vnd.google-apps.folder' and trashed=false")
  const found = await g(`/files?q=${q}&fields=files(id)&spaces=drive`)
  let id: string | undefined = found?.files?.[0]?.id
  if (!id) id = (await g('/files?fields=id', { method: 'POST', body: JSON.stringify({ name: 'Weekendar', mimeType: 'application/vnd.google-apps.folder' }) })).id
  try { localStorage.setItem(FOLDER, id!) } catch { /* 무시 */ }
  return id!
}

/** 파일 올리기 (진행률 0~1 알림). 올린 파일 정보를 돌려준다 */
export async function uploadFile(file: File, onProgress: (p: number) => void): Promise<FileMeta> {
  const parent = await folderId()
  const tk = await getToken()
  // 1) 이어 올리기 주소 받기
  const start = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'application/octet-stream', 'X-Upload-Content-Length': String(file.size) },
    body: JSON.stringify({ name: file.name, parents: [parent] }),
  })
  const url = start.headers.get('Location')
  if (!start.ok || !url) throw new Error(t('구글 드라이브에 올리지 못했어요'))
  // 2) 실제 파일 (진행률을 보려고 XHR)
  const res = await new Promise<any>((ok, bad) => {
    const x = new XMLHttpRequest()
    x.open('PUT', url)
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total) }
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok(JSON.parse(x.responseText || '{}')) : bad(new Error(t('구글 드라이브에 올리지 못했어요'))))
    x.onerror = () => bad(new Error(t('인터넷 연결을 확인해 주세요')))
    x.send(file)
  })
  return { id: res.id, name: res.name ?? file.name, size: Number(res.size) || file.size, mime: res.mimeType || file.type, link: res.webViewLink }
}

/** 받는 사람들에게 보기 권한 (알림 메일은 보내지 않음). 공유된 사람 수를 돌려준다 */
export async function shareWith(fileId: string, emails: string[]): Promise<number> {
  const r = await Promise.allSettled(emails.map((emailAddress) =>
    g(`/files/${fileId}/permissions?sendNotificationEmail=false&fields=id`, { method: 'POST', body: JSON.stringify({ type: 'user', role: 'reader', emailAddress }) })))
  return r.filter((x) => x.status === 'fulfilled').length
}

/** 메시지를 지우면: 내 드라이브의 파일은 남기고, 다른 사람에게 준 보기 권한만 끊는다 */
export async function unshare(fileId: string) {
  const list = await g(`/files/${fileId}/permissions?fields=permissions(id,role)`)
  await Promise.allSettled((list?.permissions ?? []).filter((p: any) => p.role !== 'owner').map((p: any) =>
    g(`/files/${fileId}/permissions/${p.id}`, { method: 'DELETE' })))
}

/** 받는 사람: 바로 내려받기 주소 */
export const downloadUrl = (id: string) => `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`
export const viewUrl = (f: FileMeta) => f.link || `https://drive.google.com/file/d/${encodeURIComponent(f.id)}/view`

/** 크기 글자: 860KB, 2.4MB */
export function sizeLabel(n: number) {
  if (n < 1024) return `${n}B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)}MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(1)}GB`
}

/** 파일 종류 표시 (확장자 글자 + 색) */
export function kindOf(name: string): { ext: string; color: string } {
  const e = (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? '').toLowerCase()
  const c: Record<string, string> = {
    pdf: '#e5483f', doc: '#2f6fde', docx: '#2f6fde', hwp: '#2b8cd6', hwpx: '#2b8cd6', txt: '#8e8e93', md: '#8e8e93',
    xls: '#1f7a46', xlsx: '#1f7a46', csv: '#1f7a46', ppt: '#d9622b', pptx: '#d9622b', key: '#d9622b',
    jpg: '#af52de', jpeg: '#af52de', png: '#af52de', gif: '#af52de', heic: '#af52de', webp: '#af52de',
    mp4: '#ff2d55', mov: '#ff2d55', mp3: '#ff9500', m4a: '#ff9500', wav: '#ff9500', zip: '#636366',
  }
  return { ext: (e || 'FILE').toUpperCase().slice(0, 4), color: c[e] ?? '#636366' }
}
