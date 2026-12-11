<script setup lang="ts">
import { ref } from 'vue'
import type { DeskObj } from '../../domain/types'
import { ANIMAL_NAME, SOFT, animalOf, kindText, waitH, waitLabel } from '../../domain/rules'
import { useOffice } from '../../composables/useOffice'
import { useOfficeStore } from '../../stores/office'

const props = defineProps<{ o: DeskObj }>()
const office = useOffice()
const store = useOfficeStore()
const { a, m } = props.o
const mine = m.key === store.myKey
const who = store.memberName(m)
const wh = waitH(a)
const kind = kindText[a.kind] || 'AI 工作'
const animal = ANIMAL_NAME[animalOf(a.id).animal]
const armed = ref(false)

async function finish(status: 'confirmed' | 'dismissed') {
  office.close()
  if (await store.setItemStatus(a.id, status)) office.toast(status === 'confirmed' ? '結案了' : '已銷案')
}
function dismiss() {
  if (!armed.value) { armed.value = true; return }
  finish('dismissed')
}
</script>

<template>
  <template v-if="!mine">
    <h3 id="sheetTitle">隔著玻璃看</h3>
    <div class="meta">
      <span class="pill">{{ who }} 的承辦人</span>
      <span class="pill">{{ kind }}</span>
      <span class="pill">{{ a.status === 'running' ? '辦理中' : '等局長批示' }}</span>
      <span v-if="wh >= SOFT" class="pill late">等了 {{ waitLabel(wh) }}</span>
    </div>
    <p class="ro">這是 {{ who }} 的科室，門禁上鎖了。你看得到有承辦人在辦，但案件內容只有 {{ who }} 本人刷卡才看得到。</p>
    <button class="btn link wide" type="button" @click="office.openLounge({ to: m.key })">到交流區跟 {{ who }} 打聲招呼</button>
  </template>

  <template v-else>
    <h3 id="sheetTitle">{{ a.title }}</h3>
    <div class="meta">
      <span class="pill">{{ who }} 的{{ animal }}承辦人</span>
      <span class="pill">{{ kind }}</span>
      <span v-if="a.dept" class="pill">{{ a.dept }}</span>
      <span v-if="wh >= SOFT" class="pill late">等了 {{ waitLabel(wh) }}</span>
    </div>
    <div class="actions">
      <button class="btn link wide" type="button" @click="office.openLounge({ to: 'all', text: `關於「${a.title}」：` })">在交流區問問這件事</button>
      <button class="btn primary wide" type="button" @click="finish('confirmed')">辦完了，結案</button>
      <button class="btn danger wide" :class="{ armed }" type="button" @click="dismiss">
        {{ armed ? '再按一次確定銷案' : '銷案（這件不要了）' }}
      </button>
    </div>
  </template>
</template>
