import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from "./vite.config.ts"

export default mergeConfig(viteConfig, defineConfig({
  test: {
    testTimeout: 30000, // 流程測試會真的跑 git，電腦忙的時候 5 秒不夠
    environment: 'happy-dom',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    restoreMocks: true,
  },
}))
