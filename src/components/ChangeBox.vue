<script setup lang="ts">
// 做完的專案（PR 已開或已合併）：回報 bug、加功能。任務牆和局長室總控台共用
import { ref } from 'vue'
import { api } from '../runtime/api'
import { useOfficeStore } from '../stores/office'
import { useOffice } from '../composables/useOffice'

const props = defineProps<{ id: string }>()
const store = useOfficeStore()
const office = useOffice()
const kind = ref<'bug' | 'feature' | null>(null)
const text = ref(''), sending = ref(false), err = ref('')

async function send() {
  if (!store.isUnlocked) return office.openGate()
  sending.value = true; err.value = ''
  try { await api('/flow/change', { id: props.id, kind: kind.value, text: text.value }); kind.value = null; text.value = ''; office.toast('PM 收到了，有問題會到交流區問你') }
  catch (e) { err.value = (e as Error).message } finally { sending.value = false }
}
</script>

<template>
  <div class="row">
    <button class="btn" :class="{ primary: kind === 'bug' }" type="button" @click="kind = 'bug'">回報 bug</button>
    <button class="btn" :class="{ primary: kind === 'feature' }" type="button" @click="kind = 'feature'">加功能</button>
  </div>
  <form v-if="kind" class="newproj" @submit.prevent="send">
    <textarea v-model="text" rows="3" maxlength="4000" :aria-label="kind === 'bug' ? '回報 bug' : '加功能'" :placeholder="kind === 'bug' ? '做了什麼、看到什麼、原本應該怎樣' : '想加什麼、為什麼需要'" />
    <button class="btn primary" type="submit" :disabled="sending || !text.trim()">{{ kind === 'bug' ? '送出 bug' : '送出想加的功能' }}</button>
    <p v-if="err" class="ro err" role="alert">{{ err }}</p>
  </form>
</template>
