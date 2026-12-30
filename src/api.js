// 后端 API 客户端。正式站 base 为 '/'，接口在 /api/*；
// GitHub Pages 镜像 base 为 /lidexinxin/，镜像没有后端，
// 请求会失败并由各页面降级提示，不白屏。
const API_BASE = `${import.meta.env.BASE_URL}api`

export class ApiClientError extends Error {
  constructor(message, code) {
    super(message)
    this.code = code
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiClientError('网络异常，请稍后重试', 'NETWORK')
  }
  let data = null
  try {
    data = await res.json()
  } catch {
    // 镜像站等无后端环境会返回 HTML，走降级提示
    throw new ApiClientError('该功能在当前站点不可用，请访问正式站使用', 'NO_BACKEND')
  }
  if (!res.ok || !data.ok) {
    throw new ApiClientError(data?.error?.message || '请求失败，请稍后重试', data?.error?.code)
  }
  return data.data
}
