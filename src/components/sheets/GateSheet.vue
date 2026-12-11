<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useOffice } from '../../composables/useOffice'
import { useOfficeStore } from '../../stores/office'

const props = defineProps<{ first: boolean }>()
const office = useOffice()
const store = useOfficeStore()

const p1 = ref('')
const p2 = ref('')
const show = ref(false)
const err = ref('')
const busy = ref(false)
const p1El = ref<HTMLInputElement | null>(null)
const p2El = ref<HTMLInputElement | null>(null)
onMounted(() => setTimeout(() => p1El.value?.focus(), 50))

// 全形數字（注音輸入法常見）轉半形，避免被當成格式錯誤
const norm = (v: string) => v.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s/g, '')

function toggle() { show.value = !show.value; p1El.value?.focus() }

async function submit() {
  err.value = ''
  const pin = norm(p1.value)
  if (!/^\d{4,8}$/.test(pin)) { err.value = `請輸入 4 到 8 位數字（目前輸入了 ${pin.length} 個字）。`; p1El.value?.focus(); return }
  if (props.first && norm(p2.value) !== pin) { err.value = '兩次輸入不一樣，按「顯示密碼」對一下。'; p2El.value?.focus(); return }
  busy.value = true
  const msg = props.first ? await store.setPin(pin) : await store.checkPin(pin)
  busy.value = false
  if (msg) { err.value = msg; if (!props.first) p1.value = ''; return }
  office.close()
  office.toast(props.first ? '門禁設好了，歡迎進來' : '嗶，門開了')
}
</script>

<template>
  <h3 id="sheetTitle">{{ first ? '設定你的門禁密碼' : '刷門禁卡' }}</h3>
  <p class="ro">{{ first ? '設一組 4 到 8 位數字。之後每次進你的辦公區都要輸入，15 分鐘沒動作會自動上鎖，鎖著的時候畫面上的字都會變成問號。' : '輸入你的門禁密碼。' }}</p>
  <form class="composer" @submit.prevent="submit">
    <input ref="p1El" v-model="p1" :type="show ? 'text' : 'password'" inputmode="numeric"
      :autocomplete="first ? 'new-password' : 'current-password'" aria-label="門禁密碼" placeholder="密碼">
    <input v-if="first" ref="p2El" v-model="p2" :type="show ? 'text' : 'password'" inputmode="numeric"
      autocomplete="new-password" aria-label="再輸入一次" placeholder="再輸入一次">
    <button class="sbtn" type="button" :aria-pressed="show" style="align-self: flex-start" @click="toggle">
      {{ show ? '隱藏密碼' : '顯示密碼' }}
    </button>
    <p v-if="err" class="warn" role="alert">{{ err }}</p>
    <button class="btn primary" :disabled="busy">{{ busy ? '處理中⋯' : first ? '設定並進入' : '進入' }}</button>
  </form>
  <p class="ro">朋友本來就讀不到你的工作內容，這組密碼是防止別人用你的電腦偷看。</p>
</template>
