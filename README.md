# 励德树信官网

励德树信（昆明）企业管理咨询有限公司官网，Vue 3 + vue-router + Vite，
部署在 Cloudflare Workers（静态资产 + Worker 后端 + D1 数据库），
GitHub Pages 为镜像站（只有静态页，无后端，相关功能会降级提示）。

## 架构

- 公开页面构建时预渲染为静态 HTML（SEO），由 Workers 静态资产直接返回。
- `/api/*` 由 `src/worker.js` 处理（`wrangler.toml` 中 `run_worker_first`），
  数据存 D1 数据库 `lidexinxin-db`，邮件通知走 `SEND_EMAIL` 绑定。
- 旧版后端源码丢失，现后端按旧版 D1 表结构重做：
  `admins / users / consultants / inquiries / images / captchas / login_fails / logs`。
- 会话：HMAC-SHA256 签名 token 放在 httpOnly cookie（`ldsx_token`，7 天），
  密钥为 Secret `TOKEN_SECRET`；前端同源 fetch 自动携带。
- 密码：PBKDF2-SHA256（100000 次迭代，Workers 上限），
  存储格式 `pbkdf2$sha256$迭代$salt$hash`，自带算法标记。
- `status` 约定：`1`=正常/展示，`0`=禁用/隐藏（兼容旧文本值 active 等）。
- 咨询状态：`pending` 待处理 / `contacted` 已联系 / `done` 已完成 / `closed` 已关闭。

### 页面

| 路径 | 说明 | SEO |
| --- | --- | --- |
| `/`、`/about`、`/services/*`、`/insights/*`、`/contact` | 公开页 | 预渲染，进 sitemap |
| `/consultants` | 咨询师（预渲染骨架 + 客户端拉接口） | 预渲染，进 sitemap |
| `/login` | 登录 / 注册（图形验证码） | 预渲染直达，noindex |
| `/admin` | 管理后台（咨询/咨询师/用户/日志） | 预渲染直达，noindex |

### 接口清单

统一响应：成功 `{ ok: true, data }`，失败 `{ ok: false, error: { code, message } }`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/consultants` | 公开咨询师列表（不含电话/邮箱/微信/二维码） |
| GET | `/api/images/:id` | 图片（images 表，带缓存头） |
| GET | `/api/captcha` | 图形验证码（SVG，一次性，5 分钟过期） |
| POST | `/api/auth/register` | 注册（手机号唯一 + 验证码） |
| POST | `/api/auth/login` | 登录（用户手机号或管理员用户名 + 验证码，失败锁定） |
| POST | `/api/auth/logout` | 退出登录 |
| GET | `/api/me` | 当前登录用户（未登录返回 `user: null`） |
| POST | `/api/inquiries` | 提交咨询（匿名需验证码，登录免验；邮件通知尽力而为） |
| POST | `/api/setup` | 管理员初始化/重置（见下方安全说明） |
| GET | `/api/admin/inquiries` | 咨询记录列表（管理员） |
| PATCH | `/api/admin/inquiries/:id` | 改咨询状态/备注（管理员） |
| GET/POST | `/api/admin/consultants` | 咨询师列表/新增（管理员） |
| PATCH/DELETE | `/api/admin/consultants/:id` | 咨询师修改/删除（管理员） |
| GET | `/api/admin/users` | 用户列表（管理员，不含密码哈希） |
| PATCH | `/api/admin/users/:id` | 启用/禁用用户（管理员） |
| POST | `/api/admin/users/:id/reset-password` | 重置用户密码（管理员） |
| GET | `/api/admin/logs` | 操作日志（管理员） |

## 旧账号密码说明

旧版 `password_hash` 算法未知，旧账号（管理员与已注册用户）用旧密码登录会
收到明确提示「系统已升级，旧密码无法验证，请联系管理员重置密码后再登录」，
不会假装兼容。处理路径：

- 管理员：凭 Secret `SETUP_KEY` 调 `POST /api/setup`
  （`{ setupKey, username, password }` 或请求头 `X-Setup-Key`）重置密码。
  `admins` 为空时该接口创建首个管理员；非空时只能重置已有管理员，
  不能新增。**`SETUP_KEY` 等同管理员最高权限，必须足够长且保密**；
  失败尝试会按 IP 锁定。
- 普通用户：管理员在 `/admin` 用户页点「重置密码」设置新密码后告知用户。

## 开发与构建

```bash
npm ci
npm run dev      # 本地开发（无后端，接口相关功能降级提示）
npm run build    # 生产构建：client build + SSR build + 预渲染
npm run preview  # 预览构建产物
npm test         # 后端 mock 测试（node:sqlite 模拟 D1，Node >= 22.5）
```

`npm run build` 会把公开路由预渲染为静态 HTML 并写入 sitemap（共 18 条），
`/login`、`/admin` 预渲染为 noindex 直达页；同时自动生成 `dist/robots.txt`
（Disallow `/login`、`/admin`、`/api/`）与 `dist/sitemap.xml`。
新增服务/文章只需改 `src/data/site.js`，预渲染与 sitemap 会自动包含。

## SEO 配置

- 正式域名只在 `src/seo.js` 的 `SITE_URL` 配置一处，canonical、OG、
  结构化数据、sitemap、robots 全部由此生成。换域名时构建前设置环境变量
  `VITE_SITE_URL=https://新域名`，或直接改默认值。
- 每页 title / description / canonical / JSON-LD 由 `src/seo.js` 的
  `getSeo()` 统一提供，预渲染时写进 HTML，客户端路由切换时同步更新。
- `wrangler.toml` 已关闭 workers.dev 生产/预览地址，只通过自定义域名访问；
  未知路径返回真 404（`not_found_handling = "404-page"`）。
- GitHub Pages 镜像构建注入 `VITE_BASE=/lidexinxin/`，canonical 仍指向
  正式域名，避免重复收录；镜像无后端，咨询师/登录/咨询提交会降级提示。

## 部署前检查

正式站连接了 Workers Builds 自动部署（推送 main 后自动 `npm run build` 并
部署），但合并期间构建触发已被禁用。部署新版前逐项确认：

1. **Secret 仍在**：Cloudflare 控制台确认 Worker 的 `SETUP_KEY`、
   `TOKEN_SECRET` 两个 Secret 存在（回滚后是否保留未确认）。
   缺 `TOKEN_SECRET` 时登录/注册会报错；缺 `SETUP_KEY` 时无法重置管理员。
2. **邮件通知（可选）**：设置变量 `NOTIFY_EMAIL`（收件人）后新咨询会发邮件；
   发件人默认 `noreply@ldsx.de5.net`，可用 `NOTIFY_FROM` 改。
   域名需已启用 Email Routing、收件地址需已验证，否则发送失败会被忽略，
   咨询记录仍正常入库。
3. **关闭「禁用构建」开关**：在 Workers Builds 设置里关掉禁用开关，
   再推送 main 触发构建部署。`wrangler.toml` 已写回 ASSETS / DB /
   SEND_EMAIL 绑定，本次部署不会再移除绑定。
4. **部署后验证**：首页导航含咨询师/登录；`/consultants` 名单加载；
   用 `SETUP_KEY` 重置管理员密码后登录 `/admin`；提交一条测试咨询；
   `robots.txt` 有 Sitemap 行、`sitemap.xml` 18 条。
5. **提交收录**：Google Search Console、Bing Webmaster 重新提交 sitemap，
   并用 IndexNow 推送更新的 URL。

<!-- 部署触发：重做版合并上线 -->
