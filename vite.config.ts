import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// base './'：build 出來的 dist 可以直接當 claude.ai artifact 發布（相對路徑）
export default defineConfig({
  base: './',
  plugins: [vue()],
  // 本機版：/api 轉給後端（server/index.ts，npm run dev 會一起開）
  server: { proxy: { '/api': { target: 'http://127.0.0.1:5180' } } },
})
