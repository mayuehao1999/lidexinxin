<script setup>
import { onMounted, ref } from 'vue'
import { api } from '../api'

// 图形验证码：v-model 绑输入值，captchaId 通过 update:captchaId 抛出。
// 父组件提交失败后调用 refresh() 换一张（验证码一次性）。
const props = defineProps({ modelValue: { type: String, default: '' } })
const emit = defineEmits(['update:modelValue', 'update:captchaId'])

const image = ref('')
const error = ref('')

async function refresh() {
  error.value = ''
  emit('update:modelValue', '')
  try {
    const data = await api('/captcha')
    image.value = data.image
    emit('update:captchaId', data.id)
  } catch (e) {
    image.value = ''
    emit('update:captchaId', '')
    error.value = e.message
  }
}

onMounted(refresh)
defineExpose({ refresh })
</script>

<template>
  <label class="captcha-field">
    图形验证码 *
    <span class="row">
      <input
        :value="props.modelValue"
        required
        maxlength="4"
        autocomplete="off"
        placeholder="请输入图中字符"
        @input="emit('update:modelValue', $event.target.value)"
      />
      <button type="button" class="img-btn" title="点击刷新验证码" @click="refresh">
        <img v-if="image" :src="image" alt="图形验证码，点击刷新" width="120" height="44" />
        <span v-else class="placeholder">加载中…</span>
      </button>
    </span>
    <span v-if="error" class="err">{{ error }}</span>
  </label>
</template>

<style scoped>
.captcha-field { display: grid; gap: 8px; font-size: 14px; font-weight: 600; color: var(--navy-800); }
.row { display: flex; gap: 12px; align-items: stretch; }
input {
  flex: 1; min-width: 0; padding: 12px 14px; border: 1px solid #d5dbe6; border-radius: 10px;
  background: #fafbfd; font-weight: 400; outline: none; transition: all 0.2s;
}
input:focus { border-color: var(--gold); background: #fff; box-shadow: 0 0 0 3px rgba(201, 169, 106, 0.2); }
.img-btn {
  border: 1px solid #d5dbe6; border-radius: 10px; background: var(--gold-soft);
  cursor: pointer; padding: 0; overflow: hidden; line-height: 0;
}
.img-btn img { display: block; }
.placeholder { display: grid; place-items: center; width: 120px; height: 44px; color: var(--muted); font-size: 13px; font-weight: 400; }
.err { color: #b91c1c; font-size: 13.5px; font-weight: 400; }
</style>
