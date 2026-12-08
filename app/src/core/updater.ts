// 데스크탑 자동 업데이트 — GitHub Releases의 latest.json을 확인해 새 버전을 백그라운드로 받고,
// 사용자 동의 후 설치·재시작한다(편집 중 강제 종료로 작업이 날아가지 않도록 설치 전 반드시 묻는다).
//
// 흐름: 시작 몇 초 뒤 + 주기적으로 check() → 새 버전이면 조용히 download() → 확인 다이얼로그
//       → 동의 시 autosave 즉시 저장 → install() → relaunch().
// '나중에'를 고르면 받은 파일은 버리고 다음 확인 때 다시 묻는다(다운로드는 수 MB라 비용 미미).
// 웹(브라우저)에서는 아무것도 하지 않는다. 플러그인은 동적 import라 웹 번들에 섞이지 않는다.

import { isDesktop } from './tauri-bridge'

export interface UpdaterDeps {
  // 확인 다이얼로그(true=지금 설치)
  confirm: (title: string, message: string) => Promise<boolean>
  // 상태 알림(info=true면 일반 안내, false면 오류)
  toast: (msg: string, info?: boolean) => void
  // 설치 직전 작업 저장(autosave 즉시 저장 등). 실패해도 설치는 막지 않는다.
  beforeInstall: () => Promise<void>
}

const FIRST_CHECK_DELAY_MS = 5_000
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6시간

let deps: UpdaterDeps | null = null
let checking = false
// 이미 '나중에'를 고른 버전은 같은 세션에서 주기 확인 때 다시 묻지 않는다(수동 확인은 다시 묻는다).
let postponedVersion: string | null = null

// 부팅 시 한 번 호출: 주기 확인을 건다.
export function initUpdater(d: UpdaterDeps): void {
  if (!isDesktop()) return
  deps = d
  window.setTimeout(() => void checkForUpdate(false), FIRST_CHECK_DELAY_MS)
  window.setInterval(() => void checkForUpdate(false), CHECK_INTERVAL_MS)
}

// 현재 앱 버전(데스크탑). 웹이면 null.
export async function getAppVersion(): Promise<string | null> {
  if (!isDesktop()) return null
  try {
    const { getVersion } = await import('@tauri-apps/api/app')
    return await getVersion()
  } catch {
    return null
  }
}

// manual=true(설정의 '업데이트 확인' 버튼): 최신일 때·실패 시에도 결과를 알려준다.
export async function checkForUpdate(manual = true): Promise<void> {
  if (!deps || checking) return
  checking = true
  const d = deps
  try {
    const { check } = await import('@tauri-apps/plugin-updater')
    const update = await check()
    if (!update) {
      if (manual) d.toast('최신 버전입니다', true)
      return
    }
    if (!manual && postponedVersion === update.version) return

    if (manual) d.toast(`새 버전 ${update.version} 다운로드 중…`, true)
    await update.download()

    const notes = update.body?.trim() ? `\n\n${update.body.trim()}` : ''
    const ok = await d.confirm(
      `새 버전 ${update.version} 준비됨`,
      `현재 ${update.currentVersion} → ${update.version}. 지금 설치하면 작업을 저장한 뒤 앱이 다시 시작됩니다.${notes}`,
    )
    if (!ok) {
      postponedVersion = update.version
      return
    }
    try {
      await d.beforeInstall()
    } catch (err) {
      console.warn('[업데이트] 설치 전 저장 실패', err)
    }
    await update.install()
    // Windows는 install()에서 설치 프로그램이 앱을 종료·재실행한다. 그 외 OS를 위해 명시적으로 재시작.
    const { relaunch } = await import('@tauri-apps/plugin-process')
    await relaunch()
  } catch (err) {
    console.warn('[업데이트] 확인/설치 실패', err)
    if (manual) d.toast('업데이트 확인에 실패했습니다(네트워크 확인)', false)
  } finally {
    checking = false
  }
}
