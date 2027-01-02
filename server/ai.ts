// 連接使用者自己的 AI：訂閱方案（Claude Code / Codex / Gemini CLI 登入）或 API key
// 訂閱方案沒有 API key，只能叫官方 CLI 在本機跑；API key 則直接打各家 API
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Config, KeyProvider, Provider } from './config.ts'
import { claudeJSONDone, run, version } from './run.ts'
import { apiTokens, claudeUse, currentUser, report } from './usage.ts'
import type { AiUse } from '../src/domain/usage.ts'

export const PROVIDERS: { id: Provider; name: string; kind: 'cli' | 'key'; hint: string }[] = [
  { id: 'claude-code', name: 'Claude（Claude Code 訂閱）', kind: 'cli', hint: '安裝 Claude Code 後在終端機跑 claude，照指示登入你的 Claude 帳號' },
  { id: 'codex', name: 'ChatGPT（Codex CLI 訂閱）', kind: 'cli', hint: '安裝 Codex CLI（npm i -g @openai/codex）後跑 codex login' },
  { id: 'gemini-cli', name: 'Gemini（Gemini CLI）', kind: 'cli', hint: '安裝 Gemini CLI（npm i -g @google/gemini-cli）後跑 gemini 登入 Google 帳號' },
  { id: 'anthropic', name: 'Anthropic API key', kind: 'key', hint: '到 console.anthropic.com 產生 API key（按用量計費）' },
  { id: 'openai', name: 'OpenAI API key', kind: 'key', hint: '到 platform.openai.com 產生 API key（按用量計費）' },
  { id: 'google', name: 'Google AI Studio API key', kind: 'key', hint: '到 aistudio.google.com 產生 API key' },
]
/** API key 版預設用的模型，可以在 data/config.json 的 ai.model 改 */
export const DEFAULT_MODEL: Record<KeyProvider, string> = { anthropic: 'claude-sonnet-5-5', openai: 'gpt-4.1-mini', google: 'gemini-2.5-flash' }

/** 特別指定模型的角色，其他人用 Claude Code 的預設模型。技術規劃想錯，後面寫程式、審查、測試都要重來，叫的次數又少，所以用最強的（2027-01-02 局長同意） */
export const ROLE_MODEL: Record<string, string> = { sa: 'claude-fable-5-2' }
/** 這個角色要指定哪個模型；undefined＝用預設 */
export const modelFor = (cfg: Config, who = currentUser()): string | undefined => (who && (cfg.models?.[who] ?? ROLE_MODEL[who])) || undefined

export interface Detected { id: Provider; installed: boolean; version?: string | null; loggedIn?: boolean | null; hasKey?: boolean }

/** 偵測每個 AI 的狀態：CLI 有沒有裝、有沒有登入；API key 有沒有填 */
export async function detect(cfg: Config): Promise<Detected[]> {
  const [cv, xv, gv] = await Promise.all([version('claude'), version('codex'), version('gemini')])
  let claudeIn: boolean | null = null
  if (cv) { const r = await run('claude', ['auth', 'status'], { timeout: 10000 }); try { claudeIn = !!JSON.parse(r.out).loggedIn } catch { claudeIn = null } }
  let codexIn: boolean | null = null
  if (xv) { const r = await run('codex', ['login', 'status'], { timeout: 10000 }); codexIn = r.ok && /logged in/i.test(r.out + r.err) }
  return [
    { id: 'claude-code', installed: !!cv, version: cv, loggedIn: claudeIn },
    { id: 'codex', installed: !!xv, version: xv, loggedIn: codexIn },
    { id: 'gemini-cli', installed: !!gv, version: gv, loggedIn: null }, // Gemini CLI 沒有查登入的指令，要靠「測試」
    ...(['anthropic', 'openai', 'google'] as const).map(id => ({ id, installed: true, hasKey: !!cfg.keys?.[id] })),
  ]
}

function fail(msg: string): never { throw new Error(msg) }

/** 用選定的 AI 回一段文字（交流區擬稿、測試連線都走這裡） */
export async function sample(cfg: Config, prompt: string, chosen: Provider | undefined = cfg.ai?.provider, opts: { timeout?: number; maxTokens?: number } = {}): Promise<string> {
  const timeout = opts.timeout ?? 180000
  const provider: Provider = chosen || fail('還沒選 AI。')
  const t0 = Date.now(), use: Partial<AiUse> = {}
  let ok = false
  const done = (text: string) => { ok = true; return text }
  const quiet = mkdtempSync(join(tmpdir(), 'office-ai-')) // 在空資料夾跑，CLI 不會讀到任何專案設定
  // 提示一律從 stdin 傳：PR 的 diff 可能很長，放在參數裡會超過系統上限
  try {
    if (provider === 'claude-code') {
      // 用 json 輸出：收到完整結果就結束，不用等行程自己關（見 run.ts 的 doneWhen）
      const once = async (model?: string) => {
        const r = await run('claude', ['-p', '--output-format', 'json', '--tools', '', '--no-session-persistence', ...(model ? ['--model', model] : [])],
          { timeout: Math.max(1000, timeout - (Date.now() - t0)), cwd: quiet, input: prompt, doneWhen: claudeJSONDone })
        if (!r.ok) fail('Claude Code 沒有回應：' + (r.err || r.out).trim().slice(0, 300))
        let j: { result?: string; is_error?: boolean } = {}
        try { j = JSON.parse(r.out) } catch { fail('Claude Code 沒有回應：' + r.out.trim().slice(0, 300)) }
        Object.assign(use, claudeUse(j as Record<string, unknown>))
        return j.is_error ? fail('Claude Code 出錯了：' + (j.result || '').slice(0, 300)) : (j.result || '').trim()
      }
      const model = modelFor(cfg)
      if (!model) return done(await once())
      try { return done(await once(model)) } catch (e) {
        // 指定的模型叫不動（額度用完、太忙）就改用預設的，不要讓專案停在這裡；時間快用完就不重試
        if (timeout - (Date.now() - t0) < timeout / 3) throw e
        console.error(`[office] ${model} 叫不動，改用預設模型：`, (e as Error).message)
        return done(await once())
      }
    }
    if (provider === 'codex') {
      const out = join(quiet, 'last.txt')
      const r = await run('codex', ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--output-last-message', out, '-'], { timeout, cwd: quiet, input: prompt })
      if (!r.ok) fail('Codex 沒有回應：' + (r.err || r.out).trim().slice(-300))
      return done(readFileSync(out, 'utf8').trim())
    }
    if (provider === 'gemini-cli') {
      const r = await run('gemini', ['--skip-trust', '-p', '請依照上面的內容回答。', '-o', 'text'], { timeout, cwd: quiet, input: prompt })
      return r.ok ? done(r.out.trim()) : fail('Gemini CLI 沒有回應：' + (r.err || r.out).trim().slice(0, 300))
    }
    const key = cfg.keys?.[provider] || fail('還沒填 API key。')
    const model = (cfg.ai?.provider === provider && cfg.ai?.model) || DEFAULT_MODEL[provider]
    use.model = model
    if (provider === 'anthropic') {
      const j = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        { model, max_tokens: opts.maxTokens ?? 1024, messages: [{ role: 'user', content: prompt }] }, timeout)
      use.tokens = apiTokens(provider, j)
      return done((j.content || []).map((c: { text?: string }) => c.text || '').join('').trim())
    }
    if (provider === 'openai') {
      const j = await post('https://api.openai.com/v1/chat/completions', { authorization: 'Bearer ' + key },
        { model, messages: [{ role: 'user', content: prompt }] }, timeout)
      use.tokens = apiTokens(provider, j)
      return done(String(j.choices?.[0]?.message?.content || '').trim())
    }
    const j = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key },
      { contents: [{ parts: [{ text: prompt }] }] }, timeout)
    use.tokens = apiTokens(provider, j)
    return done(String(j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '').trim())
  } finally {
    report({ ...use, ok, secs: Math.round((Date.now() - t0) / 1000) })
    rmSync(quiet, { recursive: true, force: true })
  }
}

async function post(url: string, headers: Record<string, string>, body: unknown, timeout = 180000) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) fail(`API 回錯誤 ${r.status}：` + String(j?.error?.message || j?.error || '').slice(0, 200))
  return j
}

/** 測試連線：請 AI 回「收到」，有回就算通 */
export async function test(cfg: Config, provider: Provider) {
  const text = await sample(cfg, '這是連線測試。請只回覆兩個字：收到', provider)
  if (!text) fail('AI 有回應但內容是空的。')
  return text.slice(0, 80)
}
