<script setup lang="ts">
import { computed, ref } from 'vue'
import { GRADES, byGrade } from '../../domain/rules'
import { useOffice } from '../../composables/useOffice'
import { useOfficeStore } from '../../stores/office'
import CoinTag from '../CoinTag.vue'
import ReqRow from '../ReqRow.vue'

const office = useOffice()
const store = useOfficeStore()
const hostName = computed(() => store.memberName(store.hostM))
const list = computed(() => store.myReq.items.filter(x => x.status !== 'closed').sort(byGrade))

const nick = ref(store.myReq.nick || '')
const email = ref(store.myReq.email || '')
const text = ref('')
const grade = ref('B')
const grades = GRADES.slice().reverse()
const sending = ref(false)
const textEl = ref<HTMLTextAreaElement | null>(null)

function pick(k: string) { grade.value = k; office.play('click') }

async function send() {
  const t = text.value.trim()
  if (!t) { textEl.value?.focus(); return }
  sending.value = true
  if (await store.sendRequest({ nick: nick.value.trim(), email: email.value.trim(), text: t, grade: grade.value })) {
    office.close(); office.toast('任務貼上任務牆了，請到一樓咖啡廳稍坐'); office.go('cafe')
  } else sending.value = false
}
</script>

<template>
  <h3 id="sheetTitle">發任務給 {{ hostName }}</h3>
  <p v-if="!store.myKey" class="ro">登入 claude.ai 後才能送公文。</p>
  <template v-else>
    <p class="ro">寫下你想請局長幫忙做的事。送出後你的熊熊會到一樓咖啡廳等，做好了會送到這裡；留了 email 也會寄信通知你。這裡的內容只有你和局長看得到。</p>
    <form class="composer" @submit.prevent="send">
      <div class="crow">
        <input v-model="nick" placeholder="你的名字" aria-label="你的名字">
        <input v-model="email" type="email" placeholder="email（完成時通知你，可不填）" aria-label="email">
      </div>
      <textarea ref="textEl" v-model="text" rows="4" placeholder="例如：幫我把這篇活動介紹改成 IG 貼文，150 字以內" aria-label="想請局長做什麼" />
      <div class="ro" style="margin: 2px 0 0">重要程度（賞金越高，越優先處理）</div>
      <div class="gpick" role="radiogroup" aria-label="重要程度">
        <button v-for="[k, n, c, col] in grades" :key="k" class="gopt" type="button" role="radio"
          :style="{ '--g': col }" :aria-checked="k === grade" :aria-label="`${k} ${n}，賞金 ${c} 金幣`" @click="pick(k)">
          <b>{{ k }}</b><span>{{ n }}</span><CoinTag :n="c" />
        </button>
      </div>
      <button class="btn primary" type="submit" :disabled="sending">送出任務</button>
    </form>
    <template v-if="list.length">
      <h4>你在任務牆上的任務</h4>
      <ul class="chat reqs">
        <ReqRow v-for="x in list" :key="x.id" :x="x" />
      </ul>
    </template>
  </template>
</template>
