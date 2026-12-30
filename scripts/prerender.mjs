// 构建后预渲染：把每个路由渲染成完整静态 HTML，并生成 robots.txt / sitemap.xml。
// 由 `npm run build` 在 client build + ssr build 之后调用，见 package.json。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SITE_URL, getNoindexRoutes, getPrerenderRoutes, render, renderHeadTags } from '../dist-ssr/entry-server.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function buildPage(template, html, seo) {
  let page = template
  page = page.replace(/<title>.*?<\/title>/, `<title>${escapeHtml(seo.title)}</title>`)
  page = page.replace(
    /<meta name="description" content=".*?" \/>/,
    `<meta name="description" content="${escapeHtml(seo.description)}" />`,
  )
  page = page.replace('</head>', `    ${renderHeadTags(seo)}\n  </head>`)
  if (!page.includes('<div id="app"></div>')) {
    throw new Error('dist/index.html 中找不到 <div id="app"></div> 占位，预渲染中止')
  }
  page = page.replace('<div id="app"></div>', `<div id="app">${html}</div>`)
  return page
}

const template = await readFile(join(dist, 'index.html'), 'utf-8')
const routes = getPrerenderRoutes()

for (const route of routes) {
  const { html, seo } = await render(route.path)
  const page = buildPage(template, html, seo)
  // 扁平文件结构：/about -> dist/about.html，与 sitemap 里的无尾斜杠 URL 对应，
  // Cloudflare Workers 静态资产 auto-trailing-slash 会直接以 200 返回。
  const file =
    route.path === '/' ? join(dist, 'index.html') : join(dist, `${route.path.slice(1)}.html`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, page)
  console.log(`prerendered ${route.path} -> ${file.slice(root.length + 1)}`)
}

// noindex 页（/login、/admin）：预渲染成静态 HTML 以便直达，
// 但不进 sitemap，head 里带 noindex。
for (const path of getNoindexRoutes()) {
  const { html, seo } = await render(path)
  const file = join(dist, `${path.slice(1)}.html`)
  await writeFile(file, buildPage(template, html, seo))
  console.log(`prerendered ${path} (noindex) -> ${file.slice(root.length + 1)}`)
}

// 真 404 页：wrangler.toml 的 not_found_handling = "404-page" 会以 404 状态码返回它。
{
  const { html, seo } = await render('/404')
  await writeFile(join(dist, '404.html'), buildPage(template, html, seo))
  console.log('prerendered /404 -> dist/404.html')
}

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes
  .map((r) => {
    const loc = `${SITE_URL}${r.path === '/' ? '/' : r.path}`
    const lastmod = r.lastmod ? `<lastmod>${r.lastmod}</lastmod>` : ''
    return `  <url><loc>${loc}</loc>${lastmod}<changefreq>${r.changefreq}</changefreq><priority>${r.priority}</priority></url>`
  })
  .join('\n')}
</urlset>
`
await writeFile(join(dist, 'sitemap.xml'), sitemap)

const robots = `User-agent: *
Allow: /
Disallow: /login
Disallow: /admin
Disallow: /api/

Sitemap: ${SITE_URL}/sitemap.xml
`
await writeFile(join(dist, 'robots.txt'), robots)

console.log(`generated dist/sitemap.xml (${routes.length} urls) and dist/robots.txt for ${SITE_URL}`)
