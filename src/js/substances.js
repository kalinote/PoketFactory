      // ===== Unified Substance, Form, Tag & Real-Time Phase Engine (v1) =====
      const K_ZERO = 273.15;
      const AMBIENT_K = AMBIENT_TEMP + K_ZERO; // 298.15 K
      const P_ATM_ABS = P_ATM_BAR;             // 1.01325 bar_abs

      function cToK(c) { return (typeof c === 'number' && Number.isFinite(c) ? c : AMBIENT_TEMP) + K_ZERO; }
      function kToC(k) { return (typeof k === 'number' && Number.isFinite(k) ? k : AMBIENT_K) - K_ZERO; }

      // Single source of truth for all chemical substances (no hardcoded static solid/liquid/gas identity)
      const SUBSTANCES = {
        h2o: {
          name: '水', formula: 'H₂O', molarMass: 18.015,
          density: { solid: 0.917, liquid: 1.00 },
          cp: { solid: 37.6, liquid: 75.3, gas: 33.6 },
          meltK: 273.15, boilK: 373.15, meltSlope: -0.0074,
          dHfus: 6010, dHvap: 40650, gamma: 1.33,
          solidProps: { strength: 14, conductivity: 0.01 },
          color: { solid: '#7dd3fc', liquid: '#38bdf8', gas: '#e2e8f0' },
          stroke: '#0369a1', baseValue: 10
        },
        fe: {
          name: '铁', formula: 'Fe', molarMass: 55.845,
          density: { solid: 7.87, liquid: 6.98 },
          cp: { solid: 25.1, liquid: 46.0, gas: 25.7 },
          meltK: 1811.15, boilK: 3135.15, meltSlope: 0.003,
          dHfus: 13810, dHvap: 349600, gamma: 1.66,
          solidProps: { strength: 78, conductivity: 0.55 },
          color: { solid: '#cbd5e1', liquid: '#fb7185', gas: '#fda4af' },
          stroke: '#334155', baseValue: 18
        },
        cu: {
          name: '铜', formula: 'Cu', molarMass: 63.546,
          density: { solid: 8.96, liquid: 8.02 },
          cp: { solid: 24.4, liquid: 31.4, gas: 20.8 },
          meltK: 1358.15, boilK: 2835.15, meltSlope: 0.004,
          dHfus: 13260, dHvap: 300400, gamma: 1.66,
          solidProps: { strength: 62, conductivity: 0.95 },
          color: { solid: '#fb923c', liquid: '#f97316', gas: '#fdba74' },
          stroke: '#78350f', baseValue: 22
        },
        pb: {
          name: '铅', formula: 'Pb', molarMass: 207.2,
          density: { solid: 11.34, liquid: 10.66 },
          cp: { solid: 26.7, liquid: 30.6, gas: 20.8 },
          meltK: 600.65, boilK: 2022.15, meltSlope: 0.008,
          dHfus: 4770, dHvap: 179500, gamma: 1.66,
          solidProps: { strength: 36, conductivity: 0.35 },
          color: { solid: '#818cf8', liquid: '#6366f1', gas: '#a5b4fc' },
          stroke: '#1e1b4b', baseValue: 20
        },
        feo: {
          name: '氧化亚铁', formula: 'FeO', molarMass: 71.844,
          density: { solid: 5.74, liquid: 4.90 },
          cp: { solid: 48.1, liquid: 64.6, gas: 44.0 },
          meltK: 1650.15, boilK: 3687.15, meltSlope: 0.004,
          dHfus: 24060, dHvap: 310000, gamma: 1.30,
          solidProps: { strength: 52, conductivity: 0.08 },
          color: { solid: '#94a3b8', liquid: '#a8a29e', gas: '#cbd5e1' },
          stroke: '#1e293b', baseValue: 12
        },
        fe2o3: {
          name: '铁矿石', formula: 'Fe₂O₃', molarMass: 159.69,
          density: { solid: 5.20, liquid: 4.60 },
          cp: { solid: 103.8, liquid: 120.0, gas: 90.0 },
          meltK: 1838.15, boilK: 3400.15, decompK: 1730.15, meltSlope: 0.003,
          dHfus: 42000, dHvap: 360000, gamma: 1.25,
          solidProps: { strength: 45, conductivity: 0.04 },
          color: { solid: '#60a5fa', liquid: '#93c5fd', gas: '#bfdbfe' },
          stroke: '#1e3a8a', baseValue: 8
        },
        cufes2: {
          name: '铜矿石', formula: 'CuFeS₂', molarMass: 183.52,
          density: { solid: 4.20, liquid: 3.90 },
          cp: { solid: 99.1, liquid: 112.0, gas: 88.0 },
          meltK: 1223.15, boilK: 2600.15, decompK: 1173.15, meltSlope: 0.004,
          dHfus: 35000, dHvap: 310000, gamma: 1.25,
          solidProps: { strength: 40, conductivity: 0.06 },
          color: { solid: '#fb923c', liquid: '#f97316', gas: '#fed7aa' },
          stroke: '#7c2d12', baseValue: 10
        },
        pbs: {
          name: '方铅矿', formula: 'PbS', molarMass: 239.27,
          density: { solid: 7.50, liquid: 6.80 },
          cp: { solid: 50.2, liquid: 60.0, gas: 44.0 },
          meltK: 1387.15, boilK: 2400.15, decompK: 973.15, meltSlope: 0.006,
          dHfus: 36400, dHvap: 240000, gamma: 1.28,
          solidProps: { strength: 38, conductivity: 0.12 },
          color: { solid: '#a78bfa', liquid: '#8b5cf6', gas: '#ddd6fe' },
          stroke: '#3b0764', baseValue: 12
        },
        c: {
          name: '碳', formula: 'C', molarMass: 12.011,
          density: { solid: 1.40, liquid: 1.35 },
          cp: { solid: 8.53, liquid: 14.0, gas: 20.8 },
          sublimes: true, sublimeK: 3915.15, meltK: 3915.15, boilK: 4300.15,
          dHfus: 105000, dHvap: 355800, gamma: 1.66,
          solidProps: { strength: 30, conductivity: 0.25 },
          color: { solid: '#111827', liquid: '#374151', gas: '#6b7280' },
          stroke: '#475569', baseValue: 8
        },
        o2: {
          name: '氧', formula: 'O₂', molarMass: 31.999,
          density: { solid: 1.42, liquid: 1.14 },
          cp: { solid: 46.0, liquid: 54.0, gas: 29.4 },
          meltK: 54.36, boilK: 90.19, meltSlope: 0.01,
          dHfus: 444, dHvap: 6820, gamma: 1.40,
          solidProps: { strength: 5, conductivity: 0.002 },
          color: { solid: '#7dd3fc', liquid: '#38bdf8', gas: '#bae6fd' },
          stroke: '#0284c7', baseValue: 10
        },
        h2: {
          name: '氢', formula: 'H₂', molarMass: 2.016,
          density: { solid: 0.086, liquid: 0.071 },
          cp: { solid: 12.0, liquid: 19.0, gas: 28.8 },
          meltK: 13.99, boilK: 20.28, meltSlope: 0.03,
          dHfus: 117, dHvap: 904, gamma: 1.41,
          solidProps: { strength: 3, conductivity: 0.001 },
          color: { solid: '#e0f2fe', liquid: '#7dd3fc', gas: '#f0f9ff' },
          stroke: '#38bdf8', baseValue: 12
        },
        co: {
          name: '一氧化碳', formula: 'CO', molarMass: 28.01,
          density: { solid: 0.93, liquid: 0.79 },
          cp: { solid: 48.0, liquid: 60.5, gas: 29.1 },
          meltK: 68.15, boilK: 81.65, meltSlope: 0.02,
          dHfus: 837, dHvap: 6040, gamma: 1.40,
          solidProps: { strength: 6, conductivity: 0.002 },
          color: { solid: '#cbd5e1', liquid: '#94a3b8', gas: '#e2e8f0' },
          stroke: '#475569', baseValue: 12
        },
        co2: {
          name: '二氧化碳', formula: 'CO₂', molarMass: 44.01,
          density: { solid: 1.56, liquid: 1.10 },
          cp: { solid: 54.0, liquid: 84.0, gas: 37.1 },
          meltK: 216.58, boilK: 194.65, meltSlope: 0.02,
          triplePBar: 5.18,
          dHfus: 9020, dHvap: 25200, gamma: 1.29,
          solidProps: { strength: 10, conductivity: 0.004 },
          color: { solid: '#f1f5f9', liquid: '#94a3b8', gas: '#cbd5e1' },
          stroke: '#64748b', baseValue: 10
        },
        so2: {
          name: '二氧化硫', formula: 'SO₂', molarMass: 64.066,
          density: { solid: 1.92, liquid: 1.46 },
          cp: { solid: 54.0, liquid: 87.0, gas: 39.9 },
          meltK: 200.45, boilK: 263.15, meltSlope: 0.012,
          dHfus: 7400, dHvap: 24940, gamma: 1.29,
          solidProps: { strength: 9, conductivity: 0.005 },
          color: { solid: '#fde047', liquid: '#facc15', gas: '#fef08a' },
          stroke: '#a16207', baseValue: 14
        },
        ch3oh: {
          name: '甲醇', formula: 'CH₃OH', molarMass: 32.04,
          density: { solid: 0.96, liquid: 0.792 },
          cp: { solid: 65.0, liquid: 81.1, gas: 44.1 },
          meltK: 175.55, boilK: 337.85, meltSlope: 0.01,
          dHfus: 3177, dHvap: 35210, gamma: 1.20,
          solidProps: { strength: 11, conductivity: 0.005 },
          color: { solid: '#5eead4', liquid: '#2dd4bf', gas: '#99f6e4' },
          stroke: '#0f766e', baseValue: 16
        },
        h2so4: {
          name: '硫酸', formula: 'H₂SO₄', molarMass: 98.079,
          density: { solid: 2.10, liquid: 1.84 },
          cp: { solid: 110.0, liquid: 138.9, gas: 83.7 },
          meltK: 283.15, boilK: 610.15, meltSlope: 0.01,
          dHfus: 10710, dHvap: 56000, gamma: 1.20,
          solidProps: { strength: 16, conductivity: 0.08 },
          color: { solid: '#bef264', liquid: '#a3e635', gas: '#d9f99d' },
          stroke: '#4d7c0f', baseValue: 18
        },
        pbo2: {
          name: '二氧化铅', formula: 'PbO₂', molarMass: 239.2,
          density: { solid: 9.38, liquid: 8.50 },
          cp: { solid: 64.6, liquid: 78.0, gas: 58.0 },
          meltK: 1161.15, boilK: 2200.15, decompK: 563.15, meltSlope: 0.006,
          dHfus: 28000, dHvap: 210000, gamma: 1.25,
          solidProps: { strength: 42, conductivity: 0.18 },
          color: { solid: '#7c2d12', liquid: '#9a3412', gas: '#c2410c' },
          stroke: '#431407', baseValue: 16
        },
        pbso4: {
          name: '硫酸铅', formula: 'PbSO₄', molarMass: 303.26,
          density: { solid: 6.29, liquid: 5.70 },
          cp: { solid: 103.2, liquid: 118.0, gas: 90.0 },
          meltK: 1360.15, boilK: 2500.15, meltSlope: 0.006,
          dHfus: 40000, dHvap: 260000, gamma: 1.25,
          solidProps: { strength: 34, conductivity: 0.02 },
          color: { solid: '#e2e8f0', liquid: '#cbd5e1', gas: '#f1f5f9' },
          stroke: '#64748b', baseValue: 14
        }
      };

      const SUBSTANCE_LIST = Object.keys(SUBSTANCES);

      // Canonical alias map so any fluid/solid key resolves cleanly to SUBSTANCES
      const SUBSTANCE_ALIASES = {
        water: 'h2o', steam: 'h2o', ice: 'h2o', h2o: 'h2o',
        molten_iron: 'fe', iron_ingot: 'fe', fe: 'fe',
        molten_copper: 'cu', copper_ingot: 'cu', cu: 'cu',
        molten_lead: 'pb', lead_ingot: 'pb', pb: 'pb',
        molten_feo: 'feo', feo: 'feo',
        iron_ore: 'fe2o3', fe2o3: 'fe2o3',
        copper_ore: 'cufes2', cufes2: 'cufes2',
        galena_ore: 'pbs', pbs: 'pbs',
        coal: 'c', c: 'c',
        methanol: 'ch3oh', ch3oh: 'ch3oh',
        o2: 'o2', h2: 'h2', co: 'co', co2: 'co2', so2: 'so2',
        h2so4: 'h2so4', pbo2: 'pbo2', pbso4: 'pbso4'
      };

      function resolveSubstanceId(key) {
        if (!key) return null;
        if (SUBSTANCES[key]) return key;
        return SUBSTANCE_ALIASES[key] || null;
      }

      // Base item forms (shape & craft geometry orthogonal to material composition)
      const FORMS = {
        chunk:   { id: 'chunk',   name: '矿块', shape: 'ore',     stdVolL: 0.20, craftMult: 1.0 },
        ingot:   { id: 'ingot',   name: '锭',   shape: 'ingot',   stdVolL: 0.08, craftMult: 1.1 },
        gear:    { id: 'gear',    name: '齿轮', shape: 'gear',    stdVolL: 0.16, craftMult: 1.35 },
        circuit: { id: 'circuit', name: '电路板', shape: 'circuit', stdVolL: 0.12, isAssembly: true },
        core:    { id: 'core',    name: '智能核心', shape: 'core', stdVolL: 0.28, isAssembly: true }
      };

      const FORM_LIST = Object.keys(FORMS);

      // Thin override table for rare vernacular names or nonlinear alloy synergy
      const ENTITY_OVERRIDES = [
        {
          match: (form, comp, primarySub) => form === 'gear' && primarySub === 'h2o' && (comp.h2o || 0) >= 0.9,
          apply: (ev) => { ev.label = '冰'; ev.fullName = '冰齿轮'; }
        },
        {
          match: (form, comp) => (comp.fe || 0) >= 0.12 && (comp.cu || 0) >= 0.12,
          apply: (ev) => {
            ev.strength = Math.min(100, Math.round(ev.strength * 1.25));
            ev.value = Math.round(ev.value * 1.25);
          }
        }
      ];

      const TAG_LABELS = {
        cryogenic: '低温',
        refractory: '耐热',
        high_strength: '高强',
        conductive: '良导',
        composite: '复合',
        metallic: '金属'
      };

      // Real-time Kelvin phase points at absolute pressure pAbsBar
      function getSubstancePhasePointsK(key, pAbsBar = P_ATM_ABS) {
        const sid = resolveSubstanceId(key);
        const def = sid ? SUBSTANCES[sid] : null;
        const pAbs = Math.max(0.05, Number(pAbsBar) || P_ATM_ABS);
        if (!def) return { meltK: 273.15, boilK: 373.15, sublimeK: null, decompK: null, pAbs };
        if (def.sublimes) {
          return { meltK: def.sublimeK, boilK: def.boilK || def.sublimeK, sublimeK: def.sublimeK, decompK: null, pAbs };
        }
        const meltK = def.meltK + (def.meltSlope || 0) * (pAbs - P_ATM_ABS);
        let boilK = def.boilK;
        if (sid === 'co2') {
          boilK = pAbs < (def.triplePBar || 5.18)
            ? (194.65 + 18 * Math.log(Math.max(0.1, pAbs)))
            : (216.58 + 31 * Math.log(pAbs / 5.18));
        } else if (def.dHvap && def.boilK > 10) {
          const R = 8.31446;
          const invT = (1 / def.boilK) - (R / def.dHvap) * Math.log(pAbs / P_ATM_ABS);
          if (invT > 1e-6) boilK = Math.max(meltK + 1, Math.min(6000, 1 / invT));
        }
        return { meltK, boilK, sublimeK: null, decompK: def.decompK || null, pAbs };
      }

      // Real-time physical phase purely from (substance, tempK, pAbsBar)
      function getSubstancePhase(key, tempK = AMBIENT_K, pAbsBar = P_ATM_ABS) {
        const sid = resolveSubstanceId(key);
        const def = sid ? SUBSTANCES[sid] : null;
        if (!def) return 'liquid';
        const pts = getSubstancePhasePointsK(sid, pAbsBar);
        if (def.sublimes) return tempK >= pts.sublimeK ? 'gas' : 'solid';
        if (sid === 'co2') {
          if (pts.pAbs >= (def.triplePBar || 5.18)) {
            if (tempK < pts.meltK) return 'solid';
            if (tempK <= pts.boilK) return 'liquid';
            return pts.pAbs >= 73.8 && tempK >= 304.13 ? 'supercritical' : 'gas';
          }
          return tempK < pts.boilK ? 'solid' : 'gas';
        }
        if (tempK < pts.meltK) return 'solid';
        if (tempK >= pts.boilK) return 'gas';
        return 'liquid';
      }

      function getSubstancePhaseAtC(key, tempC = AMBIENT_TEMP, gaugeBar = 0) {
        return getSubstancePhase(key, cToK(tempC), P_ATM_ABS + (Number(gaugeBar) || 0));
      }

      // Normalize any composition map to canonical sorted substance weights summing to 1.0
      function normalizeComp(rawComp) {
        const acc = {};
        let tot = 0;
        for (const [k, v] of Object.entries(rawComp || {})) {
          const nv = Number(v) || 0;
          if (nv <= 1e-4) continue;
          const sid = resolveSubstanceId(k);
          if (!sid) continue;
          acc[sid] = (acc[sid] || 0) + nv;
          tot += nv;
        }
        if (tot <= 1e-6) return { fe: 1 };
        const out = {};
        const sorted = Object.entries(acc).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        let sum = 0;
        for (let i = 0; i < sorted.length; i++) {
          const [sid, val] = sorted[i];
          const w = i === sorted.length - 1 ? +(Math.max(0.01, 1 - sum)).toFixed(2) : +(val / tot).toFixed(2);
          if (w > 0) { out[sid] = w; sum += w; }
        }
        return out;
      }

      function compSignature(comp) {
        const norm = normalizeComp(comp);
        return Object.entries(norm).map(([k, v]) => `${k}:${Math.round(v * 100)}`).join('+');
      }

      // Infer base form & canonical substance composition for any item instance
      function inferEntityFormAndComp(itemObj) {
        if (!itemObj) return { form: 'chunk', comp: { fe: 1 } };
        if (typeof itemObj === 'string') {
          itemObj = { type: itemObj };
        }
        if (itemObj.form && itemObj.comp) {
          return { form: FORMS[itemObj.form] ? itemObj.form : 'gear', comp: normalizeComp(itemObj.comp) };
        }
        const t = itemObj.type;
        if (itemObj.mat && itemObj.mat.comp) {
          const form = FORMS[itemObj.form] ? itemObj.form : (FORMS[t] ? t : 'gear');
          return { form, comp: normalizeComp(itemObj.mat.comp) };
        }
        if (t === 'gear') return { form: 'gear', comp: { fe: 1 } };
        if (t === 'iron_ingot') return { form: 'ingot', comp: { fe: 1 } };
        if (t === 'copper_ingot') return { form: 'ingot', comp: { cu: 1 } };
        if (t === 'lead_ingot') return { form: 'ingot', comp: { pb: 1 } };
        if (t === 'circuit') return { form: 'circuit', comp: { cu: 0.6, fe: 0.4 } };
        if (t === 'core') return { form: 'core', comp: { cu: 0.5, fe: 0.5 } };
        const sid = resolveSubstanceId(t);
        if (sid) return { form: 'chunk', comp: { [sid]: 1 } };
        return { form: 'chunk', comp: { fe: 1 } };
      }

      function hexToRgbTuple(hex) {
        const h = (hex || '#94a3b8').replace('#', '');
        const n = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h, 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      }

      function cloneSolidMat(mat) {
        if (!mat || typeof mat !== 'object') return null;
        if (mat.kind === 'package') {
          return {
            kind: 'package',
            items: (mat.items || []).map(it => ({
              type: it.type,
              temp: typeof it.temp === 'number' ? it.temp : AMBIENT_TEMP,
              mat: cloneSolidMat(it.mat)
            }))
          };
        }
        if (mat.kind === 'canister') {
          return {
            kind: 'canister',
            fluidKind: mat.fluidKind || 'liquid',
            fluids: { ...(mat.fluids || {}) },
            temp: typeof mat.temp === 'number' ? mat.temp : AMBIENT_TEMP
          };
        }
        if (mat.comp) {
          return { ...mat, form: mat.form || 'gear', comp: { ...mat.comp } };
        }
        return { ...mat };
      }

      // Unified property, naming, color & tag evaluator for ANY solid entity
      function evalSolidEntity(itemObj, pAbsBar = P_ATM_ABS) {
        if (itemObj && typeof itemObj === 'object' && itemObj.type === 'package') {
          const items = (itemObj.mat && itemObj.mat.kind === 'package' && Array.isArray(itemObj.mat.items)) ? itemObj.mat.items : [];
          const n = items.length;
          let massG = 200;
          let value = 0;
          const names = new Set();
          for (const it of items) {
            const evI = evalSolidEntity(it, pAbsBar);
            massG += evI.massG || 500;
            value += evI.value || 0;
            names.add(evI.fullName);
          }
          const fullName = n === 0 ? '空货包' : (names.size === 1 ? `货包(${Array.from(names)[0]}×${n})` : `混合货包(×${n})`);
          return {
            form: 'package', comp: {}, primarySub: null, isAlloy: false,
            label: '货包', formula: `×${n}`, fullName, color: '#d97706',
            meltK: cToK(2400), meltC: 2400, density: 2.0, cp: 0.6, massG,
            strength: 50, conductivity: 0.05, value, tags: []
          };
        }
        if (itemObj && typeof itemObj === 'object' && itemObj.type === 'canister') {
          const cMat = (itemObj.mat && itemObj.mat.kind === 'canister') ? itemObj.mat : null;
          const fluids = (cMat && cMat.fluids) ? cMat.fluids : {};
          const fKind = (cMat && cMat.fluidKind) ? cMat.fluidKind : 'liquid';
          const entries = Object.entries(fluids).filter(([k, v]) => v > 1e-4 && FLUIDS[k]).sort((a, b) => b[1] - a[1]);
          const total = entries.reduce((s, [, v]) => s + v, 0);
          const pKey = entries.length > 0 ? entries[0][0] : null;
          const pDef = pKey ? FLUIDS[pKey] : null;
          const amtStr = fKind === 'gas' ? `${Math.round(total)}SL` : `${total.toFixed(1)}L`;
          const fullName = !pDef ? '空流体罐' : (entries.length === 1 ? `${pDef.name}罐(${amtStr})` : `混合${fKind === 'gas' ? '气' : '液'}罐(${amtStr})`);
          const massG = Math.round(350 + entries.reduce((s, [k, v]) => s + v * ((FLUIDS[k] && FLUIDS[k].density) || 1) * (fKind === 'gas' ? 1 : 1000), 0));
          return {
            form: 'canister', comp: {}, primarySub: pKey, isAlloy: false,
            label: pDef ? pDef.name : '流体罐', formula: pDef ? (pDef.formula || 'CAN') : 'CAN',
            fullName, color: pDef ? pDef.color : '#38bdf8',
            meltK: cToK(2400), meltC: 2400, density: 4.5, cp: 0.5, massG,
            strength: 70, conductivity: 0.1, value: 0, tags: []
          };
        }
        const { form, comp } = inferEntityFormAndComp(itemObj);
        const fDef = FORMS[form] || FORMS.gear;
        const entries = Object.entries(comp).sort((a, b) => b[1] - a[1]);
        const primarySub = entries[0][0];
        const pDef = SUBSTANCES[primarySub] || SUBSTANCES.fe;

        let r = 0, g = 0, b = 0;
        let meltKSum = 0, densitySum = 0, cpSum = 0, strSum = 0, condSum = 0, valSum = 0;
        for (const [sid, w] of entries) {
          const s = SUBSTANCES[sid] || SUBSTANCES.fe;
          const pts = getSubstancePhasePointsK(sid, pAbsBar);
          const [cr, cg, cb] = hexToRgbTuple(s.color.solid);
          r += cr * w; g += cg * w; b += cb * w;
          meltKSum += pts.meltK * w;
          densitySum += (s.density.solid || 2.0) * w;
          cpSum += ((s.cp.solid || 30) / Math.max(1, s.molarMass || 30)) * w; // J/(g·K)
          strSum += (s.solidProps ? s.solidProps.strength : 20) * w;
          condSum += (s.solidProps ? s.solidProps.conductivity : 0.05) * w;
          valSum += (s.baseValue || 12) * w;
        }

        const isAlloy = entries.length >= 2 && entries[1][1] >= 0.12;
        const color = '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
        let label, formula;
        if (!isAlloy) {
          label = pDef.name;
          formula = pDef.formula;
        } else {
          const top2 = entries.slice(0, 2);
          label = top2.map(([sid]) => (SUBSTANCES[sid] || pDef).name).join('') + (entries.length > 2 ? '复合' : '合金');
          formula = top2.map(([sid, w]) => `${(SUBSTANCES[sid] || pDef).formula}${Math.round(w * 100)}`).join('/');
        }

        let fullName;
        if (fDef.isAssembly) {
          fullName = fDef.name;
        } else if (form === 'chunk') {
          fullName = pDef.name;
        } else {
          fullName = `${label}${fDef.name}`;
        }

        const meltK = +meltKSum.toFixed(2);
        const meltC = Math.round(kToC(meltK));
        const solidTemp = Math.round(Math.max(-120, Math.min(120, meltC - 10)));
        const ev = {
          form,
          comp,
          primarySub,
          label,
          fullName,
          formula,
          color: fDef.isAssembly ? (ITEMS[form]?.color || color) : color,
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
          tags: []
        };

        // Apply thin override rules (only for vernacular names or nonlinear alloy bonuses)
        for (const ov of ENTITY_OVERRIDES) {
          if (ov.match(form, comp, primarySub, ev)) ov.apply(ev);
        }

        // Auto-derive physical property tags (never hardcoded per item ID)
        const tags = [];
        if (ev.meltC <= 0) tags.push('cryogenic');
        if (ev.meltC >= 1000) tags.push('refractory');
        if (ev.strength >= 70) tags.push('high_strength');
        if (ev.conductivity >= 0.4) tags.push('conductive');
        if (ev.isAlloy) tags.push('composite');
        if ((pDef.solidProps?.conductivity || 0) >= 0.3) tags.push('metallic');
        ev.tags = tags;
        return ev;
      }

      // Build unified mat payload for any cast/composed entity from raw composition map
      function buildCastMaterial(mixMap, moldId = 'gear') {
        const form = FORMS[moldId] ? moldId : 'gear';
        const comp = normalizeComp(mixMap);
        return evalSolidEntity({ form, comp });
      }

      // Generic attribute-predicate matcher for missions, contracts & filters
      function matchEntityPredicate(itemObj, pred) {
        if (!pred) return true;
        const ev = evalSolidEntity(itemObj);
        if (pred.form && ev.form !== pred.form) return false;
        if (pred.item && itemObj.type !== pred.item && ev.form !== pred.item) return false;
        const w = pred.where;
        if (!w) return true;
        if (w.meltC) {
          if (typeof w.meltC.min === 'number' && ev.meltC < w.meltC.min) return false;
          if (typeof w.meltC.max === 'number' && ev.meltC > w.meltC.max) return false;
        }
        if (w.meltK) {
          if (typeof w.meltK.min === 'number' && ev.meltK < w.meltK.min) return false;
          if (typeof w.meltK.max === 'number' && ev.meltK > w.meltK.max) return false;
        }
        if (w.strength) {
          if (typeof w.strength.min === 'number' && ev.strength < w.strength.min) return false;
          if (typeof w.strength.max === 'number' && ev.strength > w.strength.max) return false;
        }
        if (w.conductivity) {
          if (typeof w.conductivity.min === 'number' && ev.conductivity < w.conductivity.min) return false;
          if (typeof w.conductivity.max === 'number' && ev.conductivity > w.conductivity.max) return false;
        }
        if (w.primary && ev.primarySub !== resolveSubstanceId(w.primary)) return false;
        if (typeof w.isAlloy === 'boolean' && ev.isAlloy !== w.isAlloy) return false;
        if (Array.isArray(w.tags)) {
          for (const tg of w.tags) {
            if (!ev.tags.includes(tg)) return false;
          }
        }
        return true;
      }

      // Format entity tag chips for UI display
      function formatEntityTags(tags) {
        if (!Array.isArray(tags) || tags.length === 0) return '';
        return tags.map(t => TAG_LABELS[t] || t).join('·');
      }
