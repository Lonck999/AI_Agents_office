<script setup lang="ts">
// 廚師的食譜本（只看）：點菜名展開材料、步驟和每次的檢討。記食譜、記心得都在 Telegram 跟 Claude 說
import { computed, ref } from 'vue'
import { LOG_PARTS, cookLine, findRecipes, nextTip, safeUrl } from '../../domain/cook'
import { useOfficeStore } from '../../stores/office'

const store = useOfficeStore()
const word = ref('')
const list = computed(() => findRecipes(store.cook, word.value))
</script>

<template>
  <h3 id="sheetTitle">廚師</h3>
  <p class="ro">{{ cookLine(store.cook) }}。發現食譜、做完菜的心得，在 Telegram 跟 Claude 說。</p>
  <template v-if="store.cook?.recipes.length">
    <input v-model="word" type="search" class="stock-find" placeholder="找食譜：菜名、材料" aria-label="找食譜">
    <p v-if="!list.length" class="ro">找不到「{{ word.trim() }}」。</p>
    <details v-for="r in list" :key="r.id" class="recipe">
      <summary>
        <b>{{ r.name }}</b><small>{{ r.logs.length ? `做過 ${r.logs.length} 次` : '還沒做過' }}</small>
        <span v-if="nextTip(r)" class="tip">下次這樣改：{{ nextTip(r) }}</span>
      </summary>
      <template v-if="r.logs.length">
        <h4>做菜紀錄</h4>
        <dl v-for="(l, i) in [...r.logs].reverse()" :key="i" class="cook-log">
          <dt class="day">第 {{ r.logs.length - i }} 次・{{ l.date }}</dt>
          <template v-for="[k, label] in LOG_PARTS" :key="k"><template v-if="l[k]"><dt>{{ label }}</dt><dd>{{ l[k] }}</dd></template></template>
        </dl>
      </template>
      <template v-if="r.ings.length"><h4>材料<small v-if="r.serves">（{{ r.serves }}）</small></h4><ul><li v-for="(x, i) in r.ings" :key="i">{{ x }}</li></ul></template>
      <template v-if="r.steps.length"><h4>步驟</h4><ol><li v-for="(x, i) in r.steps" :key="i">{{ x }}</li></ol></template>
      <p v-if="r.note" class="ro">{{ r.note }}</p>
      <p v-if="safeUrl(r.url)"><a :href="safeUrl(r.url)" target="_blank" rel="noopener noreferrer">看來源</a></p>
    </details>
  </template>
</template>
