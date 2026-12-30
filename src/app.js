import { createApp, createSSRApp } from 'vue'
import App from './App.vue'
import { createSiteRouter } from './router'
import reveal from './directives/reveal'
import './style.css'

// 客户端与预渲染共用同一个 app 工厂，保证两边渲染结果一致。
export function createSiteApp(history, { ssr = false } = {}) {
  const app = ssr ? createSSRApp(App) : createApp(App)
  const router = createSiteRouter(history)
  app.use(router)
  app.directive('reveal', reveal)
  return { app, router }
}
