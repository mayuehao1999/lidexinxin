import { ref } from 'vue'
import { api } from './api'

// 全站登录状态（会话在 httpOnly cookie 里，这里只缓存 /api/me 的结果）。
export const currentUser = ref(null)
export const authChecked = ref(false)

export async function refreshAuth() {
  try {
    const data = await api('/me')
    currentUser.value = data.user
  } catch {
    currentUser.value = null
  } finally {
    authChecked.value = true
  }
  return currentUser.value
}

export async function logout() {
  try {
    await api('/auth/logout', { method: 'POST', body: {} })
  } catch {
    // 忽略，本地状态照样清掉
  }
  currentUser.value = null
  // 退出后整页刷新回首页，导航和页面状态全部重置
  window.location.href = '/'
}
