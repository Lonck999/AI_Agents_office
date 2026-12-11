<script setup lang="ts">
// 本機版第一個畫面：還沒登入 AI 和 GitHub 前，先叫使用者去 1F 服務大廳。兩樣都設定好就再也不會出現
import { useOffice } from '../composables/useOffice'
import { openSetup } from '../composables/useLocal'

const office = useOffice()
function goLobby() { office.go('lobby'); setTimeout(() => openSetup(), 500) } // 鏡頭到 1F 後打開服務大廳
</script>

<template>
  <div class="setup-scrim" />
  <section class="gate-box" role="alertdialog" aria-modal="true" aria-labelledby="gateText" data-nomask>
    <p id="gateText">請先到1F 服務大廳 登入自己的AI跟github，否則無法使用。</p>
    <button class="btn primary" type="button" @click="goLobby">前往 1F 服務大廳</button>
  </section>
</template>
