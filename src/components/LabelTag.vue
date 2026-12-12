<script setup lang="ts">
import type { LabelVM } from '../bridge'

defineProps<{ l: LabelVM }>()
</script>

<template>
  <!-- 承辦人頭上的標籤 -->
  <button v-if="l.type === 'desk'" class="tag" :class="{ mini: l.mini }" type="button" :aria-label="l.aria" @click="l.act()">
    <div class="badge">
      <span class="ic" :class="l.ic">{{ l.icText }}</span>
      <span class="dot" :class="l.status" />
      <span v-if="l.wait" class="wait" :class="{ soft: l.wait.soft }">{{ l.wait.text }}</span>
      <span v-if="l.lock" class="lockt">保密</span>
    </div>
    <div v-if="l.title" class="nm badge">{{ l.title }}</div>
  </button>

  <!-- 樓層／房間招牌 -->
  <button v-else-if="l.type === 'sign'" class="tag sign" :class="[l.cls, { floorsign: l.floor }]" type="button" :aria-label="l.aria" @click="l.act()">
    <div class="badge">
      <template v-if="l.floor">
        <span class="fl">{{ l.text }}</span><span class="nm">{{ l.sub }}</span>
      </template>
      <template v-else>
        <span v-if="l.color" class="dot" :style="{ background: l.color, borderRadius: '3px' }" />
        <span class="nm">{{ l.text }}</span>
        <span v-if="l.sub" class="cnt sub">{{ l.sub }}</span>
        <span v-if="l.count" class="cnt">{{ l.count }}</span>
        <span v-if="l.wait" class="wait" :class="{ soft: l.wait.soft }">{{ l.wait.text }}</span>
      </template>
    </div>
  </button>

  <!-- 交流區對話泡泡 -->
  <button v-else-if="l.type === 'bubble'" class="tag bubble" type="button" aria-label="打開交流區" @click="l.act()">
    <div class="bub" :class="{ ai: l.ai }">{{ l.text }}</div>
  </button>

  <!-- 角色名牌（分類、PM、SA），圖示由引擎每幀換 -->
  <button v-else-if="l.type === 'role'" class="tag role" type="button" :aria-label="l.aria" @click="l.act()">
    <span class="ri" :style="{ display: l.icon ? '' : 'none' }">{{ l.icon }}</span>
    <div class="badge"><span class="nm">{{ l.text }}</span></div>
  </button>

  <!-- 兩人講話時中間的 💬 -->
  <div v-else-if="l.type === 'talk'" class="tag talk" style="display: none" aria-hidden="true"><span>💬</span></div>

  <!-- 科室色牌牆上的任務清單 -->
  <div v-else-if="l.type === 'board'" class="tag board" role="region" :aria-label="l.aria">
    <div class="bt">{{ l.title }}</div>
    <ol>
      <li v-for="(r, i) in l.rows" :key="i" :class="r.st"><b>{{ r.who }}</b><span class="tt">{{ r.title }}</span><span class="st">{{ r.status }}</span></li>
    </ol>
    <div v-if="l.more" class="more">還有 {{ l.more }} 件</div>
  </div>

  <!-- 局長室門禁 -->
  <button v-else-if="l.type === 'door'" class="tag door" :class="l.state" type="button" :aria-label="l.aria" @click="l.act()">
    <div class="badge"><span class="nm">{{ l.text }}</span></div>
  </button>
</template>
