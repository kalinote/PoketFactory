import { vi } from 'vitest'

// Inject new records before any derived registry loads. No engine mocks.
vi.mock('@/data/species', async (original) => {
  const data = await original<typeof import('@/data/species')>()
  const fluid = (key: string, density: number, viscosity = 1) => ({
    ...data.SUBSTANCES.h2o,
    legacyBoilRule: undefined,
    flashGroup: undefined,
    miscible: undefined,
    electrolyte: undefined,
    aqueous: false,
    viscosity,
    gas: undefined,
    liquid: { key, defaultTemp: 25 },
    name: key,
    density: { liquid: density, solid: density * 1.2 },
  })
  return {
    ...data,
    SUBSTANCES: {
      ...data.SUBSTANCES,
      heavy: fluid('heavy', 1.4),
      light: fluid('light', 0.6),
      thick: fluid('thick', 1.4, 10),
      tracer: {
        ...data.SUBSTANCES.ch3oh,
        liquid: { key: 'tracer', defaultTemp: 20 },
        gas: { key: 'marker', defaultTemp: 100 },
        name: '示踪剂',
      },
      salt: {
        ...data.SUBSTANCES.pbso4,
        molarMass: 100,
        name: '试验盐',
        dissolved: {
          key: 'brine',
          name: '盐溶液',
          formula: 'X(aq)',
          color: '#86f',
          darkColor: '#64d',
          solvent: 'water',
          density: 1.15,
          precipitation: {
            solventL: 0.9,
            particles: [
              [40, 0.35],
              [240, 0.65],
            ],
            molarMass: 100,
            heat: 0,
            solubility: [
              [0, 0.2],
              [100, 0.2],
            ],
          },
        },
      },
    },
  }
})
