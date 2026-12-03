import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './styles.css'
import App from './App'
import { StoreProvider } from './lib/store'
import { CloudStoreProvider } from './lib/cloud'
import { cloudEnabled } from './lib/supabase'
import { UIProvider } from './lib/ui'
import { LangKey, LangProvider } from './lib/i18n'
// 홈 화면 설치 신호를 일찍 잡아 두기 위해 먼저 불러온다
import './lib/install'
import { captureInvite } from './lib/invite'
import { registerSW } from './lib/push'
import { watchUpdates } from './lib/update'

// 초대 링크(?join=코드)로 들어왔으면 로그인 전에 코드를 보관
captureInvite()
// 앱 설치(PWA)와 휴대폰 알림을 위한 서비스워커 등록
registerSW()
// 오래 재워 둔 앱을 다시 열면 새 버전인지 확인
watchUpdates()

// 기본은 Supabase 연동. 주소 끝에 ?demo 를 붙이면 서버 없이 체험 모드.
const Provider = cloudEnabled() ? CloudStoreProvider : StoreProvider

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LangProvider>
      <Provider>
        <UIProvider>
          <LangKey>
            <App />
          </LangKey>
        </UIProvider>
      </Provider>
    </LangProvider>
  </StrictMode>,
)
