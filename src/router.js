import { createRouter } from 'vue-router'
import { getSeo, updateDocumentHead } from './seo'

export const routes = [
  { path: '/', component: () => import('./views/Home.vue') },
  { path: '/about', component: () => import('./views/About.vue') },
  { path: '/services', component: () => import('./views/Services.vue') },
  { path: '/services/:id', component: () => import('./views/ServiceDetail.vue') },
  { path: '/insights', component: () => import('./views/Insights.vue') },
  { path: '/insights/:id', component: () => import('./views/InsightDetail.vue') },
  { path: '/consultants', component: () => import('./views/Consultants.vue') },
  { path: '/contact', component: () => import('./views/Contact.vue') },
  { path: '/login', component: () => import('./views/Login.vue') },
  { path: '/admin', component: () => import('./views/Admin.vue') },
  { path: '/:pathMatch(.*)*', component: () => import('./views/NotFound.vue') },
]

export function createSiteRouter(history) {
  const router = createRouter({
    history,
    routes,
    scrollBehavior(to, from, saved) {
      if (saved) return saved
      if (to.hash) return { el: to.hash, top: 90, behavior: 'smooth' }
      return { top: 0 }
    },
  })

  // title / description / canonical 统一由 src/seo.js 提供，
  // 预渲染时已写进 HTML，这里负责客户端路由切换时同步更新。
  router.afterEach((to) => {
    updateDocumentHead(getSeo(to.path))
  })

  return router
}
