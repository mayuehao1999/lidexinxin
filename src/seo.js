import { articles, company, services } from './data/site'

// 站点正式域名只在这里配置一处：换域名时改 VITE_SITE_URL 环境变量，
// 或把下面的默认值换成新域名，canonical / sitemap / robots 会一起更新。
export const SITE_URL = (
  import.meta.env?.VITE_SITE_URL || 'https://ldsx.de5.net'
).replace(/\/+$/, '')

const DEFAULT_DESCRIPTION =
  '励德树信立足云南昆明，提供企业管理咨询、财税管理咨询、税务咨询、资产评估咨询、医疗行业财税管理及人工智能与大数据应用等专业服务。'

const organization = {
  '@type': 'ProfessionalService',
  '@id': `${SITE_URL}/#organization`,
  name: company.full,
  alternateName: company.short,
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/favicon.png`,
  slogan: company.slogan,
  telephone: company.phone.replace(/（.*?）/g, ''),
  email: company.email,
  address: {
    '@type': 'PostalAddress',
    addressCountry: 'CN',
    addressRegion: '云南省',
    addressLocality: '昆明市',
    streetAddress: company.address.replace(/^云南省昆明市/, ''),
  },
  areaServed: '云南省',
  openingHours: 'Mo-Fr 09:00-18:00',
}

function graph(extra = []) {
  return {
    '@context': 'https://schema.org',
    '@graph': [organization, ...extra],
  }
}

const staticSeo = {
  '/': {
    title: '励德树信 | 昆明企业管理咨询·财税管理咨询',
    description: DEFAULT_DESCRIPTION,
    jsonLd: graph([
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        name: company.short,
        url: `${SITE_URL}/`,
        publisher: { '@id': `${SITE_URL}/#organization` },
        inLanguage: 'zh-CN',
      },
    ]),
  },
  '/about': {
    title: '关于我们 | 励德树信',
    description:
      '励德树信（昆明）企业管理咨询有限公司立足云南昆明，以德立身、以信立业，为企业提供管理、财税、税务、资产评估及人工智能与大数据应用咨询服务。',
    jsonLd: graph(),
  },
  '/services': {
    title: '服务领域 | 励德树信',
    description:
      '励德树信六大服务方向：企业管理咨询、财税管理咨询、税务咨询服务、资产评估咨询、人工智能应用咨询、大数据与互联网数据服务。',
    jsonLd: graph(),
  },
  '/insights': {
    title: '财税管理咨询文章 | 励德树信',
    description:
      '励德树信财税管理咨询文章：小微企业管理升级、创业公司财务管理、医院与民营医疗机构财税合规、AI 应用与数据驱动经营。',
    jsonLd: graph(),
  },
  '/consultants': {
    title: '咨询师 | 励德树信',
    description:
      '励德树信咨询师团队：覆盖企业管理咨询、财税管理咨询、税务咨询、资产评估咨询及人工智能与大数据应用，立足昆明一对一服务企业。',
    jsonLd: graph(),
  },
  '/contact': {
    title: '联系我们 | 励德树信',
    description: `联系励德树信（昆明）企业管理咨询有限公司：${company.address}，电话 ${company.phone}，邮箱 ${company.email}。`,
    jsonLd: graph(),
  },
}

export function getSeo(path) {
  const cleanPath = path === '/' ? '/' : path.replace(/\/+$/, '')

  if (cleanPath === '/login' || cleanPath === '/admin') {
    return {
      title: cleanPath === '/login' ? '登录 / 注册 | 励德树信' : '管理后台 | 励德树信',
      description: '励德树信官网账号页面。',
      path: cleanPath,
      canonical: `${SITE_URL}${cleanPath}`,
      type: 'website',
      noindex: true,
      jsonLd: null,
    }
  }

  if (staticSeo[cleanPath]) {
    return {
      ...staticSeo[cleanPath],
      path: cleanPath,
      canonical: `${SITE_URL}${cleanPath === '/' ? '/' : cleanPath}`,
      type: 'website',
    }
  }

  const serviceMatch = cleanPath.match(/^\/services\/([^/]+)$/)
  if (serviceMatch) {
    const svc = services.find((s) => s.id === serviceMatch[1])
    if (svc) {
      return {
        title: `${svc.title} | 励德树信`,
        description: svc.short,
        path: cleanPath,
        canonical: `${SITE_URL}${cleanPath}`,
        type: 'website',
        jsonLd: graph([
          {
            '@type': 'Service',
            name: svc.title,
            description: svc.short,
            provider: { '@id': `${SITE_URL}/#organization` },
            areaServed: '云南省',
            url: `${SITE_URL}${cleanPath}`,
          },
          {
            '@type': 'FAQPage',
            mainEntity: svc.faqs.map((f) => ({
              '@type': 'Question',
              name: f.q,
              acceptedAnswer: { '@type': 'Answer', text: f.a },
            })),
          },
        ]),
      }
    }
  }

  const articleMatch = cleanPath.match(/^\/insights\/([^/]+)$/)
  if (articleMatch) {
    const art = articles.find((a) => a.id === articleMatch[1])
    if (art) {
      return {
        title: `${art.title} | 励德树信`,
        description: art.summary,
        path: cleanPath,
        canonical: `${SITE_URL}${cleanPath}`,
        type: 'article',
        jsonLd: graph([
          {
            '@type': 'Article',
            headline: art.title,
            description: art.summary,
            datePublished: art.date,
            dateModified: art.date,
            inLanguage: 'zh-CN',
            author: { '@id': `${SITE_URL}/#organization` },
            publisher: { '@id': `${SITE_URL}/#organization` },
            mainEntityOfPage: `${SITE_URL}${cleanPath}`,
          },
        ]),
      }
    }
  }

  return {
    title: '页面未找到 | 励德树信',
    description: '您访问的页面不存在或已被移动，请返回首页继续浏览。',
    path: cleanPath,
    canonical: `${SITE_URL}${cleanPath}`,
    type: 'website',
    noindex: true,
    jsonLd: graph(),
  }
}

// 需要预渲染并写入 sitemap 的全部正式页面。
// lastmod 只用真实日期：文章用发布日期，列表页/首页用最新文章日期，其余不写。
export function getPrerenderRoutes() {
  const latestArticleDate = articles
    .map((a) => a.date)
    .sort()
    .at(-1)

  return [
    { path: '/', lastmod: latestArticleDate, changefreq: 'weekly', priority: '1.0' },
    { path: '/about', changefreq: 'monthly', priority: '0.8' },
    { path: '/services', changefreq: 'weekly', priority: '0.9' },
    ...services.map((s) => ({
      path: `/services/${s.id}`,
      changefreq: 'monthly',
      priority: '0.7',
    })),
    { path: '/insights', lastmod: latestArticleDate, changefreq: 'weekly', priority: '0.8' },
    ...articles.map((a) => ({
      path: `/insights/${a.id}`,
      lastmod: a.date,
      changefreq: 'monthly',
      priority: '0.6',
    })),
    { path: '/consultants', changefreq: 'monthly', priority: '0.8' },
    { path: '/contact', changefreq: 'monthly', priority: '0.8' },
  ]
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

// 预渲染时注入 <head> 的标签（title / description 由模板占位替换）。
export function renderHeadTags(seo) {
  const image = `${SITE_URL}/favicon.png`
  const tags = [
    `<link rel="canonical" href="${escapeHtml(seo.canonical)}" />`,
    `<meta property="og:type" content="${escapeHtml(seo.type)}" />`,
    `<meta property="og:site_name" content="${escapeHtml(company.short)}" />`,
    `<meta property="og:title" content="${escapeHtml(seo.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(seo.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(seo.canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:locale" content="zh_CN" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${escapeHtml(seo.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(seo.description)}" />`,
  ]
  if (seo.noindex) {
    tags.push('<meta name="robots" content="noindex, follow" />')
  }
  if (seo.jsonLd) {
    // 防止内容里出现 </script> 提前闭合标签
    const json = JSON.stringify(seo.jsonLd).replaceAll('<', '\\u003c')
    tags.push(`<script type="application/ld+json">${json}</script>`)
  }
  return tags.join('\n    ')
}

// 客户端路由切换时同步更新 head，与预渲染注入的标签保持一致。
export function updateDocumentHead(seo) {
  if (typeof document === 'undefined') return
  document.title = seo.title

  const setMeta = (selector, attr, value) => {
    let el = document.head.querySelector(selector)
    if (!el) {
      el = document.createElement('meta')
      const [name, val] = attr
      el.setAttribute(name, val)
      document.head.appendChild(el)
    }
    el.setAttribute('content', value)
  }

  setMeta('meta[name="description"]', ['name', 'description'], seo.description)
  setMeta('meta[property="og:title"]', ['property', 'og:title'], seo.title)
  setMeta('meta[property="og:description"]', ['property', 'og:description'], seo.description)
  setMeta('meta[property="og:url"]', ['property', 'og:url'], seo.canonical)
  setMeta('meta[property="og:type"]', ['property', 'og:type'], seo.type)

  let canonical = document.head.querySelector('link[rel="canonical"]')
  if (!canonical) {
    canonical = document.createElement('link')
    canonical.setAttribute('rel', 'canonical')
    document.head.appendChild(canonical)
  }
  canonical.setAttribute('href', seo.canonical)

  const robots = document.head.querySelector('meta[name="robots"]')
  if (seo.noindex) {
    setMeta('meta[name="robots"]', ['name', 'robots'], 'noindex, follow')
  } else if (robots) {
    robots.remove()
  }
}

// 需要预渲染成静态 HTML 直达、但不进 sitemap 且 noindex 的页面。
export function getNoindexRoutes() {
  return ['/login', '/admin']
}
