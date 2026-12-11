<script setup lang="ts">
// 檔案室：專案做完的任務。完成當天掛在任務牆，隔天收進這裡，照專案分卷宗
import { computed } from 'vue'
import { archivedSteps, fmt } from '../../domain/rules'
import { useOfficeStore } from '../../stores/office'
import CoinTag from '../CoinTag.vue'

const store = useOfficeStore()
const files = computed(() => {
  const by = new Map<string, { name: string; closed: boolean; rows: ReturnType<typeof archivedSteps> }>()
  for (const t of archivedSteps(store.projects)) {
    const f = by.get(t.p.id) || { name: t.p.name, closed: t.p.status === 'closed', rows: [] }
    f.rows.push(t); by.set(t.p.id, f)
  }
  return [...by.values()]
})
const total = computed(() => files.value.reduce((n, f) => n + f.rows.length, 0))
</script>

<template>
  <h3 id="sheetTitle">檔案室</h3>
  <p class="ro">專案做完的任務：完成當天掛在任務牆，隔天就收進這裡。共 {{ total }} 份。</p>
  <p v-if="!total" class="ro">還沒有歸檔的任務。</p>
  <template v-for="f in files" :key="f.name">
    <h4>{{ f.name }}<template v-if="f.closed">（已結案）</template>・{{ f.rows.length }} 份</h4>
    <ul class="tasks filed">
      <li v-for="t in f.rows" :key="t.i">
        <div class="tt">
          <a v-if="t.s.url" :href="t.s.url" target="_blank" rel="noopener">{{ t.s.title }}</a>
          <span v-else>{{ t.s.title }}</span>
        </div>
        <div class="tm">
          <span>{{ t.s.doneAt ? fmt(t.s.doneAt) + ' 完成' : t.s.target ? '目標 ' + t.s.target.slice(5).replace('-', '/') : '完成' }}</span>
          <CoinTag v-if="t.s.coins" :n="t.s.coins" label="" />
        </div>
      </li>
    </ul>
  </template>
</template>
