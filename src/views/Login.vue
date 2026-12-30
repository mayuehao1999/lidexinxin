<script setup>
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api'
import { currentUser } from '../auth'
import CaptchaField from '../components/CaptchaField.vue'
import PageBanner from '../components/PageBanner.vue'

const route = useRoute()
const router = useRouter()
const tab = ref(route.query.tab === 'register' ? 'register' : 'login')
const status = ref('idle') // idle | sending
const error = ref('')
const captchaRef = ref(null)

const loginForm = reactive({ account: '', password: '', captchaId: '', captchaCode: '' })
const registerForm = reactive({
  phone: '', password: '', name: '', company: '', position: '', email: '',
  captchaId: '', captchaCode: '',
})

function switchTab(next) {
  tab.value = next
  error.value = ''
  captchaRef.value?.refresh()
}

async function afterAuth(user) {
  currentUser.value = user
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : ''
  if (redirect.startsWith('/') && !redirect.startsWith('//')) router.push(redirect)
  else router.push(user.role === 'admin' ? '/admin' : '/')
}

async function submitLogin() {
  status.value = 'sending'
  error.value = ''
  try {
    const data = await api('/auth/login', { method: 'POST', body: { ...loginForm } })
    await afterAuth(data.user)
  } catch (e) {
    error.value = e.message
    captchaRef.value?.refresh()
  } finally {
    status.value = 'idle'
  }
}

async function submitRegister() {
  status.value = 'sending'
  error.value = ''
  try {
    const data = await api('/auth/register', { method: 'POST', body: { ...registerForm } })
    await afterAuth(data.user)
  } catch (e) {
    error.value = e.message
    captchaRef.value?.refresh()
  } finally {
    status.value = 'idle'
  }
}
</script>

<template>
  <div>
    <PageBanner
      eyebrow="Account" title="登录 / 注册"
      desc="登录后提交咨询可免验证码，并便于我们跟进您的需求。"
      :crumbs="[{ label: '登录 / 注册' }]"
    />

    <section class="section">
      <div class="container">
        <div class="box">
          <div class="tabs">
            <button :class="{ active: tab === 'login' }" @click="switchTab('login')">登录</button>
            <button :class="{ active: tab === 'register' }" @click="switchTab('register')">注册</button>
          </div>

          <form v-if="tab === 'login'" class="form" @submit.prevent="submitLogin">
            <label>手机号 / 管理员账号
              <input v-model="loginForm.account" required autocomplete="username" placeholder="请输入手机号" />
            </label>
            <label>密码
              <input v-model="loginForm.password" required type="password" autocomplete="current-password" placeholder="请输入密码" />
            </label>
            <CaptchaField
              ref="captchaRef"
              v-model="loginForm.captchaCode"
              @update:captcha-id="loginForm.captchaId = $event"
            />
            <button class="btn btn-gold" type="submit" :disabled="status === 'sending'">
              {{ status === 'sending' ? '登录中…' : '登录' }}
            </button>
          </form>

          <form v-else class="form" @submit.prevent="submitRegister">
            <label>手机号 *
              <input v-model="registerForm.phone" required type="tel" autocomplete="tel" placeholder="11 位手机号" />
            </label>
            <label>密码 *（至少 8 位）
              <input v-model="registerForm.password" required type="password" autocomplete="new-password" placeholder="请设置密码" />
            </label>
            <div class="row">
              <label>姓名<input v-model="registerForm.name" autocomplete="name" placeholder="您的称呼" /></label>
              <label>职务<input v-model="registerForm.position" placeholder="如：财务经理" /></label>
            </div>
            <label>公司名称<input v-model="registerForm.company" autocomplete="organization" placeholder="所在公司" /></label>
            <label>电子邮箱<input v-model="registerForm.email" type="email" autocomplete="email" placeholder="name@example.com" /></label>
            <CaptchaField
              ref="captchaRef"
              v-model="registerForm.captchaCode"
              @update:captcha-id="registerForm.captchaId = $event"
            />
            <button class="btn btn-gold" type="submit" :disabled="status === 'sending'">
              {{ status === 'sending' ? '注册中…' : '注册并登录' }}
            </button>
          </form>

          <p v-if="error" class="err">{{ error }}</p>
          <p class="tip">
            系统升级前注册的账号，旧密码可能无法验证；如登录时提示需重置密码，
            请通过 <RouterLink to="/contact">联系我们</RouterLink> 与我们联系处理。
          </p>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.box {
  max-width: 520px; margin: 0 auto; padding: 40px 40px 32px;
  border: 1px solid var(--line); border-radius: 22px; box-shadow: var(--shadow-lg); background: #fff;
}
.tabs { display: flex; gap: 8px; margin-bottom: 28px; }
.tabs button {
  flex: 1; padding: 12px; border: 1px solid var(--line); border-radius: 999px;
  background: var(--bg-soft); font-size: 15px; font-weight: 600; color: var(--muted); cursor: pointer;
}
.tabs button.active { background: var(--navy-800); color: #fff; border-color: var(--navy-800); }
.form { display: grid; gap: 18px; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
label { display: grid; gap: 8px; font-size: 14px; font-weight: 600; color: var(--navy-800); }
input {
  padding: 12px 14px; border: 1px solid #d5dbe6; border-radius: 10px;
  background: #fafbfd; font-weight: 400; outline: none; transition: all 0.2s;
}
input:focus { border-color: var(--gold); background: #fff; box-shadow: 0 0 0 3px rgba(201, 169, 106, 0.2); }
.form .btn { border: none; }
.form .btn:disabled { opacity: 0.6; cursor: not-allowed; }
.err { color: #b91c1c; font-size: 14.5px; margin-top: 16px; }
.tip { color: var(--muted); font-size: 13.5px; margin-top: 20px; }
.tip a { color: var(--gold-dark); font-weight: 600; }
@media (max-width: 560px) {
  .box { padding: 28px 22px 24px; }
  .row { grid-template-columns: 1fr; }
}
</style>
