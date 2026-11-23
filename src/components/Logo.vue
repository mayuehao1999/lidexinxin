<script setup>
import mark from '../assets/logo-mark.png'
</script>

<template>
  <span class="logo">
    <span class="mark"><img :src="mark" alt="励德树信" /></span>
    <span class="txt"><b>励德树信</b><i>财税 · 大数据 · 咨询</i></span>
  </span>
</template>

<style scoped>
.logo { display: inline-flex; align-items: center; gap: 12px; }
.mark { width: 42px; height: 42px; border-radius: 10px; overflow: hidden; background: #fff; display: grid; place-items: center; flex: none; box-shadow: 0 1px 6px rgba(0, 0, 0, 0.12); }
.mark img { width: 100%; height: 100%; object-fit: contain; }
.txt { display: flex; flex-direction: column; line-height: 1.15; white-space: nowrap; }
b { font-size: 20px; letter-spacing: 3px; font-weight: 700; }
i { font-style: normal; font-size: 10px; letter-spacing: 2px; opacity: 0.7; margin-top: 4px; }
</style>
