import { renderToString } from 'vue/server-renderer'
import { createMemoryHistory } from 'vue-router'
import { createSiteApp } from './app'
import { getSeo } from './seo'

export { SITE_URL, getNoindexRoutes, getPrerenderRoutes, renderHeadTags } from './seo'

// 构建时预渲染入口：scripts/prerender.mjs 对每个路由调用 render()，
// 把完整 HTML 写进 dist，搜索引擎无需执行 JS 就能抓到正文。
export async function render(url) {
  const { app, router } = createSiteApp(createMemoryHistory(), { ssr: true })
  await router.push(url)
  await router.isReady()
  const html = await renderToString(app)
  return { html, seo: getSeo(router.currentRoute.value.path) }
}
