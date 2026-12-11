import { inject, type InjectionKey } from 'vue'
import type { OfficeApi } from '../three'

// 3D 引擎的導覽動作（切樓層、開視窗、音效）；資料請用 useOfficeStore()
export const OfficeKey: InjectionKey<OfficeApi> = Symbol('office')

export function useOffice() {
  const office = inject(OfficeKey)
  if (!office) throw new Error('useOffice() 要在 App 掛好引擎之後才能用')
  return office
}
