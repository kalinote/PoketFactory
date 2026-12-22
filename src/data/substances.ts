import { SUBSTANCES, type SubstanceId, type SubstanceDefinition } from './species'
export { SUBSTANCES, type SubstanceId, type SubstanceDefinition, type TransportId } from './species'
import type { Amounts, EvaluatedMaterial } from '@/core/types/material'
import { AMBIENT_TEMP, P_ATM_BAR } from '@/data/balance'

// 5-Stage Multi-Dimensional Main Progression (Step 1 v28)
// ===== Unified Substance, Form, Tag & Real-Time Phase Engine (v1) =====
const K_ZERO = 273.15

export const AMBIENT_K = AMBIENT_TEMP + K_ZERO
// 298.15 K
export const P_ATM_ABS = P_ATM_BAR
// 1.01325 bar_abs

export function cToK(c: number) {
  return (typeof c === 'number' && Number.isFinite(c) ? c : AMBIENT_TEMP) + K_ZERO
}

export function kToC(k: number) {
  return (typeof k === 'number' && Number.isFinite(k) ? k : AMBIENT_K) - K_ZERO
}

export const SUBSTANCE_LIST = Object.keys(SUBSTANCES)

// Only non-transport aliases need an explicit mapping.
export const SUBSTANCE_ALIASES: Record<string, SubstanceId> = {
  ice: 'h2o',
  iron_ingot: 'fe',
  copper_ingot: 'cu',
  lead_ingot: 'pb',
  iron_ore: 'fe2o3',
  copper_ore: 'cufes2',
  galena_ore: 'pbs',
  coal: 'c',
  methanol: 'ch3oh',
}
for (const [id, def] of Object.entries(SUBSTANCES)) {
  for (const key of [id, def.liquid?.key, def.gas?.key]) {
    if (!key) continue
    if (Object.hasOwn(SUBSTANCE_ALIASES, key) && SUBSTANCE_ALIASES[key] !== id)
      throw new Error('物质别名冲突 ' + key)
    SUBSTANCE_ALIASES[key] = id as SubstanceId
  }
}

export function resolveSubstanceId(key: string) {
  return Object.hasOwn(SUBSTANCE_ALIASES, key) ? (SUBSTANCE_ALIASES[key] ?? null) : null
}

export function specificHeat(s: SubstanceDefinition, kind: 'solid' | 'liquid' | 'gas') {
  return s.cp[kind] / s.molarMass
}

// Base item forms (shape & craft geometry orthogonal to material composition)
interface Form {
  id: string
  name: string
  shape: string
  stdVolL: number
  craftMult?: number
  isAssembly?: boolean
}
export const FORMS: Readonly<Record<string, Form> & Record<'gear', Form>> = {
  chunk: { id: 'chunk', name: '矿块', shape: 'ore', stdVolL: 0.2, craftMult: 1.0 },
  ingot: { id: 'ingot', name: '锭', shape: 'ingot', stdVolL: 0.08, craftMult: 1.1 },
  gear: { id: 'gear', name: '齿轮', shape: 'gear', stdVolL: 0.16, craftMult: 1.35 },
  circuit: { id: 'circuit', name: '电路板', shape: 'circuit', stdVolL: 0.12, isAssembly: true },
  core: { id: 'core', name: '智能核心', shape: 'core', stdVolL: 0.28, isAssembly: true },
}

export const FORM_LIST = Object.keys(FORMS)

// Thin override table for rare vernacular names or nonlinear alloy synergy
export const ENTITY_OVERRIDES: {
  match(form: string, comp: Amounts, primarySub: string, entity: EvaluatedMaterial): boolean
  apply(entity: EvaluatedMaterial): void
}[] = [
  {
    match: (form, comp, primarySub) => form === 'gear' && primarySub === 'h2o' && (comp.h2o || 0) >= 0.9,
    apply: (ev) => {
      ev.label = '冰'
      ev.fullName = '冰齿轮'
    },
  },
  {
    match: (_form, comp) => (comp.fe || 0) >= 0.12 && (comp.cu || 0) >= 0.12,
    apply: (ev) => {
      ev.strength = Math.min(100, Math.round(ev.strength * 1.25))
      ev.value = Math.round(ev.value * 1.25)
    },
  },
]

export const TAG_LABELS: Record<string, string> = {
  cryogenic: '低温',
  refractory: '耐热',
  high_strength: '高强',
  conductive: '良导',
  composite: '复合',
  metallic: '金属',
}
