// Cloudflare Worker 入口：/api/* 走后端接口，其余请求交给静态资产（预渲染页面）。
//
// 旧版源码丢失，本文件按旧版 D1 表结构重做（表结构见仓库外盘点记录）：
// admins / users / consultants / inquiries / images / captchas / login_fails / logs。
// 旧 password_hash 算法未知，无法验证的账号登录时会收到明确提示，
// 需管理员重置（用户）或凭 SETUP_KEY 重置（管理员），不假装兼容旧哈希。
//
// 会话：HMAC-SHA256 签名 token 放在 httpOnly cookie（ldsx_token），
// 前端同源 fetch 自动携带；不把 token 暴露给 JS，降低 XSS 窃取风险。

const COOKIE_NAME = 'ldsx_token'
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60
const CAPTCHA_TTL_MS = 5 * 60 * 1000
const LOGIN_MAX_FAILS = 5
const LOGIN_LOCK_MS = 15 * 60 * 1000
// Cloudflare Workers 的 WebCrypto PBKDF2 上限为 100000 次迭代。
const PBKDF2_ITERATIONS = 100000
const MAX_BODY_BYTES = 64 * 1024

// ---------- 基础工具 ----------

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

function ok(data, status = 200, extraHeaders) {
  return json({ ok: true, data }, status, extraHeaders)
}

function fail(status, code, message) {
  return json({ ok: false, error: { code, message } }, status)
}

class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

const badRequest = (message) => new ApiError(400, 'BAD_REQUEST', message)
const unauthorized = (message = '请先登录') => new ApiError(401, 'UNAUTHORIZED', message)
const forbidden = (message = '无权访问') => new ApiError(403, 'FORBIDDEN', message)

function nowIso() {
  return new Date().toISOString()
}

function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  )
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function base64Encode(bytes) {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function base64Decode(text) {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function base64UrlEncode(bytes) {
  return base64Encode(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function base64UrlDecode(text) {
  const padded = text.replaceAll('-', '+').replaceAll('_', '/')
  return base64Decode(padded + '='.repeat((4 - (padded.length % 4)) % 4))
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

// 常量时间比较（先哈希再比较，避免长度泄漏）
async function timingSafeEqual(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(String(a))),
    crypto.subtle.digest('SHA-256', encoder.encode(String(b))),
  ])
  const va = new Uint8Array(ha)
  const vb = new Uint8Array(hb)
  let diff = 0
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i]
  return diff === 0
}

async function readJsonBody(request) {
  const type = request.headers.get('Content-Type') || ''
  if (!type.includes('application/json')) {
    throw badRequest('请求体必须是 JSON')
  }
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) throw badRequest('请求体过大')
  if (!text) return {}
  try {
    const data = JSON.parse(text)
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw badRequest('请求体必须是 JSON 对象')
    }
    return data
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw badRequest('JSON 格式不正确')
  }
}

// 字符串字段校验：必填/长度上限，返回 trim 后的值（可选字段返回 null）
function strField(body, name, { required = false, max = 200, label } = {}) {
  const raw = body[name]
  const value = typeof raw === 'string' ? raw.trim() : raw == null ? '' : String(raw).trim()
  if (!value) {
    if (required) throw badRequest(`请填写${label || name}`)
    return null
  }
  if (value.length > max) throw badRequest(`${label || name}过长`)
  return value
}

const PHONE_RE = /^1[3-9]\d{9}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function checkPhone(phone) {
  if (!PHONE_RE.test(phone)) throw badRequest('请输入正确的 11 位手机号')
}
function checkEmail(email) {
  if (email && !EMAIL_RE.test(email)) throw badRequest('邮箱格式不正确')
}
function checkPassword(password) {
  if (!password || password.length < 8) throw badRequest('密码至少 8 位')
  if (password.length > 128) throw badRequest('密码过长')
}

// status 语义旧版未记录：约定 1=正常、0=禁用，同时兼容文本值。
function isActiveStatus(status) {
  return status === 1 || status === '1' || status === 'active' || status === 'normal' || status === 'enabled'
}

// ---------- 密码哈希（PBKDF2，格式自带算法标记） ----------
// 格式：pbkdf2$sha256$迭代次数$salt(base64)$hash(base64)

async function hashPassword(password) {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    key,
    256,
  )
  return `pbkdf2$sha256$${PBKDF2_ITERATIONS}$${base64Encode(salt)}$${base64Encode(new Uint8Array(bits))}`
}

// 返回 true/false；旧哈希（非 pbkdf2 标记）抛 LEGACY_PASSWORD，明确提示重置。
async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.startsWith('pbkdf2$')) {
    throw new ApiError(
      401,
      'LEGACY_PASSWORD',
      '系统已升级，旧密码无法验证，请联系管理员重置密码后再登录',
    )
  }
  const parts = stored.split('$')
  if (parts.length !== 5 || parts[1] !== 'sha256') {
    throw new ApiError(401, 'LEGACY_PASSWORD', '系统已升级，旧密码无法验证，请联系管理员重置密码后再登录')
  }
  const iterations = Number(parts[2])
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) {
    throw new ApiError(401, 'LEGACY_PASSWORD', '系统已升级，旧密码无法验证，请联系管理员重置密码后再登录')
  }
  let salt, expected
  try {
    salt = base64Decode(parts[3])
    expected = base64Decode(parts[4])
  } catch {
    throw new ApiError(401, 'LEGACY_PASSWORD', '系统已升级，旧密码无法验证，请联系管理员重置密码后再登录')
  }
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    expected.length * 8,
  )
  const actual = new Uint8Array(bits)
  let diff = actual.length ^ expected.length
  for (let i = 0; i < Math.min(actual.length, expected.length); i++) diff |= actual[i] ^ expected[i]
  return diff === 0
}

// ---------- Token（HMAC-SHA256，httpOnly cookie） ----------

async function hmacKey(env) {
  if (!env.TOKEN_SECRET) {
    throw new ApiError(500, 'SERVER_CONFIG', '服务器未配置 TOKEN_SECRET，请联系管理员')
  }
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(env.TOKEN_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

async function signToken(env, payload) {
  const body = base64UrlEncode(
    encoder.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS })),
  )
  const key = await hmacKey(env)
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body))
  return `${body}.${base64UrlEncode(new Uint8Array(sig))}`
}

async function verifyToken(env, token) {
  if (!token || typeof token !== 'string') return null
  const [body, sig, ...rest] = token.split('.')
  if (!body || !sig || rest.length) return null
  try {
    const key = await hmacKey(env)
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlDecode(sig),
      encoder.encode(body),
    )
    if (!valid) return null
    const payload = JSON.parse(decoder.decode(base64UrlDecode(body)))
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch {
    return null
  }
}

function cookieHeader(token, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TOKEN_TTL_SECONDS}${secure}`
}

function clearCookieHeader(request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || ''
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}

async function currentAuth(request, env) {
  const payload = await verifyToken(env, readCookie(request, COOKIE_NAME))
  if (!payload) return null
  if (payload.role === 'admin') {
    const admin = await env.DB.prepare('SELECT id, username FROM admins WHERE id = ?')
      .bind(payload.sub)
      .first()
    if (!admin) return null
    return { role: 'admin', id: admin.id, username: admin.username }
  }
  if (payload.role === 'user') {
    const user = await env.DB.prepare(
      'SELECT id, phone, name, company, position, email, status FROM users WHERE id = ?',
    )
      .bind(payload.sub)
      .first()
    if (!user || !isActiveStatus(user.status)) return null
    return { role: 'user', ...user }
  }
  return null
}

async function requireAuth(request, env) {
  const auth = await currentAuth(request, env)
  if (!auth) throw unauthorized()
  return auth
}

async function requireAdmin(request, env) {
  const auth = await requireAuth(request, env)
  if (auth.role !== 'admin') throw forbidden('需要管理员权限')
  return auth
}

// ---------- 日志（失败不阻断主流程） ----------

async function writeLog(env, actor, action, detail, ip) {
  try {
    await env.DB.prepare(
      'INSERT INTO logs (actor, action, detail, ip, created_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(String(actor ?? ''), action, detail ? String(detail).slice(0, 500) : null, ip || null, nowIso())
      .run()
  } catch {
    // 日志表异常不影响业务
  }
}

// ---------- 验证码 ----------

const CAPTCHA_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // 去掉易混淆字符

function captchaSvg(code) {
  const width = 120
  const height = 44
  let inner = `<rect width="${width}" height="${height}" fill="#f5efe3"/>`
  // 干扰线
  for (let i = 0; i < 5; i++) {
    const x1 = Math.floor(Math.random() * width)
    const y1 = Math.floor(Math.random() * height)
    const x2 = Math.floor(Math.random() * width)
    const y2 = Math.floor(Math.random() * height)
    inner += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#c9a96a" stroke-opacity="0.5" stroke-width="1"/>`
  }
  ;[...code].forEach((ch, i) => {
    const x = 16 + i * 26
    const y = 30 + Math.floor(Math.random() * 6) - 3
    const rotate = Math.floor(Math.random() * 36) - 18
    inner += `<text x="${x}" y="${y}" font-size="24" font-family="monospace" font-weight="bold" fill="#0b2545" transform="rotate(${rotate} ${x} ${y})">${ch}</text>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${inner}</svg>`
}

async function createCaptcha(env) {
  // 顺手清理过期验证码
  await env.DB.prepare('DELETE FROM captchas WHERE expires_at < ?').bind(nowIso()).run()
  let code = ''
  const buf = new Uint8Array(4)
  crypto.getRandomValues(buf)
  for (const b of buf) code += CAPTCHA_CHARS[b % CAPTCHA_CHARS.length]
  const id = randomHex(16)
  const expiresAt = new Date(Date.now() + CAPTCHA_TTL_MS).toISOString()
  await env.DB.prepare('INSERT INTO captchas (id, code, expires_at) VALUES (?, ?, ?)')
    .bind(id, code, expiresAt)
    .run()
  const svg = captchaSvg(code)
  return { id, image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, expiresAt }
}

// 一次性校验：无论对错都删除该验证码，防止重放/爆破同一张图。
async function verifyCaptcha(env, id, code) {
  if (!id || !code) throw badRequest('请填写图形验证码')
  const row = await env.DB.prepare('SELECT id, code, expires_at FROM captchas WHERE id = ?')
    .bind(String(id))
    .first()
  if (!row) throw badRequest('验证码已失效，请刷新后重试')
  await env.DB.prepare('DELETE FROM captchas WHERE id = ?').bind(String(id)).run()
  if (Date.parse(row.expires_at) < Date.now()) throw badRequest('验证码已过期，请刷新后重试')
  if (String(row.code).toUpperCase() !== String(code).trim().toUpperCase()) {
    throw badRequest('验证码不正确')
  }
}

// ---------- 登录失败锁定 ----------

async function checkLoginLock(env, key) {
  const row = await env.DB.prepare('SELECT count, locked_until FROM login_fails WHERE key = ?')
    .bind(key)
    .first()
  if (row?.locked_until && Date.parse(row.locked_until) > Date.now()) {
    const minutes = Math.ceil((Date.parse(row.locked_until) - Date.now()) / 60000)
    throw new ApiError(429, 'LOCKED', `尝试次数过多，请 ${minutes} 分钟后再试`)
  }
  return row
}

async function recordLoginFail(env, key) {
  const row = await env.DB.prepare('SELECT count FROM login_fails WHERE key = ?').bind(key).first()
  const count = (row?.count || 0) + 1
  const lockedUntil = count >= LOGIN_MAX_FAILS ? new Date(Date.now() + LOGIN_LOCK_MS).toISOString() : null
  if (row) {
    await env.DB.prepare('UPDATE login_fails SET count = ?, locked_until = ?, updated_at = ? WHERE key = ?')
      .bind(count, lockedUntil, nowIso(), key)
      .run()
  } else {
    await env.DB.prepare('INSERT INTO login_fails (key, count, locked_until, updated_at) VALUES (?, ?, ?, ?)')
      .bind(key, count, lockedUntil, nowIso())
      .run()
  }
  return count
}

async function clearLoginFails(env, key) {
  await env.DB.prepare('DELETE FROM login_fails WHERE key = ?').bind(key).run()
}

// ---------- 公开接口 ----------

function publicConsultant(row) {
  let avatar = null
  const raw = row.avatar == null ? '' : String(row.avatar).trim()
  if (/^\d+$/.test(raw)) avatar = `/api/images/${raw}`
  else if (/^(https?:\/\/|\/|data:image\/)/.test(raw)) avatar = raw
  // 公开接口不暴露 phone / email / wechat / qr_code
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    specialties: row.specialties,
    bio: row.bio,
    avatar,
    sortOrder: row.sort_order,
  }
}

async function listConsultants(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, name, title, specialties, bio, avatar, status, sort_order
     FROM consultants
     WHERE status IN (1, '1', 'active', 'normal', 'enabled')
     ORDER BY sort_order ASC, id ASC`,
  ).all()
  return ok({ consultants: results.map(publicConsultant) })
}

async function getImage(env, id) {
  const row = await env.DB.prepare('SELECT data, mime FROM images WHERE id = ?').bind(id).first()
  if (!row) return fail(404, 'NOT_FOUND', '图片不存在')
  let bytes = null
  let mime = row.mime || 'application/octet-stream'
  const data = row.data
  if (data instanceof ArrayBuffer) bytes = new Uint8Array(data)
  else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  else if (typeof data === 'string') {
    const trimmed = data.trim()
    const dataUrl = trimmed.match(/^data:([^;,]+)?(;base64)?,(.*)$/s)
    try {
      if (dataUrl) {
        mime = dataUrl[1] || mime
        bytes = dataUrl[2] ? base64Decode(dataUrl[3]) : encoder.encode(decodeURIComponent(dataUrl[3]))
      } else {
        bytes = base64Decode(trimmed.replace(/\s/g, ''))
      }
    } catch {
      return fail(500, 'IMAGE_INVALID', '图片数据无法解析')
    }
  }
  if (!bytes) return fail(500, 'IMAGE_INVALID', '图片数据无法解析')
  return new Response(bytes, {
    headers: {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

// ---------- 认证接口 ----------

async function register(request, env) {
  const body = await readJsonBody(request)
  const phone = strField(body, 'phone', { required: true, max: 20, label: '手机号' })
  const password = typeof body.password === 'string' ? body.password : ''
  const name = strField(body, 'name', { max: 50, label: '姓名' })
  const company = strField(body, 'company', { max: 100, label: '公司' })
  const position = strField(body, 'position', { max: 50, label: '职务' })
  const email = strField(body, 'email', { max: 100, label: '邮箱' })
  checkPhone(phone)
  checkPassword(password)
  checkEmail(email)
  await verifyCaptcha(env, body.captchaId, body.captchaCode)

  const existing = await env.DB.prepare('SELECT id FROM users WHERE phone = ?').bind(phone).first()
  if (existing) throw new ApiError(409, 'PHONE_EXISTS', '该手机号已注册，请直接登录')

  const now = nowIso()
  const result = await env.DB.prepare(
    `INSERT INTO users (phone, password_hash, name, company, position, email, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  )
    .bind(phone, await hashPassword(password), name, company, position, email, now, now)
    .run()
  const userId = result.meta?.last_row_id
  await writeLog(env, `user:${phone}`, 'register', null, clientIp(request))
  const token = await signToken(env, { sub: userId, role: 'user' })
  return ok(
    { user: { id: userId, phone, name, company, position, email, role: 'user' } },
    201,
    { 'Set-Cookie': cookieHeader(token, request) },
  )
}

async function login(request, env) {
  const body = await readJsonBody(request)
  const account = strField(body, 'account', { required: true, max: 50, label: '账号' })
  const password = typeof body.password === 'string' ? body.password : ''
  if (!password) throw badRequest('请填写密码')
  await verifyCaptcha(env, body.captchaId, body.captchaCode)

  const lockKey = `login:${account}:${clientIp(request)}`
  await checkLoginLock(env, lockKey)

  // 手机号走用户表；非手机号走管理员表；手机号未注册时再试管理员用户名。
  let principal = null
  if (PHONE_RE.test(account)) {
    const user = await env.DB.prepare(
      'SELECT id, phone, password_hash, name, company, position, email, status FROM users WHERE phone = ?',
    )
      .bind(account)
      .first()
    if (user) principal = { role: 'user', row: user }
  }
  if (!principal) {
    const admin = await env.DB.prepare('SELECT id, username, password_hash FROM admins WHERE username = ?')
      .bind(account)
      .first()
    if (admin) principal = { role: 'admin', row: admin }
  }
  if (!principal) {
    const count = await recordLoginFail(env, lockKey)
    if (count >= LOGIN_MAX_FAILS) {
      throw new ApiError(429, 'LOCKED', `尝试次数过多，账号已锁定 ${LOGIN_LOCK_MS / 60000} 分钟`)
    }
    throw new ApiError(401, 'INVALID_CREDENTIALS', '账号或密码不正确')
  }

  let passwordOk
  try {
    passwordOk = await verifyPassword(password, principal.row.password_hash)
  } catch (e) {
    // 旧哈希无法验证：不计入失败锁定，直接给明确提示
    if (e instanceof ApiError && e.code === 'LEGACY_PASSWORD') throw e
    throw e
  }
  if (!passwordOk) {
    const count = await recordLoginFail(env, lockKey)
    if (count >= LOGIN_MAX_FAILS) {
      throw new ApiError(429, 'LOCKED', `尝试次数过多，账号已锁定 ${LOGIN_LOCK_MS / 60000} 分钟`)
    }
    throw new ApiError(401, 'INVALID_CREDENTIALS', '账号或密码不正确')
  }

  if (principal.role === 'user' && !isActiveStatus(principal.row.status)) {
    throw forbidden('账号已被禁用，请联系管理员')
  }

  await clearLoginFails(env, lockKey)
  if (principal.role === 'user') {
    await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
      .bind(nowIso(), principal.row.id)
      .run()
  }
  await writeLog(env, `${principal.role}:${account}`, 'login', null, clientIp(request))
  const token = await signToken(env, { sub: principal.row.id, role: principal.role })
  const user =
    principal.role === 'admin'
      ? { id: principal.row.id, username: principal.row.username, role: 'admin' }
      : {
          id: principal.row.id,
          phone: principal.row.phone,
          name: principal.row.name,
          company: principal.row.company,
          position: principal.row.position,
          email: principal.row.email,
          role: 'user',
        }
  return ok({ user }, 200, { 'Set-Cookie': cookieHeader(token, request) })
}

async function me(request, env) {
  const auth = await currentAuth(request, env)
  if (!auth) return ok({ user: null })
  return ok({ user: auth })
}

function logout(request) {
  return ok({ loggedOut: true }, 200, { 'Set-Cookie': clearCookieHeader(request) })
}

// ---------- 咨询提交 ----------

async function createInquiry(request, env) {
  const body = await readJsonBody(request)
  const auth = await currentAuth(request, env)
  // 匿名提交必须过验证码；已登录用户免验证码
  if (!auth) await verifyCaptcha(env, body.captchaId, body.captchaCode)

  const contactName = strField(body, 'contactName', { required: true, max: 50, label: '姓名' })
  const phone = strField(body, 'phone', { required: true, max: 20, label: '联系电话' })
  const message = strField(body, 'message', { required: true, max: 2000, label: '需求描述' })
  const company = strField(body, 'company', { max: 100, label: '公司' })
  const email = strField(body, 'email', { max: 100, label: '邮箱' })
  const serviceType = strField(body, 'serviceType', { max: 100, label: '咨询服务' })
  checkPhone(phone)
  checkEmail(email)

  let consultantId = null
  if (body.consultantId != null && body.consultantId !== '') {
    consultantId = Number(body.consultantId)
    if (!Number.isInteger(consultantId) || consultantId < 1) throw badRequest('咨询师参数不正确')
    const consultant = await env.DB.prepare('SELECT id FROM consultants WHERE id = ?')
      .bind(consultantId)
      .first()
    if (!consultant) throw badRequest('所选咨询师不存在')
  }

  const now = nowIso()
  const result = await env.DB.prepare(
    `INSERT INTO inquiries
       (user_id, consultant_id, service_type, company, contact_name, phone, email, message, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  )
    .bind(
      auth?.role === 'user' ? auth.id : null,
      consultantId,
      serviceType,
      company,
      contactName,
      phone,
      email,
      message,
      now,
      now,
    )
    .run()
  const inquiryId = result.meta?.last_row_id
  await writeLog(env, auth ? `${auth.role}:${auth.id}` : 'anonymous', 'inquiry.create', `#${inquiryId}`, clientIp(request))

  // 邮件通知尽力而为：未配置 NOTIFY_EMAIL 或发送失败都不阻断提交
  if (env.NOTIFY_EMAIL && env.SEND_EMAIL) {
    try {
      await env.SEND_EMAIL.send({
        to: env.NOTIFY_EMAIL,
        from: env.NOTIFY_FROM || 'noreply@ldsx.de5.net',
        subject: `官网新咨询：${contactName}${serviceType ? `（${serviceType}）` : ''}`,
        text: [
          `姓名：${contactName}`,
          `电话：${phone}`,
          company ? `公司：${company}` : null,
          email ? `邮箱：${email}` : null,
          serviceType ? `咨询服务：${serviceType}` : null,
          '',
          message,
        ]
          .filter(Boolean)
          .join('\n'),
      })
    } catch {
      // 忽略通知失败，咨询记录已入库
    }
  }
  return ok({ id: inquiryId }, 201)
}

// ---------- 管理员初始化 / 重置 ----------
// 安全说明：SETUP_KEY 是唯一凭据，等同管理员最高权限，必须足够长且保密。
// admins 为空时创建首个管理员；admins 非空时只能重置已存在管理员的密码，
// 不能凭 SETUP_KEY 新增管理员。失败尝试走 login_fails 锁定。

async function setupAdmin(request, env) {
  const body = await readJsonBody(request)
  const setupKey = request.headers.get('X-Setup-Key') || body.setupKey || ''
  const username = strField(body, 'username', { required: true, max: 50, label: '管理员用户名' })
  const password = typeof body.password === 'string' ? body.password : ''
  checkPassword(password)
  if (!env.SETUP_KEY) {
    throw new ApiError(500, 'SERVER_CONFIG', '服务器未配置 SETUP_KEY，请联系管理员')
  }
  const lockKey = `setup:${clientIp(request)}`
  await checkLoginLock(env, lockKey)
  if (!(await timingSafeEqual(setupKey, env.SETUP_KEY))) {
    await recordLoginFail(env, lockKey)
    throw forbidden('SETUP_KEY 不正确')
  }
  await clearLoginFails(env, lockKey)

  const existing = await env.DB.prepare('SELECT id FROM admins WHERE username = ?').bind(username).first()
  const passwordHash = await hashPassword(password)
  if (existing) {
    await env.DB.prepare('UPDATE admins SET password_hash = ? WHERE id = ?')
      .bind(passwordHash, existing.id)
      .run()
    await writeLog(env, 'setup', 'admin.reset_password', username, clientIp(request))
    return ok({ action: 'reset', username })
  }
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM admins').first()
  if (countRow.c > 0) {
    throw new ApiError(409, 'ADMIN_EXISTS', '管理员已存在，只能重置已有管理员的密码')
  }
  await env.DB.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
    .bind(username, passwordHash, nowIso())
    .run()
  await writeLog(env, 'setup', 'admin.create', username, clientIp(request))
  return ok({ action: 'created', username }, 201)
}

// ---------- 管理员接口 ----------

function pageParams(url) {
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 200)
  const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0)
  return { limit, offset }
}

async function adminListInquiries(request, env, url) {
  await requireAdmin(request, env)
  const { limit, offset } = pageParams(url)
  const status = url.searchParams.get('status')
  const where = status ? 'WHERE status = ?' : ''
  const binds = status ? [status, limit, offset] : [limit, offset]
  const { results } = await env.DB.prepare(
    `SELECT id, user_id, consultant_id, service_type, company, contact_name, phone, email,
            message, status, admin_note, created_at, updated_at
     FROM inquiries ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
  )
    .bind(...binds)
    .all()
  return ok({ inquiries: results })
}

const INQUIRY_STATUSES = ['pending', 'contacted', 'done', 'closed']

async function adminUpdateInquiry(request, env, id) {
  const auth = await requireAdmin(request, env)
  const body = await readJsonBody(request)
  const status = strField(body, 'status', { max: 20, label: '状态' })
  const adminNote = strField(body, 'adminNote', { max: 1000, label: '备注' })
  if (status && !INQUIRY_STATUSES.includes(status)) throw badRequest('状态不正确')
  if (!status && adminNote === null) throw badRequest('没有要更新的内容')
  const row = await env.DB.prepare('SELECT id, status, admin_note FROM inquiries WHERE id = ?').bind(id).first()
  if (!row) return fail(404, 'NOT_FOUND', '咨询记录不存在')
  await env.DB.prepare('UPDATE inquiries SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?')
    .bind(status ?? row.status, adminNote ?? row.admin_note, nowIso(), id)
    .run()
  await writeLog(env, `admin:${auth.username}`, 'inquiry.update', `#${id} ${status ?? ''}`, clientIp(request))
  return ok({ id, status: status ?? row.status })
}

const CONSULTANT_FIELDS = [
  ['name', 'name', 50, '姓名'],
  ['title', 'title', 100, '头衔'],
  ['specialties', 'specialties', 500, '擅长领域'],
  ['bio', 'bio', 2000, '简介'],
  ['avatar', 'avatar', 500, '头像'],
  ['phone', 'phone', 20, '电话'],
  ['email', 'email', 100, '邮箱'],
  ['wechat', 'wechat', 50, '微信'],
  ['qrCode', 'qr_code', 500, '二维码'],
]

function consultantInput(body, { partial = false } = {}) {
  const values = {}
  for (const [key, column, max, label] of CONSULTANT_FIELDS) {
    if (partial && !(key in body)) continue
    values[column] = strField(body, key, { required: !partial && key === 'name', max, label })
  }
  if (!partial || 'status' in body) {
    const status = body.status == null ? 1 : Number(body.status)
    if (![0, 1].includes(status)) throw badRequest('状态只能是 0 或 1')
    values.status = status
  }
  if (!partial || 'sortOrder' in body) {
    const sortOrder = body.sortOrder == null ? 0 : Number(body.sortOrder)
    if (!Number.isInteger(sortOrder)) throw badRequest('排序必须是整数')
    values.sort_order = sortOrder
  }
  if (values.email) checkEmail(values.email)
  return values
}

async function adminListConsultants(request, env) {
  await requireAdmin(request, env)
  const { results } = await env.DB.prepare(
    'SELECT * FROM consultants ORDER BY sort_order ASC, id ASC',
  ).all()
  return ok({ consultants: results })
}

async function adminCreateConsultant(request, env) {
  const auth = await requireAdmin(request, env)
  const body = await readJsonBody(request)
  const values = consultantInput(body)
  const now = nowIso()
  const columns = Object.keys(values)
  const result = await env.DB.prepare(
    `INSERT INTO consultants (${columns.join(', ')}, created_at, updated_at)
     VALUES (${columns.map(() => '?').join(', ')}, ?, ?)`,
  )
    .bind(...columns.map((c) => values[c]), now, now)
    .run()
  await writeLog(env, `admin:${auth.username}`, 'consultant.create', values.name, clientIp(request))
  return ok({ id: result.meta?.last_row_id }, 201)
}

async function adminUpdateConsultant(request, env, id) {
  const auth = await requireAdmin(request, env)
  const body = await readJsonBody(request)
  const values = consultantInput(body, { partial: true })
  const columns = Object.keys(values)
  if (!columns.length) throw badRequest('没有要更新的内容')
  const row = await env.DB.prepare('SELECT id FROM consultants WHERE id = ?').bind(id).first()
  if (!row) return fail(404, 'NOT_FOUND', '咨询师不存在')
  await env.DB.prepare(
    `UPDATE consultants SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
  )
    .bind(...columns.map((c) => values[c]), nowIso(), id)
    .run()
  await writeLog(env, `admin:${auth.username}`, 'consultant.update', `#${id}`, clientIp(request))
  return ok({ id })
}

async function adminDeleteConsultant(request, env, id) {
  const auth = await requireAdmin(request, env)
  const row = await env.DB.prepare('SELECT id FROM consultants WHERE id = ?').bind(id).first()
  if (!row) return fail(404, 'NOT_FOUND', '咨询师不存在')
  await env.DB.prepare('DELETE FROM consultants WHERE id = ?').bind(id).run()
  await writeLog(env, `admin:${auth.username}`, 'consultant.delete', `#${id}`, clientIp(request))
  return ok({ id, deleted: true })
}

async function adminListUsers(request, env, url) {
  await requireAdmin(request, env)
  const { limit, offset } = pageParams(url)
  const { results } = await env.DB.prepare(
    `SELECT id, phone, name, company, position, email, status, created_at, updated_at, last_login_at
     FROM users ORDER BY id DESC LIMIT ? OFFSET ?`,
  )
    .bind(limit, offset)
    .all()
  return ok({ users: results })
}

async function adminUpdateUser(request, env, id) {
  const auth = await requireAdmin(request, env)
  const body = await readJsonBody(request)
  const status = Number(body.status)
  if (![0, 1].includes(status)) throw badRequest('状态只能是 0（禁用）或 1（正常）')
  const row = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(id).first()
  if (!row) return fail(404, 'NOT_FOUND', '用户不存在')
  await env.DB.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?')
    .bind(status, nowIso(), id)
    .run()
  await writeLog(env, `admin:${auth.username}`, 'user.status', `#${id} -> ${status}`, clientIp(request))
  return ok({ id, status })
}

// 管理员为旧用户重置密码（旧哈希无法验证时的处理路径）
async function adminResetUserPassword(request, env, id) {
  const auth = await requireAdmin(request, env)
  const body = await readJsonBody(request)
  const password = typeof body.password === 'string' ? body.password : ''
  checkPassword(password)
  const row = await env.DB.prepare('SELECT id, phone FROM users WHERE id = ?').bind(id).first()
  if (!row) return fail(404, 'NOT_FOUND', '用户不存在')
  await env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .bind(await hashPassword(password), nowIso(), id)
    .run()
  await writeLog(env, `admin:${auth.username}`, 'user.reset_password', `#${id}`, clientIp(request))
  return ok({ id })
}

async function adminListLogs(request, env, url) {
  await requireAdmin(request, env)
  const { limit, offset } = pageParams(url)
  const { results } = await env.DB.prepare(
    'SELECT id, actor, action, detail, ip, created_at FROM logs ORDER BY id DESC LIMIT ? OFFSET ?',
  )
    .bind(limit, offset)
    .all()
  return ok({ logs: results })
}

// ---------- 路由 ----------

const routes = [
  ['GET', /^\/api\/consultants$/, (req, env) => listConsultants(env)],
  ['GET', /^\/api\/images\/(\d+)$/, (req, env, url, m) => getImage(env, Number(m[1]))],
  ['GET', /^\/api\/captcha$/, async (req, env) => ok(await createCaptcha(env))],
  ['POST', /^\/api\/auth\/register$/, register],
  ['POST', /^\/api\/auth\/login$/, login],
  ['POST', /^\/api\/auth\/logout$/, (req) => logout(req)],
  ['GET', /^\/api\/me$/, me],
  ['POST', /^\/api\/inquiries$/, createInquiry],
  ['POST', /^\/api\/setup$/, setupAdmin],
  ['GET', /^\/api\/admin\/inquiries$/, adminListInquiries],
  ['PATCH', /^\/api\/admin\/inquiries\/(\d+)$/, (req, env, url, m) => adminUpdateInquiry(req, env, Number(m[1]))],
  ['GET', /^\/api\/admin\/consultants$/, adminListConsultants],
  ['POST', /^\/api\/admin\/consultants$/, adminCreateConsultant],
  ['PATCH', /^\/api\/admin\/consultants\/(\d+)$/, (req, env, url, m) => adminUpdateConsultant(req, env, Number(m[1]))],
  ['DELETE', /^\/api\/admin\/consultants\/(\d+)$/, (req, env, url, m) => adminDeleteConsultant(req, env, Number(m[1]))],
  ['GET', /^\/api\/admin\/users$/, adminListUsers],
  ['PATCH', /^\/api\/admin\/users\/(\d+)$/, (req, env, url, m) => adminUpdateUser(req, env, Number(m[1]))],
  ['POST', /^\/api\/admin\/users\/(\d+)\/reset-password$/, (req, env, url, m) => adminResetUserPassword(req, env, Number(m[1]))],
  ['GET', /^\/api\/admin\/logs$/, adminListLogs],
]

async function handleApi(request, env, url) {
  // 写请求做同源检查（cookie 会话的 CSRF 防护补充；无 Origin 头的非浏览器请求放行，
  // 它们仍需有效 cookie，且 JSON Content-Type 要求已挡住简单表单伪造）。
  if (!['GET', 'HEAD'].includes(request.method)) {
    const origin = request.headers.get('Origin')
    if (origin && new URL(origin).host !== url.host) {
      return fail(403, 'FORBIDDEN', '跨站请求已被拒绝')
    }
  }
  let pathMatched = false
  for (const [method, pattern, handler] of routes) {
    const match = url.pathname.match(pattern)
    if (!match) continue
    pathMatched = true
    if (method !== request.method) continue
    return handler(request, env, url, match)
  }
  if (pathMatched) return fail(405, 'METHOD_NOT_ALLOWED', '请求方法不允许')
  return fail(404, 'NOT_FOUND', '接口不存在')
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url)
      } catch (e) {
        if (e instanceof ApiError) return fail(e.status, e.code, e.message)
        console.error('API error', e)
        return fail(500, 'INTERNAL', '服务器内部错误，请稍后重试')
      }
    }
    // 非 API 请求交给静态资产：预渲染页面（含 /consultants、/login、/admin 的
    // 对应 .html）由 assets 以 auto-trailing-slash 直达，未知路径返回真 404 页。
    if (env.ASSETS) return env.ASSETS.fetch(request)
    return new Response('Not Found', { status: 404 })
  },
}
