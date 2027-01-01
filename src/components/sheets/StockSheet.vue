<script setup lang="ts">
// 倉管的帳本（只看）：快到期的放最上面，下面照存放位置列。登記、搬、丟掉都在 Telegram 跟 Claude 說
import { computed, ref } from 'vue'
import { expText, stockAlerts, stockByPlace, stockLine, stockState } from '../../domain/stock'
import { useOfficeStore } from '../../stores/office'

const store = useOfficeStore()
const word = ref('')
const alerts = computed(() => stockAlerts(store.stock))
const places = computed(() => stockByPlace(store.stock, word.value))
</script>

<template>
  <h3 id="sheetTitle">倉管</h3>
  <p class="ro">{{ stockLine(store.stock) }}。要登記、換位置、丟掉，在 Telegram 跟 Claude 說。</p>
  <template v-if="store.stock">
    <section v-if="alerts.length" class="stock-alerts" aria-label="過期和快到期">
      <h4>先處理這些</h4>
      <ul class="stock-list">
        <li v-for="x in alerts" :key="x.id"><span class="exp" :class="stockState(x)">{{ expText(x.days) }}</span><b>{{ x.name }}</b><small>{{ x.place }}・{{ x.exp }}</small></li>
      </ul>
    </section>
    <input v-model="word" type="search" class="stock-find" placeholder="找東西：品名、分類" aria-label="找東西">
    <p v-if="!places.length" class="ro">找不到「{{ word.trim() }}」。</p>
    <section v-for="p in places" :key="p.place">
      <h4>{{ p.place }} <small>{{ p.items.length ? `${p.items.length} 樣` : '空的' }}</small></h4>
      <ul v-if="p.items.length" class="stock-list">
        <li v-for="x in p.items" :key="x.id">
          <span class="exp" :class="stockState(x)">{{ x.days == null ? x.kind : expText(x.days) }}</span><b>{{ x.name }}</b>
          <small>{{ [x.qty, x.exp, x.noExp ? '沒登記到期日' : '', x.note].filter(Boolean).join('・') }}</small>
        </li>
      </ul>
    </section>
  </template>
</template>
