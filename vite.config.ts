import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// base './'：build 出來的 dist 可以直接當 claude.ai artifact 發布（相對路徑）
export default defineConfig({
  base: './',
  plugins: [vue()],
})
