<script setup lang="ts">
// 設計師的稿：頁面清單（README.md）＋可以點的 HTML 線框
//   線框是 AI 寫的 HTML，放在沙盒 iframe：獨立的來源（碰不到這個 app 和後端）、CSP 擋掉所有網路
import { onMounted, ref } from 'vue'
import { api } from '../runtime/api'

const props = defineProps<{ id: string; project: string }>()
const readme = ref('')
const html = ref('')
const err = ref('')
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:">`

onMounted(async () => {
  try {
    const r = await api<{ readme: string; html: string }>('/flow/design', { id: props.id })
    readme.value = r.readme
    html.value = r.html ? CSP + r.html : ''
  } catch (e) { err.value = (e as Error).message }
})
</script>

<template>
  <p v-if="err" class="ro">讀不到設計稿：{{ err }}</p>
  <template v-else>
    <pre v-if="readme" class="stack">{{ readme }}</pre>
    <iframe v-if="html" class="design-frame" sandbox="allow-scripts" referrerpolicy="no-referrer" :srcdoc="html" :title="project + ' 線框原型'" />
    <p v-if="!readme && !html" class="ro">設計稿還沒做好。</p>
  </template>
</template>
