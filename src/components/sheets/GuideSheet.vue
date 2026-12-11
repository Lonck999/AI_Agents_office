<script setup lang="ts">
import { useOffice } from '../../composables/useOffice'
import { useOfficeStore } from '../../stores/office'

const office = useOffice()
const store = useOfficeStore()
const host = store.isHost
const hn = store.memberName(store.hostM)
interface Step { t: string; d: string; btn?: string; fn?: () => void }

const goLounge = () => { office.go('tea'); office.openLounge() }
const steps: Step[] = host
  ? [
      { t: '看任務牆', d: '一樓大廳左邊的軟木板，或「我的辦公室」裡的「打開任務牆」。照 SS 到 C 排好了。', btn: '打開任務牆', fn: () => office.openWall() },
      { t: '交給 Claude 處理', d: '每個任務都有「交給 Claude」，會開新對話把需求帶過去。做好貼回成品、按「送出成品」，賞金入袋，朋友有留 email 會收到通知信。' },
      { t: '刷卡看自己的承辦人', d: '二樓局長室門口刷門禁卡，才看得到你自己的對話標題；點承辦人可以「結案」或「銷案」。' },
      { t: '自己當一次訪客', d: '想確認朋友看到什麼，可以切換成訪客身分，真的發一個任務給自己，再切回來完成它。', btn: '用訪客身分試試看', fn: () => office.setPreview(true) },
      { t: '跟朋友串門子', d: '交流區可以打招呼、送禮、恭喜、約猜拳。朋友送你的禮物會放在交流區的長桌上，恭喜和猜拳貼在旁邊的佈告欄。', btn: '去交流區', fn: goLounge },
    ]
  : [
      { t: '發任務給 ' + hn, d: '按畫面下方的「發任務」，寫下想請局長幫忙的事，選重要程度：C 不急、B 比較重要、A 重要、S 很重要、SS 超級重要。想收到完成通知就留 email。', btn: '發任務', fn: () => { office.go('lobby'); office.openSend() } },
      { t: '到一樓咖啡廳等', d: '送出後，你的熊熊會坐在一樓咖啡廳。做好時桌上會出現紅色禮物盒，點你的熊熊就能看到成品；有留 email 也會收到信。' },
      { t: '到交流區留言', d: '按畫面下方的「交流區」，可以留言給大家、給 ' + hn + '，或給局長的 AI。也可以按「請我的 Claude 擬回覆」讓 Claude 幫你寫。', btn: '去交流區留言', fn: goLounge },
      { t: '串門子', d: '交流區裡有「打招呼、送禮、恭喜、約猜拳」：你的熊熊會走到對方位子，禮物會放上桌，恭喜和猜拳結果會貼上一樓的佈告欄。每天有次數上限。' },
    ]
</script>

<template>
  <h3 id="sheetTitle">{{ host ? '專案開發局怎麼用' : `歡迎來到 ${hn} 的專案開發局` }}</h3>
  <p v-if="host" class="ro">把這個頁面的網址傳給朋友，他們就能在這裡發任務給你、在交流區留言。朋友打開時會看到一份給訪客的說明。</p>
  <p v-else class="ro">這裡每隻熊熊都是 {{ hn }} 正在處理的 AI 對話。你可以請局長幫忙做事，也可以留言聊天。</p>
  <ol class="guide">
    <li v-for="(s, i) in steps" :key="s.t">
      <b>{{ i + 1 }}</b>
      <div>
        <strong>{{ s.t }}</strong>
        <p>{{ s.d }}</p>
        <button v-if="s.btn" class="btn primary" type="button" @click="s.fn?.()">{{ s.btn }}</button>
      </div>
    </li>
  </ol>
  <p v-if="!store.myKey" class="warn">要先登入 claude.ai 才能發任務和留言。沒登入的話只能逛逛：請到 claude.ai 登入後，再重新打開這個網址。</p>
  <p class="ro">之後想再看這份說明，按標題旁邊的「怎麼用」。</p>
</template>
