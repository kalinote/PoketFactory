import { PROCESS_GOALS } from '@/core/types/engineering'
import { operations } from '@/core/types/automation'
import * as v from 'valibot'
import { PROJECTS } from '@/core/types/engineering'
import { SIGNALS } from '@/core/types/building'
import type { Material } from '@/core/types/material'
import { COLS, ROWS, PACKER_MAX_ITEMS, STORAGE_CAP } from '@/data/balance'
import { isBuildingId, type BuildingId } from '@/data/buildings'
import { isItemId } from '@/data/items'
import { isFluidId } from '@/data/fluids'
import { isRecipeId } from '@/data/recipes'
import { FORMS, resolveSubstanceId } from '@/data/substances'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { SAVE_VERSION } from '../version'

// The JSON wire format uses the original short names. Validate before
// creating game objects. Unknown presentation fields are discarded.
const number = v.pipe(v.number(), v.finite())
const count = v.pipe(number, v.safeInteger(), v.minValue(0))
const maybeNumber = v.optional(number)
const identifier = v.pipe(
  v.string(),
  v.regex(/^[a-zA-Z0-9_-]{1,128}$/),
  v.check((s) => !Object.hasOwn(Object.prototype, s)),
)
const key = v.optional(identifier)
const itemKey = v.pipe(identifier, v.guard(isItemId))
const fluidKey = v.pipe(
  identifier,
  v.guard(isFluidId, (issue) => '存档含未注册物质 ' + String(issue.input)),
)
const amount = v.pipe(number, v.minValue(0))
const quantities = v.record(identifier, amount)
const composition = v.record(
  v.pipe(
    identifier,
    v.check(
      (k) => resolveSubstanceId(k) !== null,
      (issue) => '存档含未注册物质 ' + String(issue.input),
    ),
  ),
  amount,
)
const fluids = v.optional(v.record(fluidKey, amount))
const remainders = v.optional(v.record(itemKey, v.pipe(amount, v.maxValue(1))))
const mask = v.optional(v.pipe(count, v.maxValue(15)))
const flag = v.optional(v.picklist([0, 1]))
const port = v.optional(v.pipe(number, v.integer(), v.minValue(-1), v.maxValue(3)))
const filters = v.optional(v.record(v.picklist(['0', '1', '2', '3']), v.array(v.union([itemKey, fluidKey]))))

// Names and colors are evaluated from the game catalog instead of rendering
// arbitrary HTML from a save. PF v1 supports a single level of packages.
const materialFields = {
  origin: v.optional(v.picklist(['machined', 'cast'])),
  sealBar: v.optional(v.pipe(amount, v.maxValue(500))),
  kind: v.optional(v.picklist(['canister', 'package'])),
  fluidKind: v.optional(v.picklist(['gas', 'liquid'])),
  temp: maybeNumber,
  fluids,
  comp: v.optional(composition),
  form: v.optional(
    v.pipe(
      identifier,
      v.check((name) => Object.hasOwn(FORMS, name)),
    ),
  ),
}
function restoreMaterial(data: Material): Material | null {
  if (data.kind === 'canister')
    return {
      kind: 'canister',
      sealBar: data.sealBar,
      fluidKind: data.fluidKind ?? 'liquid',
      temp: data.temp,
      fluids: data.fluids ?? {},
    }
  if (data.comp)
    return { ...evalSolidEntity({ form: data.form ?? 'gear', comp: data.comp }), origin: data.origin }
  return null
}
export const innerMaterial = v.pipe(
  v.object(materialFields),
  v.check((m) => m.kind !== 'package'),
  v.transform(restoreMaterial),
)
const packagedItem = v.object({ type: itemKey, temp: number, mat: v.nullish(innerMaterial) })
const material = v.pipe(
  v.object({
    ...materialFields,
    items: v.optional(v.pipe(v.array(packagedItem), v.maxLength(PACKER_MAX_ITEMS))),
  }),
  v.transform((m): Material | null =>
    m.kind === 'package' ? { kind: 'package', items: m.items ?? [] } : restoreMaterial(m),
  ),
)
const solidFields = { t: itemKey, c: maybeNumber, mt: v.nullish(material), mp: maybeNumber }
const solid = v.object(solidFields)
const queue = v.optional(v.pipe(v.array(solid), v.maxLength(4096)))
const reactorFields = { sl: queue, oQ: queue, ar: key, pr: maybeNumber }
const chamberPorts = {
  so: port,
  go: port,
  fi: port,
  som: mask,
  gom: mask,
  fim: mask,
  cm: mask,
  pf: filters,
  // sf/gf predate the multi-port filter lists.
  sf: key,
  gf: key,
}
const chamber = v.object({
  ...chamberPorts,
  ...reactorFields,
  fb: v.optional(v.array(itemKey)),
  fuel: key,
  remaining: maybeNumber,
  bp: maybeNumber,
  tt: maybeNumber,
  be: flag,
  ct: maybeNumber,
  gc: maybeNumber,
  wIn: maybeNumber,
  mIn: maybeNumber,
  lf: fluids,
  ss: remainders,
  gIn: fluids,
  goB: fluids,
  loB: fluids,
})
const vessel = v.object({
  ...reactorFields,
  cm: mask,
  tm: mask,
  pf: filters,
  o: flag,
  fr: maybeNumber,
  vo: flag,
  f: v.optional(fluidKey),
  v: maybeNumber,
  fm: fluids,
  fz: fluids,
  held: fluids,
  c: maybeNumber,
})
const storageItem = v.union([
  solid,
  itemKey,
  v.object({ type: itemKey, c: maybeNumber, mt: v.nullish(material) }),
])
export const sensorTag = v.optional(v.pipe(count, v.minValue(1), v.maxValue(1e12)))
export const signalControl = v.optional(
  v.object({
    x: v.pipe(count, v.maxValue(COLS - 1)),
    y: v.pipe(count, v.maxValue(ROWS - 1)),
    component: v.optional(fluidKey),
    logic: sensorTag,
    trip: sensorTag,
    locked: v.optional(v.boolean()),
    override: v.optional(v.boolean()),
    signal: v.picklist(SIGNALS),
    low: number,
    high: number,
    above: v.boolean(),
    running: v.boolean(),
    probe: v.optional(
      v.object({
        z: v.pipe(number, v.safeInteger(), v.minValue(-32), v.maxValue(32)),
        kind: v.picklist(['device', 'cell', 'panel']),
        face: v.optional(v.picklist([0, 1, 2, 3, 4, 5])),
        tag: sensorTag,
      }),
    ),
    manual: v.optional(v.boolean()),
    latch: v.optional(v.boolean()),
    failOpen: v.optional(v.pipe(amount, v.maxValue(1))),
    delay: v.optional(v.pipe(amount, v.maxValue(60))),
    remaining: v.optional(v.pipe(amount, v.maxValue(60))),
    average: v.optional(v.boolean()),
    last: maybeNumber,
    resume: maybeNumber,
    changes: v.optional(count),
  }),
)
export const building = v.object({
  relic: v.optional(v.picklist(['depot', 'waterworks', 'foundry'])),
  missing: v.optional(v.array(identifier)),
  isolated: flag,
  stage: v.optional(
    v.object({ f: fluids, t: maybeNumber, p: v.optional(amount), rotor: v.optional(amount) }),
  ),
  throttle: flag,
  ctrl: signalControl,
  manualStop: v.optional(v.boolean()),
  sensorTag,
  x: v.pipe(count, v.maxValue(COLS - 1)),
  y: v.pipe(count, v.maxValue(ROWS - 1)),
  t: v.custom<BuildingId>((s) => typeof s === 'string' && isBuildingId(s)),
  d: v.optional(v.pipe(count, v.maxValue(3))),
  r: v.optional(v.pipe(identifier, v.guard(isRecipeId))),
  m: key,
  bi: v.optional(
    v.object({
      ...solidFields,
      p: v.optional(v.pipe(amount, v.maxValue(1))),
      from: v.optional(v.pipe(count, v.maxValue(3))),
    }),
  ),
  mi: v.optional(v.array(v.object({ ...solidFields, s: v.picklist(['L', 'C', 'R']) }))),
  mq: queue,
  st: v.optional(
    v.object({
      p: flag,
      om: mask,
      cm: mask,
      pf: filters,
      it: v.optional(v.pipe(v.array(storageItem), v.maxLength(STORAGE_CAP))),
    }),
  ),
  sm: v.optional(chamber),
  ce: v.optional(v.object({ ...chamberPorts, mr: key })),
  te: v.optional(v.object({ mr: key, tm: mask, cm: mask, pf: filters })),
  cl: v.optional(
    v.object({
      an: v.optional(v.array(itemKey)),
      ca: v.optional(v.array(itemKey)),
      el: fluids,
      gi: fluids,
      go: fluids,
      lo: fluids,
      t: maybeNumber,
      cm: mask,
      md: key,
      pr: maybeNumber,
      pc: maybeNumber,
      ic: maybeNumber,
      circuit: v.optional(v.picklist(['rated', 'grid', 'open'])),
      volts: maybeNumber,
      wear: remainders,
      split: flag,
    }),
  ),
  ca: v.optional(
    v.object({
      md: key,
      inf: fluids,
      it: maybeNumber,
      t: maybeNumber,
      casting: v.optional(
        v.object({
          mat: innerMaterial,
          temp: number,
          progress: v.pipe(amount, v.maxValue(1)),
          solid: v.optional(v.pipe(amount, v.maxValue(1))),
        }),
      ),
      finished: v.optional(solid),
    }),
  ),
  gs: v.optional(v.object({ tg: v.optional(fluidKey), po: port, wo: port, om: mask, pf: filters, cm: mask })),
  el: v.optional(
    v.object({
      ho: port,
      oo: port,
      cm: mask,
      water: maybeNumber,
      h: maybeNumber,
      o: maybeNumber,
      feed: v.optional(fluidKey),
      volts: maybeNumber,
      pending: fluids,
    }),
  ),
  ik: v.optional(v.object({ bm: key, sp: maybeNumber, rpm: maybeNumber, actual: maybeNumber })),
  hp: v.optional(v.object({ cm: mask, c: maybeNumber })),
  hx: v.optional(v.object({ cm: mask, c: maybeNumber, fcm: mask, fm: fluids })),
  pk: v.optional(
    v.object({ md: key, pl: key, iv: maybeNumber, tc: maybeNumber, tm: maybeNumber, bf: queue, oq: queue }),
  ),
  bt: v.optional(v.object({ md: key, fm: fluids, c: maybeNumber, oq: queue })),
  fl: v.optional(vessel),
})
const study = v.object({
  kind: v.picklist(PROJECTS),
  points: v.pipe(v.array(count), v.minLength(1), v.maxLength(4)),
  low: v.optional(amount),
  high: v.optional(amount),
  seconds: amount,
  best: amount,
  done: v.boolean(),
  liters: amount,
  steam: amount,
  netKJ: number,
  baseline: amount,
  sampled: amount,
  gap: amount,
  recovered: v.boolean(),
  dry: v.boolean(),
})
const save = v.object({
  projects: v.optional(
    v.pipe(
      v.array(
        v.object({
          kind: v.picklist(PROCESS_GOALS),
          outlet: count,
          source: count,
          tags: v.pipe(v.array(count), v.minLength(1), v.maxLength(2)),
          target: identifier,
          second: v.optional(count),
          rule: key,
          start: amount,
          recorded: v.optional(v.boolean()),
          first: v.optional(v.object({ supply: quantities, amount, score: number })),
          feed: quantities,
          stock: number,
          out: number,
          product: number,
          reflux: number,
          created: number,
          consumed: number,
          cooling: amount,
          seconds: amount,
          stage: v.pipe(count, v.maxValue(2)),
          peak: amount,
          low: amount,
          retained: amount,
          previous: number,
          gap: amount,
          done: v.boolean(),
          invalid: v.optional(v.boolean()),
        }),
      ),
      v.maxLength(5),
    ),
  ),
  nodes: v.optional(
    v.pipe(
      v.array(
        v.object({
          id: count,
          op: v.picklist(operations),
          inputs: v.pipe(v.array(count), v.maxLength(2)),
          sensor: signalControl,
          seconds: maybeNumber,
          elapsed: v.optional(amount),
          value: v.optional(v.nullable(v.boolean())),
        }),
      ),
      v.maxLength(512),
    ),
  ),
  studies: v.optional(v.pipe(v.array(study), v.minLength(1), v.maxLength(PROJECTS.length))),
  schemaVersion: v.optional(v.literal(SAVE_VERSION)),
  mapSeed: v.optional(v.string()),
  mapVersion: v.optional(v.literal(2)),
  coins: v.optional(amount),
  orderIndex: v.optional(count),
  orderProgress: v.optional(count),
  stageIndex: v.optional(count),
  stageProg: v.optional(quantities),
  activePerks: v.optional(v.array(identifier)),
  freeContracts: v.optional(v.pipe(v.array(v.object({ id: identifier, label: v.string() })), v.maxLength(3))),
  selectedContractIdx: v.optional(count),
  contractSeq: v.optional(count),
  deliveredCounts: v.optional(v.record(itemKey, amount)),
  deliveredFluids: fluids,
  creativeMode: v.optional(v.boolean()),
  atmosphere: v.optional(v.unknown()),
  space: v.optional(v.unknown()),
  modules: v.optional(v.unknown()),
  media: v.optional(
    v.pipe(
      v.array(
        v.object({
          id: count,
          fractions: v.record(fluidKey, amount),
          excess: maybeNumber,
          amountSL: v.optional(amount),
          tempC: maybeNumber,
        }),
      ),
      v.maxLength(66 * COLS * ROWS),
    ),
  ),
  mixingTime: v.optional(v.pipe(number, v.minValue(0), v.maxValue(0.2))),
  envTemp: v.optional(v.pipe(v.array(v.pipe(v.array(number), v.length(COLS))), v.length(ROWS))),
  buildings: v.pipe(v.array(building), v.maxLength(ROWS * COLS)),
})

export type SaveData = v.InferInput<typeof save>
export type SavedBuilding = v.InferInput<typeof building>
export type ParsedBuilding = v.InferOutput<typeof building>
export type ParsedSolid = v.InferOutput<typeof solid>
export type ParsedChamber = v.InferOutput<typeof chamber>

export function parseSave(data: unknown) {
  return v.parse(save, data, { abortEarly: true })
}
