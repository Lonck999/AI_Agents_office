<script setup lang="ts">
// 用 Mermaid 把 SA 寫的文字版圖畫出來（套件很大，用到才載入）
// securityLevel strict：圖是 AI 寫的，不允許裡面的 HTML、連結和 script
import { onMounted, ref, watch } from 'vue'

const props = defineProps<{ code: string; label: string }>()
const box = ref<HTMLElement | null>(null)
const failed = ref(false)
let n = 0

async function draw() {
  if (!box.value || !props.code.trim()) return
  failed.value = false
  try {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral' })
    const { svg } = await mermaid.render('mm' + Date.now() + n++, props.code)
    box.value.innerHTML = svg
  } catch { failed.value = true }
}
onMounted(draw)
watch(() => props.code, draw)
</script>

<template>
  <figure class="mermaid-fig" :aria-label="label">
    <div ref="box" class="mm" />
    <pre v-if="failed" class="mm-src">{{ code }}</pre>
    <figcaption v-if="failed" class="ro">圖的語法有誤，先顯示原始文字。</figcaption>
  </figure>
</template>
