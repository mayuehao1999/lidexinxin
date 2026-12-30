<script setup>
import { onMounted, ref } from 'vue'
import { api } from '../api'
import PageBanner from '../components/PageBanner.vue'
import CtaBand from '../components/CtaBand.vue'

// 预渲染输出页面骨架与介绍文案（供搜索引擎抓取），
// 咨询师名单在客户端从 /api/consultants 拉取。
const state = ref('loading') // loading | ready | error
const consultants = ref([])
const error = ref('')

onMounted(async () => {
  try {
    const data = await api('/consultants')
    consultants.value = data.consultants
    state.value = 'ready'
  } catch (e) {
    error.value = e.message
    state.value = 'error'
  }
})
</script>

<template>
  <div>
    <PageBanner
      eyebrow="Consultants" title="咨询师"
      desc="励德树信咨询师团队，覆盖企业管理、财税管理、税务、资产评估与数字化应用等方向，为企业提供一对一专业咨询。"
      :crumbs="[{ label: '咨询师' }]"
    />

    <section class="section">
      <div class="container">
        <p class="intro">
          我们的咨询师立足云南、服务本地企业，坚持以德立身、以信立业。无论您是想梳理管理体系、
          看清财务数据，还是处理税务与资产方面的专业问题，都可以先预约一次沟通，
          我们会根据您的需求安排合适的咨询师对接。
        </p>

        <p v-if="state === 'loading'" class="state">咨询师名单加载中…</p>
        <p v-else-if="state === 'error'" class="state err">
          咨询师名单暂时无法加载（{{ error }}），您可以直接通过
          <RouterLink to="/contact">联系我们</RouterLink> 预约咨询。
        </p>
        <p v-else-if="!consultants.length" class="state">
          咨询师名单更新中，欢迎通过 <RouterLink to="/contact">联系我们</RouterLink> 预约咨询。
        </p>

        <div v-else class="grid grid-3">
          <article v-for="c in consultants" :key="c.id" class="card">
            <img v-if="c.avatar" :src="c.avatar" :alt="`${c.name}头像`" class="avatar" />
            <div v-else class="avatar fallback">{{ c.name?.slice(0, 1) }}</div>
            <h3>{{ c.name }}</h3>
            <p v-if="c.title" class="title">{{ c.title }}</p>
            <p v-if="c.fields" class="fields">{{ c.fields }}</p>
            <p v-if="c.intro" class="bio">{{ c.intro }}</p>
            <p v-if="c.price != null" class="price">咨询价格：¥{{ Number(c.price).toLocaleString('zh-CN') }}</p>
            <RouterLink
              class="btn btn-line"
              :to="{ path: '/contact', query: { consultant: c.id } }"
            >
              预约该咨询师
            </RouterLink>
          </article>
        </div>
      </div>
    </section>

    <CtaBand />
  </div>
</template>

<style scoped>
.intro { max-width: 820px; color: #475569; font-size: 16.5px; margin-bottom: 48px; }
.state { color: var(--muted); padding: 32px 0; }
.state a { color: var(--gold-dark); font-weight: 600; }
.state.err { color: #b91c1c; }
.card {
  padding: 36px 30px; border: 1px solid var(--line); border-radius: var(--radius);
  background: #fff; text-align: center; transition: all 0.3s;
  display: flex; flex-direction: column; align-items: center;
}
.card:hover { box-shadow: var(--shadow-md); transform: translateY(-5px); border-color: var(--gold); }
.avatar { width: 96px; height: 96px; border-radius: 50%; object-fit: cover; margin-bottom: 18px; }
.avatar.fallback {
  display: grid; place-items: center; background: var(--gold-soft); color: var(--gold-dark);
  font-size: 36px; font-weight: 700;
}
.card h3 { color: var(--navy-800); font-size: 20px; }
.title { color: var(--gold-dark); font-weight: 600; font-size: 14.5px; margin-top: 4px; }
.fields { color: var(--muted); font-size: 14.5px; margin-top: 10px; }
.bio { color: #475569; font-size: 15px; margin-top: 12px; text-align: left; }
.price { color: var(--gold-dark); font-weight: 700; font-size: 15px; margin-top: 14px; }
.card .btn { margin-top: auto; padding-top: 10px; padding-bottom: 10px; margin-top: 22px; font-size: 14px; }
</style>
