// 本地 mock 测试：用 node:sqlite 建生产 D1 全部真实列（PRAGMA table_info 核实），模拟 D1 / ASSETS / SEND_EMAIL，
// 直接调用 src/worker.js 的 fetch，跑通主流程与错误路径。
// 运行：node tests/worker.test.mjs（需 Node >= 22.5 的 node:sqlite）
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import worker from '../src/worker.js'

const sqlite = new DatabaseSync(':memory:')
sqlite.exec(`
PRAGMA foreign_keys = ON;
CREATE TABLE consultants ( id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, avatar TEXT, title TEXT, fields TEXT, intro TEXT, price INTEGER NOT NULL DEFAULT 0, cost_price INTEGER NOT NULL DEFAULT 0, contact TEXT, published INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')) );
CREATE TABLE users ( id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL UNIQUE, nickname TEXT, password_hash TEXT NOT NULL, salt TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_login_at TEXT );
CREATE TABLE inquiries ( id INTEGER PRIMARY KEY AUTOINCREMENT, consultant_id INTEGER REFERENCES consultants(id), customer_name TEXT NOT NULL, phone TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', deal_price INTEGER, deal_cost INTEGER, note TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), user_id INTEGER REFERENCES users(id), done_at TEXT, need_type TEXT, company_size TEXT, contact_time TEXT );
CREATE TABLE admins ( id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')) );
CREATE TABLE captchas ( id TEXT PRIMARY KEY, answer_hash TEXT NOT NULL, expires_at INTEGER NOT NULL );
CREATE TABLE login_fails ( id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')) );
CREATE TABLE logs ( id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, actor TEXT, action TEXT NOT NULL, detail TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')) );
CREATE TABLE images ( id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')) );
`)

// 种子数据：旧管理员（未知旧哈希）、无密码旧用户、现有咨询师马老师、隐藏咨询师、图片、已有咨询
sqlite.prepare('INSERT INTO admins (username, password_hash, salt) VALUES (?, ?, ?)')
  .run('boss', 'legacy-hash-unknown-format', 'legacy-salt')
sqlite.prepare('INSERT INTO users (phone, nickname, password_hash, salt) VALUES (?, ?, ?, ?)')
  .run('13900000001', '旧用户', 'legacy-hash-unknown-format', 'legacy-salt')
const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
sqlite.prepare('INSERT INTO images (id, mime, data) VALUES (?, ?, ?)')
  .run('img-ma', 'image/png', pngBase64)
sqlite.prepare(`INSERT INTO consultants (name, avatar, title, fields, intro, price, cost_price, contact, published, sort)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`)
  .run('马老师', 'img-ma', '注册会计师', '财税筹划', '联系人', 10000, 6000, 'secret-contact')
sqlite.prepare(`INSERT INTO consultants (name, published, sort) VALUES (?, 0, 1)`).run('隐藏顾问')
sqlite.prepare(`INSERT INTO inquiries (consultant_id, customer_name, phone, need_type, content, note) VALUES (1, ?, ?, ?, ?, ?)`)
  .run('已有客户甲', '13600000001', '财税管理咨询', '已有咨询一', '旧备注一')
sqlite.prepare(`INSERT INTO inquiries (customer_name, phone, need_type, content) VALUES (?, ?, ?, ?)`)
  .run('已有客户乙', '13600000002', '税务咨询', '已有咨询二')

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
  const svg = decodeURIComponent(data.data.image.replace('data:image/svg+xml;utf8,', ''))
  const code = [...svg.matchAll(/>([A-Z0-9])<\/text>/g)].map((m) => m[1]).join('')
  assert.equal(code.length, 4)
  const row = sqlite.prepare('SELECT answer_hash, expires_at FROM captchas WHERE id = ?').get(data.data.id)
  assert.match(row.answer_hash, /^[0-9a-f]{64}$/)
  assert.equal(typeof row.expires_at, 'number')
  return { id: data.data.id, code }
}

let passed = 0
async function check(name, fn) {
  await fn()
  passed++
  console.log(`ok - ${name}`)
}

await check('公开咨询师列表：马老师正常显示，只展示已发布，不暴露 contact/cost_price', async () => {
  const { data } = await call('/api/consultants')
  assert.equal(data.ok, true)
  assert.equal(data.data.consultants.length, 1)
  const c = data.data.consultants[0]
  assert.equal(c.name, '马老师')
  assert.equal(c.title, '注册会计师')
  assert.equal(c.fields, '财税筹划')
  assert.equal(c.intro, '联系人')
  assert.equal(c.price, 10000)
  assert.equal(c.avatar, '/api/images/img-ma')
  for (const field of ['contact', 'cost_price', 'costPrice']) {
    assert.equal(field in c, false, `不应暴露 ${field}`)
  }
})

await check('图片接口返回图片与缓存头', async () => {
  const { res } = await call('/api/images/img-ma')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'image/png')
  assert.match(res.headers.get('cache-control'), /max-age=86400/)
  const missing = await call('/api/images/nope')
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
      phone: '13800000001', password: 'password123', nickname: '新用户',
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

await check('登录成功', async () => {
  const cap = await freshCaptcha()
  const { res, data } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: '13800000001', password: 'password123', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 200)
  assert.equal(data.data.user.role, 'user')
})

await check('无密码旧用户登录返回明确重置提示（LEGACY_PASSWORD）', async () => {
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
  // 事件式：5 次失败 = login_fails 5 行
  const fails = sqlite.prepare(
    "SELECT COUNT(*) AS c FROM login_fails WHERE kind = 'login:13800000002'",
  ).get()
  assert.equal(fails.c, 5)
})

await check('匿名咨询需验证码；提交成功入库并尝试邮件通知', async () => {
  const noCap = await call('/api/inquiries', {
    method: 'POST',
    body: { customer_name: '王总', phone: '13700000001', content: '想咨询财税' },
  })
  assert.equal(noCap.res.status, 400)

  const cap = await freshCaptcha()
  const { res, data } = await call('/api/inquiries', {
    method: 'POST',
    body: {
      customer_name: '王总', phone: '13700000001',
      need_type: '财税管理咨询', company_size: '11-50人', contact_time: '工作日下午',
      content: '想咨询财税', note: '备注一', consultantId: 1,
      captchaId: cap.id, captchaCode: cap.code,
    },
  })
  assert.equal(res.status, 201)
  const row = sqlite.prepare('SELECT * FROM inquiries WHERE id = ?').get(data.data.id)
  assert.equal(row.status, 'pending')
  assert.equal(row.consultant_id, 1)
  assert.equal(row.customer_name, '王总')
  assert.equal(row.need_type, '财税管理咨询')
  assert.equal(row.company_size, '11-50人')
  assert.equal(row.contact_time, '工作日下午')
  assert.equal(row.content, '想咨询财税')
  assert.equal(row.note, '备注一')
  assert.equal(row.ip, '203.0.113.9')
  assert.equal(row.user_id, null)
  assert.equal(sentEmails.length, 1)
  assert.equal(sentEmails[0].to, 'notify@example.com')
})

await check('登录用户提交咨询免验证码', async () => {
  const { res, data } = await call('/api/inquiries', {
    method: 'POST',
    cookie: userCookie,
    body: { customer_name: '新用户', phone: '13800000001', need_type: '财税管理咨询', content: '登录后咨询' },
  })
  assert.equal(res.status, 201)
  const row = sqlite.prepare('SELECT customer_name, need_type, content, user_id FROM inquiries WHERE id = ?').get(data.data.id)
  assert.equal(row.customer_name, '新用户')
  assert.equal(row.content, '登录后咨询')
  assert.ok(row.user_id > 0) // 登录用户 id 落 user_id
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
  // 只改 password_hash，salt 保留
  assert.equal(sqlite.prepare("SELECT salt FROM admins WHERE username = 'boss'").get().salt, 'legacy-salt')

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

await check('管理员：咨询列表/改状态、用户列表、重置旧用户密码、日志', async () => {
  const list = await call('/api/admin/inquiries', { cookie: adminCookie })
  assert.equal(list.data.data.inquiries.length, 4)

  const first = list.data.data.inquiries[0]
  assert.ok('customer_name' in first && 'need_type' in first && 'content' in first)
  const updated = await call(`/api/admin/inquiries/${first.id}`, {
    method: 'PATCH', cookie: adminCookie,
    body: { status: 'done', note: '已成交', deal_price: 8000, deal_cost: 5000 },
  })
  assert.equal(updated.res.status, 200)
  const doneRow = sqlite.prepare('SELECT status, note, deal_price, deal_cost, done_at, updated_at FROM inquiries WHERE id = ?').get(first.id)
  assert.equal(doneRow.status, 'done')
  assert.equal(doneRow.deal_price, 8000)
  assert.equal(doneRow.deal_cost, 5000)
  assert.ok(doneRow.done_at)
  assert.ok(doneRow.updated_at)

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
    body: { name: '李顾问', title: '管理顾问', fields: '企业管理', intro: '简介', price: 5000, costPrice: 3000, contact: 'secret', published: 1, sort: 2 },
  })
  assert.equal(created.res.status, 201)
  const id = created.data.data.id

  const updated = await call(`/api/admin/consultants/${id}`, {
    method: 'PATCH', cookie: adminCookie, body: { published: 0 },
  })
  assert.equal(updated.res.status, 200)

  const pub = await call('/api/consultants')
  assert.equal(pub.data.data.consultants.some((c) => c.id === id), false)

  const deleted = await call(`/api/admin/consultants/${id}`, { method: 'DELETE', cookie: adminCookie })
  assert.equal(deleted.res.status, 200)
})

await check('管理员删除用户：咨询 user_id 置空保留记录，用户无法登录', async () => {
  const users = await call('/api/admin/users', { cookie: adminCookie })
  const target = users.data.data.users.find((u) => u.phone === '13800000001')
  const before = sqlite.prepare('SELECT COUNT(*) AS c FROM inquiries WHERE user_id = ?').get(target.id)
  assert.ok(before.c >= 1)
  const deleted = await call(`/api/admin/users/${target.id}`, { method: 'DELETE', cookie: adminCookie })
  assert.equal(deleted.res.status, 200)
  const after = sqlite.prepare('SELECT COUNT(*) AS c FROM inquiries WHERE user_id = ?').get(target.id)
  assert.equal(after.c, 0)
  assert.ok(sqlite.prepare('SELECT COUNT(*) AS c FROM inquiries').get().c >= 4)
  const cap = await freshCaptcha()
  const { res } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: '13800000001', password: 'password123', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 401)
})

await check('跨站写请求被拒；未知接口 404；非 API 走静态资产', async () => {
  const cross = await call('/api/inquiries', {
    method: 'POST',
    headers: { Origin: 'https://evil.example.com' },
    body: { customer_name: 'x', phone: '13700000001', content: 'x' },
  })
  assert.equal(cross.res.status, 403)

  const notFound = await call('/api/nope')
  assert.equal(notFound.res.status, 404)

  const page = await worker.fetch(new Request(BASE + '/consultants'), env)
  assert.equal(await page.text(), 'static')
})

await check('禁用用户登录被拒（403 USER_DISABLED）', async () => {
  sqlite.prepare("UPDATE users SET disabled = 1 WHERE phone = '13900000001'").run()
  const cap = await freshCaptcha()
  const { res, data } = await call('/api/auth/login', {
    method: 'POST',
    body: { account: '13900000001', password: 'reset-password-1', captchaId: cap.id, captchaCode: cap.code },
  })
  assert.equal(res.status, 403)
  assert.equal(data.error.code, 'USER_DISABLED')
})

await check('admins 为空时 setup 新建管理员并填 salt', async () => {
  sqlite.prepare('DELETE FROM admins').run()
  const created = await call('/api/setup', {
    method: 'POST',
    body: { setupKey: 'test-setup-key', username: 'root', password: 'root-password-1' },
  })
  assert.equal(created.res.status, 201)
  const row = sqlite.prepare("SELECT salt FROM admins WHERE username = 'root'").get()
  assert.ok(row.salt && row.salt.length >= 16)
})

console.log(`\n全部 ${passed} 组测试通过`)
