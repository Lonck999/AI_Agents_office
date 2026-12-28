<script setup lang="ts">
// 開新專案的表單：佈告欄和局長室總控台共用。本機版連好 GitHub 時，送出後交給分類企鵝問問題、決定科室
import { ref } from 'vue'
import { api } from '../runtime/api'
import { githubReady } from '../composables/useLocal'
import { useOfficeStore } from '../stores/office'
import { useOffice } from '../composables/useOffice'

const props = withDefaults(defineProps<{ startOpen?: boolean }>(), { startOpen: false })
const store = useOfficeStore()
const office = useOffice()
const adding = ref(props.startOpen)
const name = ref(''), desc = ref(''), err = ref(''), busy = ref(false)

async function add() {
  if (!store.isUnlocked) return office.openGate()
  busy.value = true
  err.value = await store.addProject(name.value, desc.value, false)
  busy.value = false
  if (err.value) return
  if (githubReady.value) { office.toast(`「${name.value.trim()}」貼上佈告欄了，分類企鵝在想要問你什麼`); api('/flow/start', {}).catch(() => {}) }
  else office.toast(`「${name.value.trim()}」貼上佈告欄了`)
  name.value = ''; desc.value = ''; adding.value = props.startOpen
}
</script>

<template>
  <form v-if="adding" class="newproj" @submit.prevent="add">
    <input v-model="name" maxlength="30" placeholder="專案名稱，例如：零用金系統" aria-label="專案名稱" required>
    <textarea v-model="desc" maxlength="300" rows="3" placeholder="專案說明：要做什麼、做到什麼程度算完成" aria-label="專案說明" required />
    <p v-if="githubReady" class="ro">貼上後，佈告欄旁的分類企鵝會問你幾個問題、決定科室，再幫你建 GitHub repo。</p>
    <div class="row">
      <button v-if="!startOpen" class="btn" type="button" @click="adding = false; err = ''">取消</button>
      <button class="btn primary" type="submit" :disabled="busy || !name.trim() || !desc.trim()">貼上佈告欄</button>
    </div>
  </form>
  <button v-else class="btn primary block" type="button" @click="adding = true">＋ 新建專案</button>
  <p v-if="err" class="ro err" role="alert">{{ err }}</p>
</template>
