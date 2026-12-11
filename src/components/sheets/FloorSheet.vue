<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { OTHER_DEPT, deptColor } from '../../domain/rules'
import { useOffice } from '../../composables/useOffice'
import { useOfficeStore } from '../../stores/office'

// 新增/刪除樓層＝新增/刪除科室：名字存在私人資料，朋友看不到。刪除不會刪案件，承辦人搬到「其他」
const office = useOffice()
const store = useOfficeStore()

const name = ref('')
const err = ref('')
const busy = ref(false)
const armed = ref('') // 刪除要按兩次
const input = ref<HTMLInputElement | null>(null)
onMounted(() => setTimeout(() => input.value?.focus(), 50))

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0')
// 樓層號碼：1F 大廳、2F 局長，科室從 3F 起（「其他」沒有案件就不佔樓層）
const floors = computed(() => store.deptList.filter(d => d !== OTHER_DEPT || store.deptStaff(d)).map((d, i) => ({
  name: d, floor: i + 3, color: hex(deptColor(d)), staff: store.deptStaff(d), other: d === OTHER_DEPT,
})))
const preview = computed(() => hex(deptColor(name.value.trim() || '新科室')))
const nextFloor = computed(() => 3 + store.deptList.filter(d => d !== OTHER_DEPT).length)

async function add() {
  err.value = ''
  busy.value = true
  const n = name.value.trim()
  const msg = await store.addDept(n)
  busy.value = false
  if (msg) { err.value = msg; input.value?.focus(); return }
  const f = 3 + store.deptList.indexOf(n)
  office.close()
  office.toast(`${f}F ${n} 開張了`)
  setTimeout(() => office.go('f' + f), 80) // 等場景重蓋完再過去
}
async function remove(d: string) {
  if (armed.value !== d) { armed.value = d; return }
  armed.value = ''
  const n = store.deptStaff(d)
  const msg = await store.removeDept(d)
  if (msg) err.value = msg
  else office.toast(n ? `${d} 刪掉了，${n} 位承辦人搬到「其他」` : `${d} 刪掉了`)
}
</script>

<template>
  <h3 id="sheetTitle">新增/刪除樓層</h3>
  <p class="ro">每個科室自己一層。新科室會蓋在 {{ nextFloor }}F，頂樓花園往上推一層。名字只有你看得到。</p>
  <form class="composer" @submit.prevent="add">
    <div class="newfloor">
      <span class="sw" :style="{ background: preview }" aria-hidden="true" />
      <input ref="input" v-model="name" maxlength="8" placeholder="科室名稱，例如：健康、旅行" aria-label="新科室名稱" style="flex: 1">
    </div>
    <p v-if="err" class="warn" role="alert">{{ err }}</p>
    <button class="btn primary" :disabled="busy || !name.trim()">{{ busy ? '施工中⋯' : `蓋 ${nextFloor}F` }}</button>
  </form>
  <ul class="list floors" aria-label="目前的科室樓層">
    <li v-for="f in floors" :key="f.name" class="row">
      <span class="fl">{{ f.floor }}F</span>
      <span class="sw" :style="{ background: f.color }" aria-hidden="true" />
      <span class="t">{{ f.name }}<span class="base">・{{ f.staff }} 位承辦人</span></span>
      <button v-if="!f.other" type="button" :class="{ fire: armed === f.name }" :aria-label="`刪除 ${f.name}`" @click="remove(f.name)">
        {{ armed !== f.name ? '刪除' : f.staff ? `確定刪除（${f.staff} 位搬到其他）` : '確定刪除' }}
      </button>
      <span v-else class="base">收容沒分類的</span>
    </li>
  </ul>
  <p class="ro">刪除樓層不會刪案件：承辦人會搬到「其他」，同名科室加回來就搬回去。新科室要有承辦人：派案時「科室」選它，或同步時請 Claude 把案件分進來。</p>
</template>
