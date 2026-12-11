// 在 claude.ai 裡用真的 window.claude；本機 dev 沒有就掛上假的
export async function ensureRuntime() {
  if (window.claude) return
  if (import.meta.env.DEV) {
    const { mockRuntime } = await import('./mock')
    window.claude = mockRuntime
    console.info('[bear-office] 使用本機假 runtime（localStorage）')
  }
}
