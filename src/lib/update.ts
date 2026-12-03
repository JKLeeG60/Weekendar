import { t } from './i18n'

// 새 버전 확인
// 아이폰 홈 화면 앱은 오래 재워 두었다가 깨우면, 새로 불러오지 않고 그때의 옛 화면을 그대로 보여 준다.
// 그래서 앱이 다시 보일 때마다 서버의 첫 화면(index.html)에 적힌 빌드 파일 이름을 지금 것과 비교하고,
// 다르면 새로고침한다. 무언가 입력 중이면 글이 날아가지 않도록 알림만 띄운다.

const pick = (html: string) => html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? null
const current = () => {
  const s = [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].find((x) => /\/assets\/index-/.test(x.src))
  return s ? new URL(s.src).pathname : null
}

/** 입력창·편집 중이거나 입력 창(모달)이 열려 있으면 바로 새로고침하지 않는다 */
const busy = () => {
  const a = document.activeElement as HTMLElement | null
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) return true
  return !!document.querySelector('dialog[open]')
}

function showBar() {
  if (document.querySelector('.update-bar')) return
  const bar = document.createElement('div')
  bar.className = 'update-bar'
  bar.setAttribute('role', 'status')
  const msg = document.createElement('span')
  msg.textContent = t('새 버전이 있어요')
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = t('새로고침')
  btn.onclick = () => location.reload()
  bar.append(msg, btn)
  // 입력 창(모달)은 화면 맨 위층에 떠서 그 아래로 가려진다 → 팝오버로 띄워 창보다 위에 보이게
  bar.setAttribute('popover', 'manual')
  document.body.append(bar)
  try { bar.showPopover() } catch { bar.removeAttribute('popover') } // 팝오버를 모르는 옛 브라우저는 그냥 표시
}

export function watchUpdates() {
  if (!import.meta.env.PROD) return
  const mine = current()
  if (!mine) return
  let last = Date.now()
  let found = false
  const check = async () => {
    if (document.visibilityState !== 'visible') return
    if (!found) {
      if (Date.now() - last < 60_000) return // 1분에 한 번까지만 묻는다
      last = Date.now()
      try {
        const res = await fetch(`/?v=${Date.now()}`, { cache: 'no-store' })
        if (!res.ok) return
        const latest = pick(await res.text())
        if (!latest || latest === mine) return
        found = true
        navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {})
      } catch { return } // 인터넷이 없으면 다음에
    }
    if (busy()) showBar()
    else location.reload()
  }
  document.addEventListener('visibilitychange', check)
  window.addEventListener('pageshow', check)
}
