import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// 正式站部署在域名根路径，base 默认为 '/'；
// GitHub Pages 镜像部署在 /lidexinxin/ 子路径，由 workflow 注入 VITE_BASE。
// canonical 始终指向正式域名（见 src/seo.js 的 SITE_URL），镜像不会分散权重。
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [vue()],
  build: {
    // 预渲染页面在 JS 执行前就要有完整样式，CSS 不再按路由拆分，
    // 全部打进 index.html 引用的单个样式文件（总量不大）。
    cssCodeSplit: false,
  },
})
