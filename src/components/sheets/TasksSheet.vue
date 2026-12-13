<script setup lang="ts">
// 任務牆（點電視上方的招牌）：這個科所有案子的現況，和每個角色手上的任務
import { computed } from 'vue'
import { DEV_STATUS, ROLE_NAME, STAGE_TEXT } from '../../domain/flow'
import { useOfficeStore } from '../../stores/office'
import { useOffice } from '../../composables/useOffice'

const props = defineProps<{ dept: string }>()
const store = useOfficeStore()
const office = useOffice()
const flows = computed(() => store.flows.filter(f => f.dept === props.dept).slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
const done = (f: (typeof flows.value)[number]) => f.dev?.tasks.filter(t => t.status === 'done').length || 0
</script>

<template>
  <h3 id="sheetTitle">{{ dept }}科 任務牆</h3>
  <p v-if="!flows.length" class="hint">這個科還沒有案子。到 1F 佈告欄發一個新專案，PM 和 SA 會接手。</p>
  <section v-for="f in flows" :key="f.id" class="wall-flow">
    <h4>「{{ f.project }}」<span class="when">{{ STAGE_TEXT[f.stage] }}<template v-if="f.dev">・{{ done(f) }}/{{ f.dev.tasks.length }} 完成</template></span></h4>
    <p v-if="f.busy" class="hint">{{ f.busy }}</p>
    <p v-if="f.error" class="note">{{ f.error }}</p>
    <p v-if="f.dev?.pr" class="hint">PR：<a :href="f.dev.pr" target="_blank" rel="noopener noreferrer">{{ f.dev.pr }}</a></p>
    <ul v-if="f.dev?.tasks.length" class="role-tasks">
      <li v-for="t in f.dev.tasks" :key="t.id">
        <span class="st" :class="t.status">{{ DEV_STATUS[t.status] }}</span>
        <button class="btn link-plain" type="button" @click="office.openRole(dept, t.role)">{{ ROLE_NAME[t.role] }}</button>
        {{ t.title }}<small v-if="t.status === 'waiting' && t.waitFor">・等{{ ROLE_NAME[t.waitFor] }}</small>
      </li>
    </ul>
    <p v-else class="hint">還沒分工：架構同意後，SA 會把工作拆給大家。</p>
  </section>
</template>
