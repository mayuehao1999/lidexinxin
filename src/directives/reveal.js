const io =
  typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(
        (entries) => {
          entries.forEach((e) => {
            if (e.isIntersecting) {
              e.target.classList.add('is-visible')
              io.unobserve(e.target)
            }
          })
        },
        { threshold: 0.12 }
      )
    : null

export default {
  // 预渲染时不输出任何属性，内容默认可见；动画只在客户端 JS 接管后生效，
  // 这样搜索引擎和无 JS 环境都能直接看到正文。
  getSSRProps() {
    return {}
  },
  mounted(el, binding) {
    el.classList.add('reveal')
    if (binding.value) el.style.transitionDelay = `${binding.value}ms`
    io ? io.observe(el) : el.classList.add('is-visible')
  },
  unmounted(el) {
    io && io.unobserve(el)
  },
}