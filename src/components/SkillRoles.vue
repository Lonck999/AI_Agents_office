<script setup lang="ts">
// 1F 服務大廳：本機裝的 skill（~/.claude/skills）各適合哪些角色。SA 切小功能時只能從勾過的指派（2026-12-28）
import { onMounted, ref } from 'vue'
import { api } from '../runtime/api'
import { ROLE_NAME } from '../domain/floors'
import type { DevRole } from '../domain/types'

interface Skill { name: string; description: string; roles: DevRole[] }
const roles = ref<DevRole[]>([]), skills = ref<Skill[]>([]), err = ref(''), loaded = ref(false)

onMounted(async () => {
  try { const r = await api<{ roles: DevRole[]; skills: Skill[] }>('/skills'); roles.value = r.roles; skills.value = r.skills }
  catch (e) { err.value = (e as Error).message } finally { loaded.value = true }
})
async function toggle(s: Skill, r: DevRole) {
  const next = s.roles.includes(r) ? s.roles.filter(x => x !== r) : [...s.roles, r]
  const before = s.roles; s.roles = next; err.value = ''
  try { await api('/skills', { name: s.name, roles: next }) } catch (e) { s.roles = before; err.value = (e as Error).message }
}
</script>

<template>
  <h4>Skill 分給哪些角色</h4>
  <p class="ro">這台電腦裝在 ~/.claude/skills 的 skill。勾適合的角色，SA 切小功能時會從勾過的裡面挑這次用得到的，指派給那個人；沒勾的不會給任何人用。</p>
  <p v-if="err" class="ro err" role="alert">{{ err }}</p>
  <p v-else-if="loaded && !skills.length" class="ro">這台電腦還沒有裝 skill。</p>
  <ul v-else class="skill-roles">
    <li v-for="s in skills" :key="s.name">
      <div><strong>{{ s.name }}</strong><small>{{ s.description }}</small></div>
      <div class="row">
        <label v-for="r in roles" :key="r" class="chip" :class="{ on: s.roles.includes(r) }">
          <input type="checkbox" :checked="s.roles.includes(r)" @change="toggle(s, r)">{{ ROLE_NAME[r] }}
        </label>
      </div>
    </li>
  </ul>
</template>
