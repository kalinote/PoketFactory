import type { ItemId } from '@/data/items'
/** Keys in a mixture can refer to substances, fluid entries or v1 aliases. */
export type Amounts = Record<string, number>
export type FluidKind = 'liquid' | 'gas'
export interface Material {
  sealBar?: number
  origin?: 'machined' | 'cast'
  kind?: 'canister' | 'package'
  form?: string
  comp?: Amounts
  primarySub?: string | null
  fullName?: string
  label?: string
  formula?: string
  color?: string
  shape?: string
  stroke?: string
  meltK?: number
  meltC?: number
  solidTemp?: number
  density?: number
  cp?: number
  massG?: number
  strength?: number
  conductivity?: number
  value?: number
  tags?: string[]
  isAlloy?: boolean
  items?: Item[]
  fluids?: Amounts
  fluidKind?: FluidKind
  temp?: number
}

/** Fully evaluated values used for reactions, item rendering and mission scoring. */
export interface EvaluatedMaterial extends Material {
  form: string
  comp: Amounts
  primarySub: string | null
  fullName: string
  label: string
  formula: string
  color: string
  meltK: number
  meltC: number
  density: number
  cp: number
  massG: number
  strength: number
  conductivity: number
  value: number
  isAlloy: boolean
  tags: string[]
}

export interface Item {
  type: ItemId
  temp: number
  mat?: Material | null
  meltProg?: number
  moved?: boolean
  amount?: number
  massG?: number
  comp?: Amounts
  form?: string
}

export interface BeltItem extends Item {
  progress: number
  fromDir: number
}

export type EntityInput = Partial<Omit<Item, 'type'>> & { type?: string } & Pick<Material, 'form' | 'comp'>
type Limits = { min?: number; max?: number }
export interface EntityPredicate {
  item?: string
  form?: string
  where?: {
    meltC?: Limits
    meltK?: Limits
    strength?: Limits
    conductivity?: Limits
    primary?: string
    isAlloy?: boolean
    tags?: string[]
  }
}
