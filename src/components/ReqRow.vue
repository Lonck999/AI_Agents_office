<script setup lang="ts">
import { computed } from 'vue'
import type { ReqItem } from '../domain/types'
import { REQ_LABEL, fmt, gradeOf } from '../domain/rules'
import CoinTag from './CoinTag.vue'
import LinkText from './LinkText.vue'

const props = defineProps<{ x: ReqItem; who?: string }>()
const g = computed(() => gradeOf(props.x))
</script>

<template>
  <li class="req" :class="x.status" :style="{ '--g': g.col }">
    <div class="who">
      <span class="gbadge" :style="{ background: g.col }" :title="g.n">{{ g.k }}</span>
      <span class="pill" :class="`st-${x.status}`">{{ REQ_LABEL[x.status] || x.status }}</span>
      <CoinTag :n="g.c" label="賞金 " />
      <b v-if="who"> {{ who }}</b>
      ・{{ fmt(x.at) }}
    </div>
    <div class="txt">{{ x.text }}</div>
    <div v-if="x.result" class="result"><b>成品：</b><LinkText :text="x.result" /></div>
    <slot />
  </li>
</template>
