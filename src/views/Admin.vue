<script setup>
import { onMounted, reactive, ref } from 'vue'
import { api } from '../api'
import { refreshAuth } from '../auth'
import PageBanner from '../components/PageBanner.vue'

// 简单管理后台：咨询记录 / 咨询师 / 用户 / 日志。需管理员登录。
const state = ref('loading') // loading | denied | ready | error
const error = ref('')
const tab = ref('inquiries')
const notice = ref('')

const inquiries = ref([])
const consultants = ref([])
const users = ref([])
const logs = ref([])

const INQUIRY_STATUS = { pending: '待处理', contacted: '已联系', done: '已完成', closed: '已关闭' }

async function loadAll() {
  const [i, c, u, l] = await Promise.all([
    api('/admin/inquiries?limit=100'),
    api('/admin/consultants'),
    api('/admin/users?limit=100'),
    api('/admin/logs?limit=100'),
  ])
  inquiries.value = i.inquiries
  consultants.value = c.consultants
  users.value = u.users
  logs.value = l.logs
}

onMounted(async () => {
  const user = await refreshAuth()
  if (!user || user.role !== 'admin') {
    state.value = 'denied'
    return
  }
  try {
    await loadAll()
    state.value = 'ready'
  } catch (e) {
    error.value = e.message
    state.value = 'error'
  }
})

async function act(fn, successText) {
  notice.value = ''
  error.value = ''
  try {
    await fn()
    await loadAll()
    notice.value = successText
  } catch (e) {
    error.value = e.message
  }
}

const updateInquiry = (inq) =>
  act(
    () =>
      api(`/admin/inquiries/${inq.id}`, {
        method: 'PATCH',
        body: { status: inq.status, adminNote: inq.admin_note || '' },
      }),
    `咨询记录 #${inq.id} 已更新`,
  )

const toggleUser = (user) =>
  act(
    () =>
      api(`/admin/users/${user.id}`, {
        method: 'PATCH',
        body: { status: user.status === 1 || user.status === '1' ? 0 : 1 },
      }),
    `用户 ${user.phone} 状态已更新`,
  )

const resetUserPassword = (user) => {
  const password = window.prompt(`为用户 ${user.phone} 设置新密码（至少 8 位）：`)
  if (!password) return
  act(
    () => api(`/admin/users/${user.id}/reset-password`, { method: 'POST', body: { password } }),
    `用户 ${user.phone} 密码已重置`,
  )
}

const consultantForm = reactive({
  id: null, name: '', title: '', specialties: '', bio: '', avatar: '',
  phone: '', email: '', wechat: '', qrCode: '', status: 1, sortOrder: 0,
})

function editConsultant(c) {
  Object.assign(consultantForm, {
    id: c.id, name: c.name || '', title: c.title || '', specialties: c.specialties || '',
    bio: c.bio || '', avatar: c.avatar || '', phone: c.phone || '', email: c.email || '',
    wechat: c.wechat || '', qrCode: c.qr_code || '',
    status: c.status === 1 || c.status === '1' ? 1 : 0, sortOrder: c.sort_order || 0,
  })
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })
}

function resetConsultantForm() {
  Object.assign(consultantForm, {
    id: null, name: '', title: '', specialties: '', bio: '', avatar: '',
    phone: '', email: '', wechat: '', qrCode: '', status: 1, sortOrder: 0,
  })
}

async function submitConsultant() {
  const { id, ...body } = consultantForm
  await act(
    () =>
      id
        ? api(`/admin/consultants/${id}`, { method: 'PATCH', body })
        : api('/admin/consultants', { method: 'POST', body }),
    id ? '咨询师已更新' : '咨询师已新增',
  )
  resetConsultantForm()
}

const deleteConsultant = (c) => {
  if (!window.confirm(`确定删除咨询师 ${c.name}？`)) return
  act(() => api(`/admin/consultants/${c.id}`, { method: 'DELETE' }), '咨询师已删除')
}

const fmtTime = (v) => (v ? String(v).replace('T', ' ').slice(0, 19) : '')
</script>

<template>
  <div>
    <PageBanner eyebrow="Admin" title="管理后台" :crumbs="[{ label: '管理后台' }]" />

    <section class="section">
      <div class="container">
        <p v-if="state === 'loading'" class="state">加载中…</p>
        <p v-else-if="state === 'denied'" class="state">
          需要管理员登录后访问。<RouterLink to="/login?redirect=/admin">去登录</RouterLink>
        </p>
        <p v-else-if="state === 'error'" class="state err">{{ error }}</p>

        <template v-else>
          <div class="tabs">
            <button :class="{ active: tab === 'inquiries' }" @click="tab = 'inquiries'">咨询记录</button>
            <button :class="{ active: tab === 'consultants' }" @click="tab = 'consultants'">咨询师</button>
            <button :class="{ active: tab === 'users' }" @click="tab = 'users'">用户</button>
            <button :class="{ active: tab === 'logs' }" @click="tab = 'logs'">日志</button>
          </div>
          <p v-if="notice" class="ok">{{ notice }}</p>
          <p v-if="error" class="err">{{ error }}</p>

          <div v-if="tab === 'inquiries'" class="table-wrap">
            <table>
              <thead>
                <tr><th>ID</th><th>时间</th><th>姓名/电话</th><th>服务</th><th>需求</th><th>状态</th><th>备注</th><th></th></tr>
              </thead>
              <tbody>
                <tr v-for="inq in inquiries" :key="inq.id">
                  <td>{{ inq.id }}</td>
                  <td class="nowrap">{{ fmtTime(inq.created_at) }}</td>
                  <td>{{ inq.contact_name }}<br />{{ inq.phone }}<br /><span class="muted">{{ inq.company || '' }} {{ inq.email || '' }}</span></td>
                  <td>{{ inq.service_type || '-' }}</td>
                  <td class="message">{{ inq.message }}</td>
                  <td>
                    <select v-model="inq.status">
                      <option v-for="(label, value) in INQUIRY_STATUS" :key="value" :value="value">{{ label }}</option>
                    </select>
                  </td>
                  <td><input v-model="inq.admin_note" placeholder="备注" /></td>
                  <td><button class="btn btn-navy small" @click="updateInquiry(inq)">保存</button></td>
                </tr>
                <tr v-if="!inquiries.length"><td colspan="8" class="muted">暂无咨询记录</td></tr>
              </tbody>
            </table>
          </div>

          <div v-if="tab === 'consultants'">
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>ID</th><th>姓名</th><th>头衔</th><th>擅长</th><th>状态</th><th>排序</th><th></th></tr>
                </thead>
                <tbody>
                  <tr v-for="c in consultants" :key="c.id">
                    <td>{{ c.id }}</td>
                    <td>{{ c.name }}</td>
                    <td>{{ c.title || '-' }}</td>
                    <td>{{ c.specialties || '-' }}</td>
                    <td>{{ c.status === 1 || c.status === '1' ? '展示' : '隐藏' }}</td>
                    <td>{{ c.sort_order }}</td>
                    <td class="nowrap">
                      <button class="btn btn-line small" @click="editConsultant(c)">编辑</button>
                      <button class="btn btn-line small danger" @click="deleteConsultant(c)">删除</button>
                    </td>
                  </tr>
                  <tr v-if="!consultants.length"><td colspan="7" class="muted">暂无咨询师</td></tr>
                </tbody>
              </table>
            </div>

            <form class="form" @submit.prevent="submitConsultant">
              <h3>{{ consultantForm.id ? `编辑咨询师 #${consultantForm.id}` : '新增咨询师' }}</h3>
              <div class="row">
                <label>姓名 *<input v-model="consultantForm.name" required /></label>
                <label>头衔<input v-model="consultantForm.title" /></label>
              </div>
              <label>擅长领域<input v-model="consultantForm.specialties" placeholder="如：财税管理、税务筹划" /></label>
              <label>简介<textarea v-model="consultantForm.bio" rows="3"></textarea></label>
              <div class="row">
                <label>头像（图片 ID 或 URL）<input v-model="consultantForm.avatar" /></label>
                <label>排序<input v-model.number="consultantForm.sortOrder" type="number" /></label>
              </div>
              <div class="row">
                <label>电话（不公开）<input v-model="consultantForm.phone" /></label>
                <label>邮箱（不公开）<input v-model="consultantForm.email" type="email" /></label>
              </div>
              <div class="row">
                <label>微信（不公开）<input v-model="consultantForm.wechat" /></label>
                <label>状态
                  <select v-model.number="consultantForm.status">
                    <option :value="1">展示</option>
                    <option :value="0">隐藏</option>
                  </select>
                </label>
              </div>
              <div class="actions">
                <button class="btn btn-gold" type="submit">{{ consultantForm.id ? '保存修改' : '新增' }}</button>
                <button v-if="consultantForm.id" class="btn btn-line" type="button" @click="resetConsultantForm">取消编辑</button>
              </div>
            </form>
          </div>

          <div v-if="tab === 'users'" class="table-wrap">
            <table>
              <thead>
                <tr><th>ID</th><th>手机号</th><th>姓名</th><th>公司/职务</th><th>状态</th><th>注册时间</th><th>最后登录</th><th></th></tr>
              </thead>
              <tbody>
                <tr v-for="u in users" :key="u.id">
                  <td>{{ u.id }}</td>
                  <td>{{ u.phone }}</td>
                  <td>{{ u.name || '-' }}</td>
                  <td>{{ u.company || '' }} {{ u.position || '' }}</td>
                  <td>{{ u.status === 1 || u.status === '1' ? '正常' : '禁用' }}</td>
                  <td class="nowrap">{{ fmtTime(u.created_at) }}</td>
                  <td class="nowrap">{{ fmtTime(u.last_login_at) || '-' }}</td>
                  <td class="nowrap">
                    <button class="btn btn-line small" @click="toggleUser(u)">
                      {{ u.status === 1 || u.status === '1' ? '禁用' : '启用' }}
                    </button>
                    <button class="btn btn-line small" @click="resetUserPassword(u)">重置密码</button>
                  </td>
                </tr>
                <tr v-if="!users.length"><td colspan="8" class="muted">暂无用户</td></tr>
              </tbody>
            </table>
          </div>

          <div v-if="tab === 'logs'" class="table-wrap">
            <table>
              <thead><tr><th>ID</th><th>时间</th><th>操作者</th><th>动作</th><th>详情</th><th>IP</th></tr></thead>
              <tbody>
                <tr v-for="l in logs" :key="l.id">
                  <td>{{ l.id }}</td>
                  <td class="nowrap">{{ fmtTime(l.created_at) }}</td>
                  <td>{{ l.actor }}</td>
                  <td>{{ l.action }}</td>
                  <td>{{ l.detail || '-' }}</td>
                  <td>{{ l.ip || '-' }}</td>
                </tr>
                <tr v-if="!logs.length"><td colspan="6" class="muted">暂无日志</td></tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.state { color: var(--muted); padding: 24px 0; }
.state a { color: var(--gold-dark); font-weight: 600; }
.err { color: #b91c1c; margin: 12px 0; }
.ok { color: #15803d; margin: 12px 0; }
.tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 24px; }
.tabs button {
  padding: 10px 22px; border: 1px solid var(--line); border-radius: 999px;
  background: var(--bg-soft); font-weight: 600; color: var(--muted); cursor: pointer;
}
.tabs button.active { background: var(--navy-800); color: #fff; border-color: var(--navy-800); }
.table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius); }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { padding: 12px 14px; text-align: left; border-bottom: 1px solid var(--line); vertical-align: top; }
th { background: var(--bg-soft); color: var(--navy-800); white-space: nowrap; }
.nowrap { white-space: nowrap; }
.muted { color: var(--muted); }
.message { min-width: 220px; white-space: pre-wrap; }
.btn.small { padding: 7px 16px; font-size: 13px; margin-right: 6px; }
.btn.danger { color: #b91c1c; border-color: #fecaca; }
select, input, textarea {
  padding: 9px 12px; border: 1px solid #d5dbe6; border-radius: 8px;
  background: #fafbfd; outline: none;
}
.form {
  display: grid; gap: 16px; margin-top: 36px; padding: 32px;
  border: 1px solid var(--line); border-radius: var(--radius); background: #fff;
}
.form h3 { color: var(--navy-800); }
.form .row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.form label { display: grid; gap: 8px; font-size: 14px; font-weight: 600; color: var(--navy-800); }
.form input, .form select, .form textarea { font-weight: 400; resize: vertical; }
.actions { display: flex; gap: 12px; }
.actions .btn { border: none; }
.actions .btn-line { border: 1px solid var(--navy-800); }
@media (max-width: 640px) { .form .row { grid-template-columns: 1fr; } .form { padding: 24px 18px; } }
</style>
