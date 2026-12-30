import { createWebHistory } from 'vue-router'
import { createSiteApp } from './app'

// 生产构建的页面已预渲染，客户端用 hydration 接管；
// dev 环境下 #app 为空，走普通挂载。
const container = document.querySelector('#app')
const prerendered = Boolean(container?.hasChildNodes())

const { app, router } = createSiteApp(createWebHistory(import.meta.env.BASE_URL), {
  ssr: prerendered,
})

router.isReady().then(() => {
  app.mount('#app', prerendered)
})
