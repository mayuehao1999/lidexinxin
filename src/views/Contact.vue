<script setup>
import { onMounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'
import { company, services } from '../data/site'
import { api } from '../api'
import { currentUser, refreshAuth } from '../auth'
import CaptchaField from '../components/CaptchaField.vue'
import Icon from '../components/Icon.vue'
import PageBanner from '../components/PageBanner.vue'

const route = useRoute()
// 字段名与 inquiries 真实列对齐
const form = reactive({
  customer_name: '', phone: '',
  need_type: typeof route.query.service === 'string' ? route.query.service : '',
  company_size: '', contact_time: '', content: '', note: '',
  captchaId: '', captchaCode: '',
})
const consultantId = route.query.consultant ? Number(route.query.consultant) : null
const status = ref('idle') // idle | sending | success | error
const errorText = ref('')
const captchaRef = ref(null)

const cards = [
  { icon: 'pin', t: '公司地址', v: company.address },
  { icon: 'phone', t: '联系电话', v: company.phone },
  { icon: 'mail', t: '电子邮箱', v: company.email },
  { icon: 'clock', t: '工作时间', v: company.hours },
]

onMounted(async () => {
  const user = await refreshAuth()
  if (user && user.role === 'user') {
    form.customer_name = form.customer_name || user.nickname || ''
    form.phone = form.phone || user.phone || ''
  }
})

async function submit() {
  status.value = 'sending'
  errorText.value = ''
  try {
    await api('/inquiries', {
      method: 'POST',
      body: {
        customer_name: form.customer_name,
        phone: form.phone,
        need_type: form.need_type,
        company_size: form.company_size,
        contact_time: form.contact_time,
        content: form.content,
        note: form.note,
        consultantId,
        captchaId: form.captchaId,
        captchaCode: form.captchaCode,
      },
    })
    status.value = 'success'
    Object.assign(form, { content: '', note: '', captchaCode: '' })
    captchaRef.value?.refresh()
  } catch (e) {
    status.value = 'error'
    errorText.value = e.message
    captchaRef.value?.refresh()
  }
}
</script>

<template>
  <div>
    <PageBanner
      eyebrow="Contact" title="联系我们"
      desc="告诉我们您的需求，我们将认真倾听、尽快回复。"
      :crumbs="[{ label: '联系我们' }]"
    />

    <section class="section">
      <div class="container">
        <div class="info grid grid-4">
          <div v-for="(c, i) in cards" :key="c.t" v-reveal="i * 80">
            <div class="ic">
              <span><Icon :name="c.icon" :size="24" /></span>
              <h3>{{ c.t }}</h3>
              <p>{{ c.v }}</p>
            </div>
          </div>
        </div>

        <div class="form-wrap" v-reveal>
          <div class="left">
            <p class="eyebrow">Get In Touch</p>
            <h2>预约咨询</h2>
            <p class="desc">请简要描述您的需求，我们会在工作日尽快与您联系。您提供的信息仅用于沟通服务事宜，我们将严格保密。</p>
            <ul>
              <li><Icon name="check" :size="16" /> 首次沟通，坦诚交流</li>
              <li><Icon name="check" :size="16" /> 明确服务边界与费用</li>
              <li><Icon name="check" :size="16" /> 签署保密协议后再接收资料</li>
            </ul>
          </div>

          <form class="form" @submit.prevent="submit">
            <div class="row">
              <label>姓名 *<input v-model="form.customer_name" required placeholder="您的称呼" /></label>
              <label>联系电话 *<input v-model="form.phone" required type="tel" placeholder="方便联系的手机号" /></label>
            </div>
            <label>需求类型
              <select v-model="form.need_type">
                <option value="">请选择</option>
                <option v-for="s in services" :key="s.id" :value="s.title">{{ s.title }}</option>
                <option value="其他">其他</option>
              </select>
            </label>
            <div class="row">
              <label>公司规模
                <select v-model="form.company_size">
                  <option value="">请选择</option>
                  <option value="1-10人">1-10 人</option>
                  <option value="11-50人">11-50 人</option>
                  <option value="51-200人">51-200 人</option>
                  <option value="200人以上">200 人以上</option>
                </select>
              </label>
              <label>方便联系时间<input v-model="form.contact_time" placeholder="如：工作日下午" /></label>
            </div>
            <label>需求描述<textarea v-model="form.content" rows="5" placeholder="请简要描述您的需求或遇到的问题"></textarea></label>
            <label>备注<input v-model="form.note" placeholder="其他想说明的（可选）" /></label>
            <CaptchaField
              v-if="!currentUser"
              ref="captchaRef"
              v-model="form.captchaCode"
              @update:captcha-id="form.captchaId = $event"
            />
            <button class="btn btn-gold" type="submit" :disabled="status === 'sending'">
              {{ status === 'sending' ? '提交中…' : '提交咨询' }} <Icon name="send" :size="16" />
            </button>
            <p v-if="status === 'success'" class="ok">提交成功，我们会尽快与您联系。</p>
            <p v-if="status === 'error'" class="err">提交失败：{{ errorText }}。也可以直接通过电话、邮箱联系我们。</p>
          </form>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.ic { height: 100%; padding: 32px 26px; text-align: center; border: 1px solid var(--line); border-radius: var(--radius); background: #fff; transition: all 0.3s; }
.ic:hover { box-shadow: var(--shadow-md); transform: translateY(-5px); border-color: var(--gold); }
.ic span { width: 58px; height: 58px; margin: 0 auto 16px; border-radius: 50%; display: grid; place-items: center; background: var(--gold-soft); color: var(--gold-dark); }
.ic h3 { color: var(--navy-800); font-size: 17px; margin-bottom: 6px; }
.ic p { color: var(--muted); font-size: 14.5px; word-break: break-all; }

.form-wrap { display: grid; grid-template-columns: 0.8fr 1.2fr; margin-top: 64px; border-radius: 22px; overflow: hidden; box-shadow: var(--shadow-lg); border: 1px solid var(--line); }
.left { padding: 54px 44px; color: #fff; background: radial-gradient(400px 240px at 100% 0, rgba(201, 169, 106, 0.35), transparent 60%), linear-gradient(135deg, #0b2545, #13315c); }
.left .eyebrow { color: var(--gold); }
.left h2 { font-size: 32px; margin: 14px 0 16px; letter-spacing: 3px; }
.left .desc { color: rgba(255, 255, 255, 0.75); margin-bottom: 28px; }
.left li { display: flex; gap: 10px; align-items: center; margin-bottom: 12px; color: rgba(255, 255, 255, 0.9); }
.left li svg { color: var(--gold); }

.form { padding: 48px 44px; background: #fff; display: grid; gap: 18px; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
label { display: grid; gap: 8px; font-size: 14px; font-weight: 600; color: var(--navy-800); }
input, select, textarea { padding: 12px 14px; border: 1px solid #d5dbe6; border-radius: 10px; background: #fafbfd; font-weight: 400; outline: none; transition: all 0.2s; resize: vertical; }
input:focus, select:focus, textarea:focus { border-color: var(--gold); background: #fff; box-shadow: 0 0 0 3px rgba(201, 169, 106, 0.2); }
.hp { position: absolute; left: -9999px; }
.form .btn { justify-self: start; border: none; }
.form .btn:disabled { opacity: 0.6; cursor: not-allowed; }
.ok { color: #15803d; font-size: 14.5px; }
.err { color: #b91c1c; font-size: 14.5px; }

@media (max-width: 960px) {
  .form-wrap { grid-template-columns: 1fr; }
  .left, .form { padding: 36px 26px; }
}
@media (max-width: 560px) { .row { grid-template-columns: 1fr; } }
</style>