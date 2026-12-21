// ===== Constants =====
export const COLS = 48

export const ROWS = 48

export const HUB_SIZE = 4

export const GAME_VERSION = 1

const MIN_COMPAT_SAVE_VERSION = 1

export const SAVE_KEY = 'pocket_factory_v1'

export const DX = [0, 1, 0, -1]

export const DY = [-1, 0, 1, 0]

export const DIR_ARROWS = ['↑', '→', '↓', '←']

export const STORAGE_CAP = 50

export const PACKER_MAX_ITEMS = 16

export const PACKER_DEFAULT_INTERVAL = 2.0

export const PACKER_DEFAULT_COUNT = 8

export const BOTTLER_LIQ_L = 10.0

export const BOTTLER_GAS_SL = 100.0

export const BOTTLER_PULL_LIQ_LS = 15.0

export const BOTTLER_PULL_GAS_SLS = 180.0

export const STORAGE_OUT_TIME = 0.54

export const PIPE_CAP_L = 100

export const TANK_CAP_L = 2000

export const TANK_SOLID_CAP = 12

export const LOW_MAX_BAR = 10

export const HIGH_MAX_BAR = 80

export const BELT_SPEED = 1.85
// tiles/sec
export const MINER_TIME = 1.35
// sec/ore
export const SMELT_TIME = 1.5
// fallback reaction duration (sec)
export const CHAMBER_BASE_VOL_L = 1200
// L (single Thermal Chamber geometric volume)
export const CHAMBER_EXT_VOL_L = 800
// L per extension module
export const PUMP_RATE_LS = 40

export const INTAKE_RATE_LS = 600

export const GAS_SEP_RATE_SLS = 1100

export const ELECTROLYZER_WATER_LS = 0.5

export const STEAM_TRAP_RATE_LS = 25

export const VENT_RATE_SLS = 1500

const VALVE_RATES = [0.25, 0.5, 1.0]

const INTAKE_SPEED_PRESETS = [0.5, 1, 2, 4]

export const INTAKE_BASE_RPM = 1200

export const INTAKE_MIN_RPM = 300

export const INTAKE_MAX_RPM = 4800

export const SMELTER_MAX_TEMP_C = 2200

export const REGULATOR_MAX_KW = 20

export const TURBINE_MAX_KW = 120

export const HYDRO_MAX_KW = 80

export const CELL_MAX_KW = 185

export const FURNACE_BURN_TIME = 6.0

// Extensible furnace fuel table (firebox fuel is physically isolated from reaction chamber solids)
export const FUEL_SPECS = {
  coal: { id: 'coal', name: '煤炭', burnTime: FURNACE_BURN_TIME, heatPower: 28, co2PerUnit: 1020 },
}

export const FUEL_BUF_CAP = 12

export const BAILOUT_COIN_FLOOR = 50
// Auto-subsidy active only while coins < $50
export const BAILOUT_INTERVAL_SEC = 5.0
// +$1 every 5s (anti-softlock safety net)
const CHAMBER_TEMP_PRESETS = [0, 500, 950, 1300, 1750, 9999]

export const CAST_MOLDS = [{ id: 'gear', name: '齿轮模具', item: 'gear', needL: 2.0, time: 2.0 }]

const CHAMBER_BACKPRESS_PRESETS = [0, 3, 8, 15]

export const CHAMBER_MOD_ROLES = [
  {
    id: 'port',
    name: '接口扩容区',
    short: '接口扩容',
    color: '#38bdf8',
    desc: '新增四向可配接口，固体容量+4、气体容量+1200SL',
  },
  {
    id: 'catalyst',
    name: '催化加速区',
    short: '催化加速',
    color: '#c084fc',
    desc: '化学反应活化温度 -80°C、反应速率 +35%（可叠加）',
  },
  {
    id: 'insulate',
    name: '保温增压区',
    short: '保温增压',
    color: '#fbbf24',
    desc: '自然散热减半，腔体耐压上限 +5bar（提高沸点）',
  },
]

export const TANK_MOD_ROLES = [
  {
    id: 'cap',
    name: '扩容增容区',
    short: '扩容增容',
    color: '#38bdf8',
    desc: '容积 +2000L、固体容量 +12，新增四向顶/底/关管口',
  },
  {
    id: 'insulate',
    name: '保温承压区',
    short: '保温承压',
    color: '#fbbf24',
    desc: '散热减半，低压罐耐压+5bar / 高压罐耐压+20bar，容积+1000L',
  },
  {
    id: 'stir',
    name: '搅拌反应区',
    short: '搅拌加速',
    color: '#c084fc',
    desc: '罐内化学反应速率 +35%、气体混合加速 ×2.5，容积+1000L',
  },
]

export const P_ATM_BAR = 1.01325

export const GAS_R = 8.31446

export const AMBIENT_TEMP = 25

export const HEAT_PIPE_CONDUCT_K = 280
// High thermal conductance along heat pipes
export const HEAT_PIPE_HOP_LOSS = 0.022
// Fraction of transferred heat lost to ambient per hop
export const HEAT_PIPE_AMBIENT_LOSS = 0.022
// Continuous surface heat dissipation rate (/s)
export const HX_AIR_EXCHANGE_K = 0.24
