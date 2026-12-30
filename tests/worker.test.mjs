// 本地 mock 测试：用 node:sqlite 建旧版表结构，模拟 D1 / ASSETS / SEND_EMAIL，
// 直接调用 src/worker.js 的 fetch，跑通主流程与错误路径。
// 运行：node tests/worker.test.mjs（需 Node >= 22.5 的 node:sqlite）
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import worker from '../src/worker.js'

const sqlite = new DatabaseSync(':memory:')
sqlite.exec(`
CREATE TABLE admins (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, password_hash TEXT, created_at TEXT);
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT, password_hash TEXT, name TEXT, company TEXT, position TEXT, email TEXT, status INTEGER, created_at TEXT, updated_at TEXT, last_login_at TEXT);
CREATE TABLE consultants (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, title TEXT, specialties TEXT, bio TEXT, avatar TEXT, phone TEXT, email TEXT, wechat TEXT, qr_code TEXT, status INTEGER, sort_order INTEGER, created_at TEXT, updated_at TEXT);
CREATE TABLE inquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, consultant_id INTEGER, service_type TEXT, company TEXT, contact_name TEXT, phone TEXT, email TEXT, message TEXT, status TEXT, admin_note TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE images (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT, mime TEXT, created_at TEXT);
CREATE TABLE captchas (id TEXT PRIMARY KEY, code TEXT, expires_at TEXT);
CREATE TABLE login_fails (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, count INTEGER, locked_until TEXT, updated_at TEXT);
CREATE TABLE logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT, ip TEXT, created_at TEXT);
`)

// 种子数据：旧管理员 + 旧用户（未知旧哈希）、1 位咨询师（带私密联系方式）、1 张图片
sqlite.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
  .run('boss', 'legacy-hash-unknown-format', '2026-12-08T00:00:00Z')
sqlite.prepare('INSERT INTO users (phone, password_hash, name, status, created_at) VALUES (?, ?, ?, 1, ?)')
  .run('13900000001', 'legacy-hash-unknown-format', '旧用户', '2026-12-08T00:00:00Z')
const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
sqlite.prepare('INSERT INTO images (data, mime, created_at) VALUES (?, ?, ?)')
  .run(pngBase64, 'image/png', '2026-12-08T00:00:00Z')
sqlite.prepare(`INSERT INTO consultants (name, title, specialties, bio, avatar, phone, email, wechat, qr_code, status, sort_order)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`)
  .run('张顾问', '财税顾问', '财税管理', '简介', '1', '13800000000', 'secret@example.com', 'secret-wechat', 'qr', )
sqlite.prepare(`INSERT INTO consultants (name, status, sort_order) VALUES (?, 0, 1)`).run('隐藏顾问')

// D1 接口模拟：prepare(sql).bind(...).first()/all()/run()
const DB = {
  prepare(sql) {
    let binds = []
    const stmt = {
      bind(...args) { binds = args; return stmt },
      async first() { return sqlite.prepare(sql).get(...binds) ?? null },
      async all() { return { results: sqlite.prepare(sql).all(...binds) } },
      async run() {
        const info = sqlite.prepare(sql).run(...binds)
        return { meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) } }
      },
    }
    return stmt
  },
}

const sentEmails = []
const env = {
  DB,
  ASSETS: { fetch: async () => new Response('static', { status: 200 }) },
  SEND_EMAIL: { send: async (msg) => { sentEmails.push(msg) } },
  SETUP_KEY: 'test-setup-key',
  TOKEN_SECRET: 'test-token-secret',
  NOTIFY_EMAIL: 'notify@example.com',
}

const BASE = 'https://ldsx.de5.net'
async function call(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const res = await worker.fetch(
    new Request(BASE + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        'CF-Connecting-IP': '203.0.113.9',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  )
  const text = await res.text()
  let data = null
  try { data = JSON.parse(text) } catch { /* 非 JSON */ }
  return { res, data, text, cookie: res.headers.get('set-cookie')?.split(';')[0] }
}

// 测试里直接从 mock DB 读验证码（真实环境用户看图输入）
async function freshCaptcha() {
  const { data } = await call('/api/captcha')
  assert.equal(data.ok, true)
  assert.ok(data.data.image.startsWith('data:image/svg+xml'))
  const row = sqlite.prepare('SELECT code FROM captchas WHERE id = ?').get(data.data.id)
  return { id: data.data.id, code: row.code }
}

let passed = 0
async function check(name, fn) {
  await fn()
  passed++
  console.log(`ok - ${name}`)
}

await check('公开咨询师列表：只展示正常状态，不暴露私密字段，avatar 转图片接口', async () => {
  const { data } = await call('/api/consultants')
  assert.equal(data.ok, true)
  assert.equal(data.data.consultants.length, 1)
  const c = data.data.consultants[0]
  assert.equal(c.name, '张顾问')
  assert.equal(c.avatar, '/api/images/1')
  for (const field of ['phone', 'email', 'wechat', 'qr_code', 'qrCode']) {
    assert.equal(field in c, false, `不应暴露 ${field}`)
  }
})

await check('图片接口返回图片与缓存头', async () => {
  const { res } = await call('/api/images/1')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'image/png')
  assert.match(res.headers.get('cache-control'), /max-age=86400/)
  const missing = await call('/api/images/999')
  assert.equal(missing.res.status, 404)
})

await check('错验证码注册被拒，且验证码一次性', async () => {
  const cap = await freshCaptcha()
  const wrong = await call('/api/auth/register', {
    method: 'POST',
    body: { phone: '13800000001', password: 'password123', captchaId: cap.id, captchaCode: 'XXXX' },
  })
  assert.equal(wrong.res.status, 400)
  const replay = await call('/api/auth/register', {
    method: 'POST',
    body: { phone: '13800000001', password: 'password123', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(replay.res.status, 400) // 已被消费
})

let userCookie
await check('注册成功：PBKDF2 哈希落库，返回 httpOnly cookie', async () => {
  const cap = await freshCaptcha()
  const { res, data, cookie } = await call('/api/auth/register', {
    method: 'POST',
    body: {
      phone: '13800000001', password: 'password123', name: '新用户', company: '测试公司',
      captchaId: cap.id, captchaCode: cap.code,
    },
  })
  assert.equal(res.status, 201)
  assert.equal(data.data.user.phone, '13800000001')
  assert.match(res.headers.get('set-cookie'), /HttpOnly/)
  userCookie = cookie
  const row = sqlite.prepare('SELECT password_hash FROM users WHERE phone = ?').get('13800000001')
  assert.match(row.password_hash, /^pbkdf2\$sha256\$100000\$/)
})

await check('重复手机号注册返回 409', async () => {
  const cap = await freshCaptcha()
  const { res, data } = await call('/api/auth/register', {
    method: 'POST',
    body: { phone: '13800000001', password: 'password123', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 409)
  assert.equal(data.error.code, 'PHONE_EXISTS')
})

await check('GET /api/me 带 cookie 返回当前用户，无 cookie 返回 null', async () => {
  const { data } = await call('/api/me', { cookie: userCookie })
  assert.equal(data.data.user.phone, '13800000001')
  const anon = await call('/api/me')
  assert.equal(anon.data.data.user, null)
})

await check('登录成功并更新 last_login_at', async () => {
  const cap = await freshCaptcha()
  const { res, data } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: '13800000001', password: 'password123', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 200)
  assert.equal(data.data.user.role, 'user')
  const row = sqlite.prepare('SELECT last_login_at FROM users WHERE phone = ?').get('13800000001')
  assert.ok(row.last_login_at)
})

await check('旧哈希用户登录返回明确重置提示（LEGACY_PASSWORD）', async () => {
  const cap = await freshCaptcha()
  const { res, data } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: '13900000001', password: 'whatever123', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 401)
  assert.equal(data.error.code, 'LEGACY_PASSWORD')
  assert.match(data.error.message, /重置/)
})

await check('错密码 5 次锁定（429）', async () => {
  let last
  for (let i = 0; i < 5; i++) {
    const cap = await freshCaptcha()
    last = await call('/api/auth/login', {
      method: 'POST',
      body: { account: '13800000002', password: 'wrong-password', captchaId: cap.id, captchaCode: cap.code },
    })
  }
  assert.equal(last.res.status, 429)
  assert.equal(last.data.error.code, 'LOCKED')
})

await check('匿名咨询需验证码；提交成功入库并尝试邮件通知', async () => {
  const noCap = await call('/api/inquiries', {
    method: 'POST',
    body: { contactName: '王总', phone: '13700000001', message: '想咨询财税' },
  })
  assert.equal(noCap.res.status, 400)

  const cap = await freshCaptcha()
  const { res, data } = await call('/api/inquiries', {
    method: 'POST',
    body: {
      contactName: '王总', phone: '13700000001', company: '王总公司',
      serviceType: '财税管理咨询', message: '想咨询财税', consultantId: 1,
      captchaId: cap.id, captchaCode: cap.code,
    },
  })
  assert.equal(res.status, 201)
  const row = sqlite.prepare('SELECT * FROM inquiries WHERE id = ?').get(data.data.id)
  assert.equal(row.status, 'pending')
  assert.equal(row.consultant_id, 1)
  assert.equal(sentEmails.length, 1)
  assert.equal(sentEmails[0].to, 'notify@example.com')
})

await check('登录用户提交咨询免验证码并关联 user_id', async () => {
  const { res, data } = await call('/api/inquiries', {
    method: 'POST',
    cookie: userCookie,
    body: { contactName: '新用户', phone: '13800000001', message: '登录后咨询' },
  })
  assert.equal(res.status, 201)
  const row = sqlite.prepare('SELECT user_id FROM inquiries WHERE id = ?').get(data.data.id)
  assert.ok(row.user_id)
})

await check('未授权访问管理员接口返回 401，普通用户返回 403', async () => {
  const anon = await call('/api/admin/inquiries')
  assert.equal(anon.res.status, 401)
  const asUser = await call('/api/admin/inquiries', { cookie: userCookie })
  assert.equal(asUser.res.status, 403)
})

await check('旧管理员登录提示重置；凭 SETUP_KEY 重置后可登录', async () => {
  let cap = await freshCaptcha()
  const legacy = await call('/api/auth/login', {
    method: 'POST',
    body: { account: 'boss', password: 'old-password', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(legacy.data.error.code, 'LEGACY_PASSWORD')

  const wrongKey = await call('/api/setup', {
    method: 'POST',
    body: { setupKey: 'wrong', username: 'boss', password: 'new-admin-password' },
  })
  assert.equal(wrongKey.res.status, 403)

  const reset = await call('/api/setup', {
    method: 'POST',
    body: { setupKey: 'test-setup-key', username: 'boss', password: 'new-admin-password' },
  })
  assert.equal(reset.res.status, 200)
  assert.equal(reset.data.data.action, 'reset')

  // admins 非空时不能凭 SETUP_KEY 新增管理员
  const create = await call('/api/setup', {
    method: 'POST',
    body: { setupKey: 'test-setup-key', username: 'another', password: 'new-admin-password' },
  })
  assert.equal(create.res.status, 409)
})

let adminCookie
await check('管理员登录成功', async () => {
  const cap = await freshCaptcha()
  const { res, data, cookie } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: 'boss', password: 'new-admin-password', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 200)
  assert.equal(data.data.user.role, 'admin')
  adminCookie = cookie
})

await check('管理员：咨询列表/改状态备注、用户列表/禁用、重置旧用户密码、日志', async () => {
  const list = await call('/api/admin/inquiries', { cookie: adminCookie })
  assert.equal(list.data.data.inquiries.length, 2)

  const first = list.data.data.inquiries[0]
  const updated = await call(`/api/admin/inquiries/${first.id}`, {
    method: 'PATCH', cookie: adminCookie, body: { status: 'contacted', adminNote: '已电话联系' },
  })
  assert.equal(updated.res.status, 200)

  const users = await call('/api/admin/users', { cookie: adminCookie })
  assert.ok(users.data.data.users.length >= 2)
  assert.equal('password_hash' in users.data.data.users[0], false)

  const oldUser = users.data.data.users.find((u) => u.phone === '13900000001')
  const resetPw = await call(`/api/admin/users/${oldUser.id}/reset-password`, {
    method: 'POST', cookie: adminCookie, body: { password: 'reset-password-1' },
  })
  assert.equal(resetPw.res.status, 200)

  const logs = await call('/api/admin/logs', { cookie: adminCookie })
  assert.ok(logs.data.data.logs.length > 0)
})

await check('管理员重置后旧用户可用新密码登录', async () => {
  const cap = await freshCaptcha()
  const { res } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: '13900000001', password: 'reset-password-1', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 200)
})

await check('管理员：咨询师增删改', async () => {
  const created = await call('/api/admin/consultants', {
    method: 'POST', cookie: adminCookie,
    body: { name: '李顾问', title: '管理顾问', specialties: '企业管理', status: 1, sortOrder: 2 },
  })
  assert.equal(created.res.status, 201)
  const id = created.data.data.id

  const updated = await call(`/api/admin/consultants/${id}`, {
    method: 'PATCH', cookie: adminCookie, body: { status: 0 },
  })
  assert.equal(updated.res.status, 200)

  const pub = await call('/api/consultants')
  assert.equal(pub.data.data.consultants.some((c) => c.id === id), false)

  const deleted = await call(`/api/admin/consultants/${id}`, { method: 'DELETE', cookie: adminCookie })
  assert.equal(deleted.res.status, 200)
})

await check('禁用用户后无法登录', async () => {
  const users = await call('/api/admin/users', { cookie: adminCookie })
  const target = users.data.data.users.find((u) => u.phone === '13800000001')
  await call(`/api/admin/users/${target.id}`, {
    method: 'PATCH', cookie: adminCookie, body: { status: 0 },
  })
  const cap = await freshCaptcha()
  const { res } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: '13800000001', password: 'password123', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 403)
})

await check('跨站写请求被拒；未知接口 404；非 API 走静态资产', async () => {
  const cross = await call('/api/inquiries', {
    method: 'POST',
    headers: { Origin: 'https://evil.example.com' },
    body: { contactName: 'x', phone: '13700000001', message: 'x' },
  })
  assert.equal(cross.res.status, 403)

  const notFound = await call('/api/nope')
  assert.equal(notFound.res.status, 404)

  const page = await worker.fetch(new Request(BASE + '/consultants'), env)
  assert.equal(await page.text(), 'static')
})

console.log(`\n全部 ${passed} 组测试通过`)
