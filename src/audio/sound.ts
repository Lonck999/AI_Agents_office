// 音效：Web Audio 即時合成的泡泡聲、叮咚、金幣。不放背景音樂（使用者要求拿掉）
export type SoundMode = 'fx' | 'off'
export type SoundName = 'pop' | 'click' | 'big' | 'tick' | 'ding' | 'yay' | 'coin'

export interface Sound {
  readonly mode: SoundMode
  play(name: string): void
  cycle(): void
  dispose(): void
}

type Harm = [number, number][]
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12)

export function createSound(onChange: () => void): Sound {
  let ac: AudioContext | null = null, fxBus: GainNode
  let mode: SoundMode = 'fx'
  try { if (localStorage.getItem('jo_sound') === 'off') mode = 'off' } catch { /* 無痕模式 */ }

  function init(): AudioContext | null {
    if (ac) return ac
    const AC = window.AudioContext || (window as any).webkitAudioContext
    if (!AC) return null
    try { ac = new AC() as AudioContext } catch { return null }
    const master = ac.createGain(); master.gain.value = .9; master.connect(ac.destination)
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3; comp.connect(master)
    fxBus = ac.createGain(); fxBus.gain.value = .5; fxBus.connect(comp)
    return ac
  }
  function voice(a: AudioContext, t: number, f: number, harm: Harm, att: number, dec: number, gain: number) {
    const g = a.createGain()
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + att); g.gain.exponentialRampToValueAtTime(.0001, t + att + dec * 5)
    g.connect(fxBus)
    harm.forEach(([k, amp]) => {
      const o = a.createOscillator(); o.frequency.value = f * k
      const og = a.createGain(); og.gain.value = amp; o.connect(og); og.connect(g)
      o.start(t); o.stop(t + att + dec * 5 + .05)
    })
  }
  function bubble(a: AudioContext, f0: number, f1: number, dur: number, gain: number, pan: number) {
    const t = a.currentTime + .005, o = a.createOscillator(), g = a.createGain()
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur)
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .004); g.gain.exponentialRampToValueAtTime(.0001, t + dur + .08)
    let out: AudioNode = g
    if (pan) { const p = a.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p }
    o.connect(g); out.connect(fxBus); o.start(t); o.stop(t + dur + .1)
  }
  function chime(a: AudioContext, notes: number[], gain: number) {
    const t = a.currentTime + .01
    notes.forEach((m, k) => voice(a, t + k * .07, hz(m), [[1, 1], [2, .3]], .002, .25, gain))
  }
  const fx: Record<SoundName, (a: AudioContext) => void> = {
    pop: a => bubble(a, 500, 1400, .12, .5, -.1),
    click: a => bubble(a, 700, 1700, .09, .35, .2),
    big: a => bubble(a, 380, 1100, .16, .55, 0),
    tick: a => {
      const t = a.currentTime + .005, o = a.createOscillator(), g = a.createGain()
      o.frequency.value = 2200; g.gain.setValueAtTime(.25, t); g.gain.exponentialRampToValueAtTime(.0001, t + .04)
      o.connect(g); g.connect(fxBus); o.start(t); o.stop(t + .05)
    },
    ding: a => chime(a, [84, 88], .35),
    yay: a => chime(a, [79, 84, 88, 91], .38),
    coin: a => { chime(a, [88, 95], .3); setTimeout(() => { try { chime(a, [91, 98], .28) } catch { /* 已關閉 */ } }, 140) },
  }

  function play(name: string) {
    if (mode === 'off' || !ac || ac.state !== 'running') return
    try { fx[name as SoundName]?.(ac) } catch { /* 音效失敗不影響操作 */ }
  }
  function cycle() {
    mode = mode === 'fx' ? 'off' : 'fx'
    try { localStorage.setItem('jo_sound', mode) } catch { /* 無痕模式 */ }
    if (mode !== 'off') init()?.resume()
    onChange()
    play('click')
  }
  // 瀏覽器規定第一次互動後才能出聲
  const unlock = () => { if (mode !== 'off') init()?.resume().catch(() => {}) }
  const onVisible = () => { if (!ac) return; if (document.hidden) ac.suspend(); else if (mode !== 'off') ac.resume() }
  const onInput = (e: Event) => { if ((e.target as HTMLInputElement | null)?.type === 'password') play('tick') }
  addEventListener('pointerdown', unlock, { once: true, capture: true })
  addEventListener('keydown', unlock, { once: true, capture: true })
  document.addEventListener('visibilitychange', onVisible)
  document.addEventListener('input', onInput)

  return {
    get mode() { return mode },
    play, cycle,
    dispose() {
      removeEventListener('pointerdown', unlock, { capture: true })
      removeEventListener('keydown', unlock, { capture: true })
      document.removeEventListener('visibilitychange', onVisible)
      document.removeEventListener('input', onInput)
      ac?.close()
    },
  }
}
