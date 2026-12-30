# 励德树信官网

励德树信（昆明）企业管理咨询有限公司官网，Vue 3 + vue-router + Vite，
部署在 Cloudflare Workers 静态资产，GitHub Pages 为镜像站。

## 开发与构建

```bash
npm ci
npm run dev      # 本地开发
npm run build    # 生产构建：client build + SSR build + 预渲染
npm run preview  # 预览构建产物
```

`npm run build` 会把全部路由预渲染为静态 HTML（`scripts/prerender.mjs`），
搜索引擎无需执行 JS 即可抓到正文；同时自动生成 `dist/robots.txt` 与
`dist/sitemap.xml`（文章 lastmod 取发布日期）。新增服务/文章只需改
`src/data/site.js`，预渲染与 sitemap 会自动包含。

## SEO 配置

- 正式域名只在 `src/seo.js` 的 `SITE_URL` 配置一处，canonical、OG、
  结构化数据、sitemap、robots 全部由此生成。换域名时构建前设置环境变量
  `VITE_SITE_URL=https://新域名`，或直接改默认值。
- 每页 title / description / canonical / JSON-LD 由 `src/seo.js` 的
  `getSeo()` 统一提供，预渲染时写进 HTML，客户端路由切换时同步更新。
- `wrangler.toml` 已关闭 workers.dev 生产/预览地址，只通过自定义域名访问；
  未知路径返回真 404（`not_found_handling = "404-page"`）。
- GitHub Pages 镜像构建注入 `VITE_BASE=/lidexinxin/`，canonical 仍指向
  正式域名，避免重复收录。

## 部署

Cloudflare：正式站已连接 Workers Builds 自动部署，推送到 main 分支后
自动执行 `npm run build` 并部署（自定义域名在 Cloudflare 控制台绑定到
Worker）。部署后向 Google Search Console、
Bing Webmaster 重新提交 sitemap，并用 IndexNow 推送更新的 URL。
