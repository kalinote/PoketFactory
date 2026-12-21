import type {
  Amounts,
  EntityInput,
  EntityPredicate,
  EvaluatedMaterial,
  Material,
} from '@/core/types/material'
import { AMBIENT_TEMP } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ENTITY_OVERRIDES, FORMS, P_ATM_ABS, SUBSTANCES, TAG_LABELS, cToK, kToC } from '@/data/substances'
import {
  getSubstancePhasePointsK,
  normalizeComp,
  resolveSubstanceId,
} from '@/simulation/chemistry/substances'

// Infer base form & canonical substance composition for any item instance
function inferEntityFormAndComp(itemObj: EntityInput | string): { form: string; comp: Amounts } {
  if (!itemObj) return { form: 'chunk', comp: { fe: 1 } }
  if (typeof itemObj === 'string') {
    itemObj = { type: itemObj }
  }
  if (itemObj.form && itemObj.comp) {
    return {
      form: itemObj.form && FORMS[itemObj.form] ? itemObj.form : 'gear',
      comp: normalizeComp(itemObj.comp),
    }
  }
  const t = itemObj.type ?? ''
  if (itemObj.mat && itemObj.mat.comp) {
    const form = itemObj.form && FORMS[itemObj.form] ? itemObj.form : FORMS[t] ? t : 'gear'
    return { form, comp: normalizeComp(itemObj.mat.comp) }
  }
  if (t === 'gear') return { form: 'gear', comp: { fe: 1 } }
  if (t === 'iron_ingot') return { form: 'ingot', comp: { fe: 1 } }
  if (t === 'copper_ingot') return { form: 'ingot', comp: { cu: 1 } }
  if (t === 'lead_ingot') return { form: 'ingot', comp: { pb: 1 } }
  if (t === 'circuit') return { form: 'circuit', comp: { cu: 0.6, fe: 0.4 } }
  if (t === 'core') return { form: 'core', comp: { cu: 0.5, fe: 0.5 } }
  const sid = resolveSubstanceId(t)
  if (sid) return { form: 'chunk', comp: { [sid]: 1 } }
  return { form: 'chunk', comp: { fe: 1 } }
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const h = (hex || '#94a3b8').replace('#', '')
  const n = parseInt(
    h.length === 3
      ? h
          .split('')
          .map((x) => x + x)
          .join('')
      : h,
    16,
  )
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function cloneSolidMat(mat: Material | undefined | null): Material | null {
  if (!mat || typeof mat !== 'object') return null
  if (mat.kind === 'package') {
    return {
      kind: 'package',
      items: (mat.items || []).map((it) => ({
        type: it.type,
        temp: typeof it.temp === 'number' ? it.temp : AMBIENT_TEMP,
        mat: cloneSolidMat(it.mat),
      })),
    }
  }
  if (mat.kind === 'canister') {
    return {
      kind: 'canister',
      fluidKind: mat.fluidKind || 'liquid',
      fluids: { ...(mat.fluids || {}) },
      temp: typeof mat.temp === 'number' ? mat.temp : AMBIENT_TEMP,
    }
  }
  if (mat.comp) {
    return { ...mat, form: mat.form || 'gear', comp: { ...mat.comp } }
  }
  return { ...mat }
}

// Unified property, naming, color & tag evaluator for ANY solid entity
export function evalSolidEntity(itemObj: EntityInput | string, pAbsBar = P_ATM_ABS): EvaluatedMaterial {
  if (itemObj && typeof itemObj === 'object' && itemObj.type === 'package') {
    const items =
      itemObj.mat && itemObj.mat.kind === 'package' && Array.isArray(itemObj.mat.items)
        ? itemObj.mat.items
        : []
    const n = items.length
    let massG = 200
    let value = 0
    const names = new Set<string>()
    for (const it of items) {
      const evI = evalSolidEntity(it, pAbsBar)
      massG += evI.massG || 500
      value += evI.value || 0
      names.add(evI.fullName)
    }
    const fullName =
      n === 0 ? '空货包' : names.size === 1 ? `货包(${Array.from(names)[0]}×${n})` : `混合货包(×${n})`
    return {
      form: 'package',
      comp: {},
      primarySub: null,
      isAlloy: false,
      label: '货包',
      formula: `×${n}`,
      fullName,
      color: '#d97706',
      meltK: cToK(2400),
      meltC: 2400,
      density: 2.0,
      cp: 0.6,
      massG,
      strength: 50,
      conductivity: 0.05,
      value,
      tags: [],
    }
  }
  if (itemObj && typeof itemObj === 'object' && itemObj.type === 'canister') {
    const cMat = itemObj.mat && itemObj.mat.kind === 'canister' ? itemObj.mat : null
    const fluids = cMat && cMat.fluids ? cMat.fluids : {}
    const fKind = cMat && cMat.fluidKind ? cMat.fluidKind : 'liquid'
    const entries = Object.entries(fluids)
      .filter(([k, v]) => v > 1e-4 && FLUIDS[k])
      .sort((a, b) => b[1] - a[1])
    const total = entries.reduce((s, [, v]) => s + v, 0)
    const pKey = entries[0]?.[0] ?? null
    const pDef = pKey ? FLUIDS[pKey] : null
    const amtStr = fKind === 'gas' ? `${Math.round(total)}SL` : `${total.toFixed(1)}L`
    const fullName = !pDef
      ? '空流体罐'
      : entries.length === 1
        ? `${pDef.name}罐(${amtStr})`
        : `混合${fKind === 'gas' ? '气' : '液'}罐(${amtStr})`
    const massG = Math.round(
      350 +
        entries.reduce(
          (s, [k, v]) => s + v * ((FLUIDS[k] && FLUIDS[k].density) || 1) * (fKind === 'gas' ? 1 : 1000),
          0,
        ),
    )
    return {
      form: 'canister',
      comp: {},
      primarySub: pKey,
      isAlloy: false,
      label: pDef ? pDef.name : '流体罐',
      formula: pDef ? pDef.formula || 'CAN' : 'CAN',
      fullName,
      color: pDef ? pDef.color : '#38bdf8',
      meltK: cToK(2400),
      meltC: 2400,
      density: 4.5,
      cp: 0.5,
      massG,
      strength: 70,
      conductivity: 0.1,
      value: 0,
      tags: [],
    }
  }
  const { form, comp } = inferEntityFormAndComp(itemObj)
  const fDef = FORMS[form] || FORMS.gear
  const entries = Object.entries(comp).sort((a, b) => b[1] - a[1])
  const primarySub = entries[0]?.[0] ?? 'fe'
  const pDef = SUBSTANCES[primarySub] || SUBSTANCES.fe

  let r = 0,
    g = 0,
    b = 0
  let meltKSum = 0,
    densitySum = 0,
    cpSum = 0,
    strSum = 0,
    condSum = 0,
    valSum = 0
  for (const [sid, w] of entries) {
    const s = SUBSTANCES[sid] || SUBSTANCES.fe
    const pts = getSubstancePhasePointsK(sid, pAbsBar)
    const [cr, cg, cb] = hexToRgbTuple(s.color.solid)
    r += cr * w
    g += cg * w
    b += cb * w
    meltKSum += pts.meltK * w
    densitySum += (s.density.solid || 2.0) * w
    cpSum += ((s.cp.solid || 30) / Math.max(1, s.molarMass || 30)) * w // J/(g·K)
    strSum += (s.solidProps ? s.solidProps.strength : 20) * w
    condSum += (s.solidProps ? s.solidProps.conductivity : 0.05) * w
    valSum += (s.baseValue || 12) * w
  }

  const isAlloy = (entries[1]?.[1] ?? 0) >= 0.12
  const color =
    '#' +
    [r, g, b]
      .map((v) =>
        Math.max(0, Math.min(255, Math.round(v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  let label, formula
  if (!isAlloy) {
    label = pDef.name
    formula = pDef.formula
  } else {
    const top2 = entries.slice(0, 2)
    label =
      top2.map(([sid]) => (SUBSTANCES[sid] || pDef).name).join('') + (entries.length > 2 ? '复合' : '合金')
    formula = top2.map(([sid, w]) => `${(SUBSTANCES[sid] || pDef).formula}${Math.round(w * 100)}`).join('/')
  }

  let fullName
  if (fDef.isAssembly) {
    fullName = fDef.name
  } else if (form === 'chunk') {
    fullName = pDef.name
  } else {
    fullName = `${label}${fDef.name}`
  }

  const meltK = +meltKSum.toFixed(2)
  const meltC = Math.round(kToC(meltK))
  const solidTemp = Math.round(Math.max(-120, Math.min(120, meltC - 10)))
  const ev: EvaluatedMaterial = {
    form,
    comp,
    primarySub,
    label,
    fullName,
    formula,
    color: fDef.isAssembly ? ITEMS[form]?.color || color : color,
    stroke: pDef.stroke || '#334155',
    shape: fDef.shape,
    meltK,
    meltC,
    solidTemp,
    density: +densitySum.toFixed(2),
    cp: +cpSum.toFixed(3),
    massG: Math.round((fDef.stdVolL || 0.16) * 1000 * densitySum),
    strength: Math.round(strSum),
    conductivity: +condSum.toFixed(3),
    value: Math.max(6, Math.round(valSum * (fDef.craftMult || 1))),
    isAlloy,
    tags: [],
  }

  // Apply thin override rules (only for vernacular names or nonlinear alloy bonuses)
  for (const ov of ENTITY_OVERRIDES) {
    if (ov.match(form, comp, primarySub, ev)) ov.apply(ev)
  }

  // Auto-derive physical property tags (never hardcoded per item ID)
  const tags = []
  if (ev.meltC <= 0) tags.push('cryogenic')
  if (ev.meltC >= 1000) tags.push('refractory')
  if (ev.strength >= 70) tags.push('high_strength')
  if (ev.conductivity >= 0.4) tags.push('conductive')
  if (ev.isAlloy) tags.push('composite')
  if ((pDef.solidProps?.conductivity || 0) >= 0.3) tags.push('metallic')
  ev.tags = tags
  return ev
}

// Build unified mat payload for any cast/composed entity from raw composition map
export function buildCastMaterial(mixMap: Amounts, moldId = 'gear') {
  const form = FORMS[moldId] ? moldId : 'gear'
  const comp = normalizeComp(mixMap)
  return evalSolidEntity({ form, comp })
}

// Generic attribute-predicate matcher for missions, contracts & filters
export function matchEntityPredicate(itemObj: EntityInput, pred: EntityPredicate) {
  if (!pred) return true
  const ev = evalSolidEntity(itemObj)
  if (pred.form && ev.form !== pred.form) return false
  if (pred.item && itemObj.type !== pred.item && ev.form !== pred.item) return false
  const w = pred.where
  if (!w) return true
  if (w.meltC) {
    if (typeof w.meltC.min === 'number' && ev.meltC < w.meltC.min) return false
    if (typeof w.meltC.max === 'number' && ev.meltC > w.meltC.max) return false
  }
  if (w.meltK) {
    if (typeof w.meltK.min === 'number' && ev.meltK < w.meltK.min) return false
    if (typeof w.meltK.max === 'number' && ev.meltK > w.meltK.max) return false
  }
  if (w.strength) {
    if (typeof w.strength.min === 'number' && ev.strength < w.strength.min) return false
    if (typeof w.strength.max === 'number' && ev.strength > w.strength.max) return false
  }
  if (w.conductivity) {
    if (typeof w.conductivity.min === 'number' && ev.conductivity < w.conductivity.min) return false
    if (typeof w.conductivity.max === 'number' && ev.conductivity > w.conductivity.max) return false
  }
  if (w.primary && ev.primarySub !== resolveSubstanceId(w.primary)) return false
  if (typeof w.isAlloy === 'boolean' && ev.isAlloy !== w.isAlloy) return false
  if (Array.isArray(w.tags)) {
    for (const tg of w.tags) {
      if (!ev.tags.includes(tg)) return false
    }
  }
  return true
}

// Format entity tag chips for UI display
export function formatEntityTags(tags: string[]) {
  if (!Array.isArray(tags) || tags.length === 0) return ''
  return tags.map((t) => TAG_LABELS[t] || t).join('·')
}
