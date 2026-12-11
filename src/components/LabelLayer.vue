<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { labels, leaders, type LabelVM } from '../bridge'
import LabelTag from './LabelTag.vue'

defineProps<{ compact: boolean }>()
// 把實際的 DOM 元素交回標籤資料，引擎每幀用它更新位置（不走 Vue 響應式，避免每幀重繪）
function bind(l: LabelVM, c: Element | ComponentPublicInstance | null) {
  l.el = c ? ((c as ComponentPublicInstance).$el as HTMLElement) : null
}
</script>

<template>
  <div id="labels" :class="{ compact }">
    <svg :ref="el => { leaders.el = el as SVGSVGElement | null }" class="leaders" aria-hidden="true" />
    <LabelTag v-for="l in labels" :key="l.key" :ref="c => bind(l, c)" :l="l" />
  </div>
</template>
