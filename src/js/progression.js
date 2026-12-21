      const MAIN_STAGES = [
        {
          id: 'stage_1', num: 1, title: '机械启蒙', subtitle: '基础采掘与自动化供电',
          reqCount: 2, reward: 200,
          goals: [
            { id: 's1_iron',   kind: 'solid',        item: 'iron_ore',     target: 10, label: '交付铁矿石' },
            { id: 's1_copper', kind: 'solid',        item: 'copper_ingot', target: 8,  label: '冶炼并交付铜锭' },
            { id: 's1_power',  kind: 'steady_power', threshold: 40,        target: 8,  unit: 's', label: '全厂稳态供电 ≥40kW' }
          ]
        },
        {
          id: 'stage_2', num: 2, title: '热工革命', subtitle: '朗肯循环发电与高压蒸汽',
          reqCount: 2, reward: 450,
          goals: [
            { id: 's2_gen',    kind: 'steady_turbine', threshold: 150, target: 15, unit: 's', label: '汽/水轮机稳态发电 ≥150kW' },
            { id: 's2_press',  kind: 'steady_press',   threshold: 10,  target: 15, unit: 's', label: '任意热腔稳压 ≥10bar' },
            { id: 's2_ingots', kind: 'solid',          item: 'iron_ingot', target: 20, label: '批量冶炼交付铁锭' }
          ]
        },
        {
          id: 'stage_3', num: 3, title: '化工与气路', subtitle: '电解、水煤气与管道直输枢纽',
          reqCount: 2, reward: 800,
          goals: [
            { id: 's3_h2',      kind: 'fluid', fluid: 'h2', target: 3000, unit: 'SL', label: '管道直输氢气(H₂)至枢纽' },
            { id: 's3_co',      kind: 'fluid', fluid: 'co', target: 3000, unit: 'SL', label: '管道直输一氧化碳(CO)至枢纽' },
            { id: 's3_circuit', kind: 'solid', item: 'circuit', target: 14, label: '组装并交付电路板' }
          ]
        },
        {
          id: 'stage_4', num: 4, title: '精密铸造与物性工程', subtitle: '任意材质成型与物理属性约束',
          reqCount: 2, reward: 1300,
          goals: [
            { id: 's4_gear_any',  kind: 'entity_match', form: 'gear', target: 6, label: '铸造并交付齿轮' },
            { id: 's4_gear_high', kind: 'entity_match', form: 'gear', where: { meltC: { min: 1000 }, strength: { min: 70 } }, target: 6, label: '交付耐热高强齿轮 (熔点≥1000°C·强度≥70)' },
            { id: 's4_core',      kind: 'solid',        item: 'core', target: 6, label: '组装并交付智能核心' }
          ]
        },
        {
          id: 'stage_5', num: 5, title: '电化学与储能时代', subtitle: '接触法硫酸、铅冶金与可逆电化学储能',
          reqCount: 2, reward: 1900,
          goals: [
            { id: 's5_h2so4', kind: 'fluid',       fluid: 'h2so4',     target: 40,  unit: 'L', label: '管道直输硫酸(H₂SO₄)至枢纽' },
            { id: 's5_lead',  kind: 'solid',       item: 'lead_ingot', target: 12,  label: '冶炼并交付铅锭(Pb)' },
            { id: 's5_cell',  kind: 'steady_cell', threshold: 120,     target: 15,  unit: 's', label: '电化学槽稳态发电 ≥120kW' }
          ]
        },
        {
          id: 'stage_6', num: 6, title: '合成燃料与工业奇观', subtitle: '高压甲醇合成、燃料电池与全厂大协同',
          reqCount: 3, reward: 3600,
          goals: [
            { id: 's6_ch3oh', kind: 'fluid',        fluid: 'ch3oh',        target: 35,   unit: 'L',  label: '管道直输合成甲醇(CH₃OH)至枢纽' },
            { id: 's6_power', kind: 'steady_power', threshold: 450,        target: 20,   unit: 's',  label: '全厂稳态电力 ≥450kW' },
            { id: 's6_core',  kind: 'solid',        item: 'core',          target: 10,   label: '交付智能核心' },
            { id: 's6_prop',  kind: 'fluid_pair',   fluids: ['h2', 'o2'],  target: 6000, unit: 'SL', label: '向枢纽输送 H₂ 与 O₂ 推进剂' }
          ]
        }
      ];

      // Engineering Perks (strictly equipment-level engineering upgrades; never alters substance constants)
      const ENG_PERKS = [
        { id: 'hp_casing',        icon: '🛡️', name: '高强承压外壳', desc: '所有热化学腔体与储罐耐压上限 +5 bar' },
        { id: 'turbine_impeller', icon: '🌀', name: '高效汽轮叶轮', desc: '汽轮机与水轮机发电功率及上限 +25%' },
        { id: 'precision_mold',   icon: '⚙️', name: '精密铸造模具', desc: '铸造机铸造速度 +35%，铸件交付售价 +30%' },
        { id: 'hx_fins',          icon: '❄️', name: '强化换热翅片', desc: '换热器与导热管导热速率 +40%，普通管道自然散热减半' },
        { id: 'catalyst_bed',     icon: '⚗️', name: '流化床催化器', desc: '全化学反应速率 +30%（严格保持反应温度不变）' },
        { id: 'trade_protocol',       icon: '💹', name: '大宗贸易协议', desc: '高纯气体直输与阶段/合同奖励 +35%' },
        { id: 'electrochem_catalyst', icon: '🔋', name: '电化学催化电极', desc: '电化学槽各类电池与燃料电池充放电功率 +25%' }
      ];

      const CONTRACT_POOL = [
        { kind: 'steady_turbine', threshold: 220, target: 15, unit: 's',   reward: 950,  label: '汽/水轮机稳态发电 ≥220kW' },
        { kind: 'steady_power',   threshold: 450, target: 20, unit: 's',   reward: 1100, label: '全厂稳态供电 ≥450kW' },
        { kind: 'fluid',          fluid: 'h2',    target: 4000, unit: 'SL', reward: 900, label: '管道直输氢气(H₂)至枢纽' },
        { kind: 'fluid',          fluid: 'co',    target: 4500, unit: 'SL', reward: 880, label: '管道直输一氧化碳(CO)至枢纽' },
        { kind: 'fluid',          fluid: 'o2',    target: 5000, unit: 'SL', reward: 820, label: '管道直输氧气(O₂)至枢纽' },
        { kind: 'entity_match',   form: 'gear',   where: { meltC: { min: 1000 }, strength: { min: 70 } }, target: 8, unit: '个', reward: 1150, label: '交付耐热高强齿轮 (熔点≥1000°C·强度≥70)' },
        { kind: 'entity_match',   form: 'gear',   where: { meltC: { max: 10 } }, target: 8, unit: '个', reward: 960, label: '交付低温固态齿轮 (熔点≤10°C)' },
        { kind: 'entity_match',   form: 'gear',   where: { conductivity: { min: 0.5 } }, target: 8, unit: '个', reward: 1040, label: '交付高导齿轮 (导电率≥0.5)' },
        { kind: 'solid',          item: 'core',   target: 8,  unit: '个',  reward: 1350, label: '组装并交付智能核心' },
        { kind: 'solid',          item: 'circuit',target: 18, unit: '个',  reward: 860,  label: '组装并交付电路板' },
        { kind: 'fluid',          fluid: 'h2so4', target: 50, unit: 'L',   reward: 1120, label: '管道直输硫酸(H₂SO₄)至枢纽' },
        { kind: 'fluid',          fluid: 'ch3oh', target: 40, unit: 'L',   reward: 1380, label: '管道直输合成甲醇(CH₃OH)至枢纽' },
        { kind: 'solid',          item: 'lead_ingot', target: 16, unit: '个', reward: 940, label: '冶炼并交付铅锭(Pb)' },
        { kind: 'solid',          item: 'pbo2',   target: 12, unit: '个',  reward: 1080, label: '焙烧并交付二氧化铅(PbO₂)' },
        { kind: 'steady_cell',    threshold: 160, target: 15, unit: 's',   reward: 1200, label: '电化学槽稳态发电 ≥160kW' }
      ];

      // Procedural seeded terrain state
      const BIOMES = [
        { name: '工业蓝灰', floorA: '#161e2e', floorB: '#182133', water: '#0e4f6e', waterEdge: '#38bdf8', rock: '#334155', rockHi: '#64748b' },
        { name: '荒原苔绿', floorA: '#152223', floorB: '#182728', water: '#0f5257', waterEdge: '#2dd4bf', rock: '#3b4742', rockHi: '#6b7f76' },
        { name: '红土峡谷', floorA: '#23191b', floorB: '#281d1f', water: '#1d4d6b', waterEdge: '#60a5fa', rock: '#523833', rockHi: '#855f57' },
        { name: '极地冻原', floorA: '#162030', floorB: '#1a2639', water: '#114a7a', waterEdge: '#7dd3fc', rock: '#3d4f66', rockHi: '#7b93b0' }
      ];

      let mapSeed = 'F-2026';
      let currentBiome = BIOMES[0];
      let hubOrigin = { x: 4, y: 5 };
      let HUB_TILES = new Set();
      let ORE_MAP = {};
      let OBSTACLE_MAP = {}; // key -> 'water' | 'rock'

      function hashSeed(str) {
        let h = 2166136261 >>> 0;
        for (let i = 0; i < str.length; i++) {
          h ^= str.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return h >>> 0;
      }

      function mulberry32(a) {
        return function() {
          let t = (a += 0x6D2B79F5);
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }

      function randomSeedString() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let out = 'F-';
        for (let i = 0; i < 5; i++) {
          out += chars[Math.floor(Math.random() * chars.length)];
        }
        return out;
      }

      let terrainCacheCanvas = null;
      let terrainCacheDirty = true;
      let cachedWaterTiles = [];

      function generateMapFromSeed(seedStr) {
        terrainCacheDirty = true;
        mapSeed = (seedStr || '').trim() || randomSeedString();
        const rng = mulberry32(hashSeed(mapSeed));

        currentBiome = BIOMES[Math.floor(rng() * BIOMES.length)];
        HUB_TILES = new Set();
        ORE_MAP = {};
        OBSTACLE_MAP = {};

        // 1. Place 4x4 Hub near center of 48x48 map
        const hx = Math.floor((COLS - HUB_SIZE) / 2) - 1 + Math.floor(rng() * 3); // 21..23
        const hy = Math.floor((ROWS - HUB_SIZE) / 2) - 1 + Math.floor(rng() * 3); // 21..23
        const hubCx = hx + (HUB_SIZE - 1) / 2, hubCy = hy + (HUB_SIZE - 1) / 2;
        hubOrigin = { x: hx, y: hy };
        for (let dy = 0; dy < HUB_SIZE; dy++) {
          for (let dx = 0; dx < HUB_SIZE; dx++) {
            HUB_TILES.add(keyOf(hx + dx, hy + dy));
          }
        }

        const isNearHub = (x, y, pad = 2) =>
          x >= hx - pad && x <= hx + HUB_SIZE - 1 + pad && y >= hy - pad && y <= hy + HUB_SIZE - 1 + pad;
        const distToHub = (x, y) => Math.hypot(x - hubCx, y - hubCy);

        // Compact organic blob grower (prefers frontier tiles with more blob neighbors for smooth shapes)
        const growOrganicBlob = (sx, sy, targetSize, canUse, onAdd) => {
          const cells = [{ x: sx, y: sy }];
          const inBlob = new Set([keyOf(sx, sy)]);
          onAdd(sx, sy);
          for (let iter = 0; iter < targetSize * 8 && cells.length < targetSize; iter++) {
            const cands = [];
            for (const c of cells) {
              for (let d = 0; d < 4; d++) {
                const nx = c.x + DX[d], ny = c.y + DY[d];
                const nk = keyOf(nx, ny);
                if (!inBounds(nx, ny) || inBlob.has(nk) || !canUse(nx, ny)) continue;
                let adj = 0;
                for (let dd = 0; dd < 4; dd++) {
                  if (inBlob.has(keyOf(nx + DX[dd], ny + DY[dd]))) adj++;
                }
                cands.push({ x: nx, y: ny, k: nk, w: adj >= 2 ? 5 : 1 });
              }
            }
            if (!cands.length) break;
            let totW = 0;
            for (const cd of cands) totW += cd.w;
            let pick = rng() * totW;
            let chosen = cands[0];
            for (const cd of cands) {
              pick -= cd.w;
              if (pick <= 0) { chosen = cd; break; }
            }
            inBlob.add(chosen.k);
            onAdd(chosen.x, chosen.y);
            cells.push({ x: chosen.x, y: chosen.y });
          }
          return cells;
        };

        // 2. Water generation: 1 guaranteed starter lake + 1 meandering outer river + 4-5 distributed lakes
        const waterCenters = [];
        const canPlaceWater = (x, y, hubPad = 4) =>
          inBounds(x, y) && !isNearHub(x, y, hubPad) && !OBSTACLE_MAP[keyOf(x, y)];

        // 2a. Guaranteed starter lake (dist 7.5..12 from Hub) for accessible early steam/cooling
        const starterWaterAngle = rng() * Math.PI * 2;
        for (let tries = 0; tries < 60; tries++) {
          const ang = starterWaterAngle + (rng() - 0.5) * 0.9;
          const r = 8 + rng() * 4;
          const sx = Math.round(hubCx + Math.cos(ang) * r);
          const sy = Math.round(hubCy + Math.sin(ang) * r);
          if (!canPlaceWater(sx, sy, 4)) continue;
          const sz = 10 + Math.floor(rng() * 5); // 10..14 tiles
          growOrganicBlob(sx, sy, sz, (x, y) => canPlaceWater(x, y, 4), (x, y) => { OBSTACLE_MAP[keyOf(x, y)] = 'water'; });
          waterCenters.push({ x: sx, y: sy });
          break;
        }

        // 2b. Meandering outer river across one outer flank (keeps >= 12 tiles from Hub)
        const riverHorizontal = rng() < 0.5;
        const riverSide = rng() < 0.5 ? -1 : 1;
        const riverBaseOffset = riverSide * (14 + rng() * 5);
        const riverPhase = rng() * Math.PI * 2;
        const riverAmp = 2.5 + rng() * 2.5;
        const riverStart = 3 + Math.floor(rng() * 6);
        const riverEnd = (riverHorizontal ? COLS : ROWS) - 4 - Math.floor(rng() * 6);
        for (let t = riverStart; t <= riverEnd; t++) {
          const wave = Math.sin(t * 0.19 + riverPhase) * riverAmp;
          const cx = riverHorizontal ? t : Math.round(hubCx + riverBaseOffset + wave);
          const cy = riverHorizontal ? Math.round(hubCy + riverBaseOffset + wave) : t;
          const halfW = (Math.sin(t * 0.35 + riverPhase) > 0.3) ? 1 : 0;
          for (let o = -halfW; o <= 1; o++) {
            const wx = riverHorizontal ? cx : cx + o;
            const wy = riverHorizontal ? cy + o : cy;
            if (inBounds(wx, wy) && distToHub(wx, wy) >= 11 && !HUB_TILES.has(keyOf(wx, wy))) {
              OBSTACLE_MAP[keyOf(wx, wy)] = 'water';
            }
          }
        }

        // 2c. Distributed outer organic lakes (4..5 lakes spread across sectors)
        const extraLakes = 4 + Math.floor(rng() * 2);
        for (let l = 0; l < extraLakes; l++) {
          const sectorAng = (l / extraLakes) * Math.PI * 2 + rng() * 0.8;
          for (let tries = 0; tries < 50; tries++) {
            const ang = sectorAng + (rng() - 0.5) * 1.1;
            const r = 13 + rng() * 11;
            const sx = Math.max(2, Math.min(COLS - 3, Math.round(hubCx + Math.cos(ang) * r)));
            const sy = Math.max(2, Math.min(ROWS - 3, Math.round(hubCy + Math.sin(ang) * r)));
            if (!canPlaceWater(sx, sy, 6)) continue;
            if (waterCenters.some(wc => Math.hypot(wc.x - sx, wc.y - sy) < 9)) continue;
            const sz = 10 + Math.floor(rng() * 9); // 10..18 tiles
            growOrganicBlob(sx, sy, sz, (x, y) => canPlaceWater(x, y, 5), (x, y) => { OBSTACLE_MAP[keyOf(x, y)] = 'water'; });
            waterCenters.push({ x: sx, y: sy });
            break;
          }
        }

        // 3. Natural Rock outcrops/ridges (10..14 compact formations, clear of Hub & water shorelines)
        const isAdjacentToWater = (x, y) => {
          for (let d = 0; d < 4; d++) {
            if (OBSTACLE_MAP[keyOf(x + DX[d], y + DY[d])] === 'water') return true;
          }
          return false;
        };
        const rockClusters = 10 + Math.floor(rng() * 5);
        for (let r = 0; r < rockClusters; r++) {
          for (let tries = 0; tries < 40; tries++) {
            const rx = 1 + Math.floor(rng() * (COLS - 2));
            const ry = 1 + Math.floor(rng() * (ROWS - 2));
            if (isNearHub(rx, ry, 5) || OBSTACLE_MAP[keyOf(rx, ry)] || isAdjacentToWater(rx, ry)) continue;
            const sz = 2 + Math.floor(rng() * 4); // 2..5 tiles
            growOrganicBlob(
              rx, ry, sz,
              (x, y) => !isNearHub(x, y, 5) && !OBSTACLE_MAP[keyOf(x, y)] && !isAdjacentToWater(x, y),
              (x, y) => { OBSTACLE_MAP[keyOf(x, y)] = 'rock'; }
            );
            break;
          }
        }

        // 4. Compute reachable open tiles from Hub via BFS + distance to nearest water tile
        const reachable = new Set();
        const queue = [];
        for (const hk of HUB_TILES) {
          const [cx, cy] = hk.split(',').map(Number);
          for (let d = 0; d < 4; d++) {
            const nx = cx + DX[d], ny = cy + DY[d];
            const k = keyOf(nx, ny);
            if (inBounds(nx, ny) && !HUB_TILES.has(k) && !OBSTACLE_MAP[k] && !reachable.has(k)) {
              reachable.add(k);
              queue.push({ x: nx, y: ny });
            }
          }
        }
        for (let head = 0; head < queue.length; head++) {
          const cur = queue[head];
          for (let d = 0; d < 4; d++) {
            const nx = cur.x + DX[d], ny = cur.y + DY[d];
            const k = keyOf(nx, ny);
            if (inBounds(nx, ny) && !HUB_TILES.has(k) && !OBSTACLE_MAP[k] && !reachable.has(k)) {
              reachable.add(k);
              queue.push({ x: nx, y: ny });
            }
          }
        }

        // Multi-source BFS from all water tiles to compute waterDist[y][x]
        const waterDist = Array.from({ length: ROWS }, () => new Array(COLS).fill(999));
        const wq = [];
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            if (OBSTACLE_MAP[keyOf(x, y)] === 'water') {
              waterDist[y][x] = 0;
              wq.push({ x, y });
            }
          }
        }
        for (let h = 0; h < wq.length; h++) {
          const cur = wq[h];
          const nd = waterDist[cur.y][cur.x] + 1;
          for (let d = 0; d < 4; d++) {
            const nx = cur.x + DX[d], ny = cur.y + DY[d];
            if (inBounds(nx, ny) && waterDist[ny][nx] > nd) {
              waterDist[ny][nx] = nd;
              wq.push({ x: nx, y: ny });
            }
          }
        }

        // 5. Tiered & Spaced Ore Vein Generation (Starter Ring + Mid Industrial Ring + Outer Rich Mega-Veins)
        const veinCenters = [];
        const hasForeignOreNeighbor = (x, y, oreType) => {
          for (let d = 0; d < 4; d++) {
            const ot = ORE_MAP[keyOf(x + DX[d], y + DY[d])];
            if (ot && ot !== oreType) return true;
          }
          return false;
        };

        const placeSingleVein = (oreType, minSize, maxSize, opts = {}) => {
          const {
            minDist = 4.5, maxDist = 99, minSpacing = 5.5,
            targetAngle = null, angleSpread = Math.PI,
            maxWaterDist = 999
          } = opts;
          for (let tries = 0; tries < 140; tries++) {
            let ox, oy;
            if (targetAngle !== null) {
              const ang = targetAngle + (rng() - 0.5) * angleSpread;
              const r = minDist + rng() * Math.max(1, Math.min(maxDist, 24) - minDist);
              ox = Math.max(1, Math.min(COLS - 2, Math.round(hubCx + Math.cos(ang) * r)));
              oy = Math.max(1, Math.min(ROWS - 2, Math.round(hubCy + Math.sin(ang) * r)));
            } else {
              ox = 1 + Math.floor(rng() * (COLS - 2));
              oy = 1 + Math.floor(rng() * (ROWS - 2));
            }
            const k = keyOf(ox, oy);
            if (!reachable.has(k) || ORE_MAP[k] || isNearHub(ox, oy, 3)) continue;
            const dHub = distToHub(ox, oy);
            if (dHub < minDist || dHub > maxDist) continue;
            if (waterDist[oy][ox] > maxWaterDist) continue;
            if (hasForeignOreNeighbor(ox, oy, oreType)) continue;
            const spacingRelax = tries > 90 ? minSpacing * 0.72 : minSpacing;
            if (veinCenters.some(vc => Math.hypot(vc.x - ox, vc.y - oy) < spacingRelax)) continue;

            const sz = minSize + Math.floor(rng() * (maxSize - minSize + 1));
            const cells = growOrganicBlob(
              ox, oy, sz,
              (x, y) => reachable.has(keyOf(x, y)) && !ORE_MAP[keyOf(x, y)] && !isNearHub(x, y, 3) && !hasForeignOreNeighbor(x, y, oreType),
              (x, y) => { ORE_MAP[keyOf(x, y)] = oreType; }
            );
            if (cells.length >= 2) {
              veinCenters.push({ x: ox, y: oy, type: oreType });
              return true;
            }
          }
          return false;
        };

        // 5a. Starter Ring (dist 6.0..12.0): 1 Iron, 1 Copper, 1 Coal cleanly separated in 3 sectors (120° apart)
        const baseAng = rng() * Math.PI * 2;
        const starterTypes = ['iron_ore', 'copper_ore', 'coal'];
        for (let i = 0; i < 3; i++) {
          placeSingleVein(starterTypes[i], 4, 6, {
            minDist: 6.0, maxDist: 12.0, minSpacing: 5,
            targetAngle: baseAng + i * (Math.PI * 2 / 3), angleSpread: 0.9
          });
        }

        // 5b. Guaranteed Lakeside Coal Vein (for convenient steam power plant siting)
        placeSingleVein('coal', 6, 9, { minDist: 7, maxDist: 20, minSpacing: 5, maxWaterDist: 5 });

        // 5c. Mid Industrial Ring (dist 10..19)
        for (let i = 0; i < 4; i++) placeSingleVein('iron_ore', 6, 9, { minDist: 10, maxDist: 19, minSpacing: 6 });
        for (let i = 0; i < 4; i++) placeSingleVein('copper_ore', 6, 9, { minDist: 10, maxDist: 19, minSpacing: 6 });
        for (let i = 0; i < 3; i++) placeSingleVein('coal', 5, 8, { minDist: 10, maxDist: 19, minSpacing: 6 });
        for (let i = 0; i < 3; i++) placeSingleVein('galena_ore', 5, 8, { minDist: 10, maxDist: 20, minSpacing: 6 });

        // 5d. Outer Rich Mega-Deposits (dist 17+, larger 8..14 tile veins rewarding rail/long-belt expansion)
        for (let i = 0; i < 5; i++) placeSingleVein('iron_ore', 9, 14, { minDist: 17, maxDist: 34, minSpacing: 7 });
        for (let i = 0; i < 4; i++) placeSingleVein('copper_ore', 9, 14, { minDist: 17, maxDist: 34, minSpacing: 7 });
        for (let i = 0; i < 4; i++) placeSingleVein('coal', 8, 13, { minDist: 17, maxDist: 34, minSpacing: 7 });
        for (let i = 0; i < 3; i++) placeSingleVein('galena_ore', 8, 12, { minDist: 18, maxDist: 34, minSpacing: 7 });

        initEnvTempGrid();
      }

      function getObstacle(x, y) {
        return OBSTACLE_MAP[keyOf(x, y)] || null;
      }

      // ===== Audio Engine (Web Audio API) =====
      let audioCtx = null;
      let muted = false;

      function ensureAudio() {
        if (muted) return null;
        if (!audioCtx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) audioCtx = new AC();
        }
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
        return audioCtx;
      }

      function playTone(freq, duration, type = 'sine', gainVal = 0.06, slideTo = null) {
        const ctx = ensureAudio();
        if (!ctx) return;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
        gain.gain.setValueAtTime(gainVal, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + duration);
      }

      function sfxPlace() { playTone(320, 0.06, 'triangle', 0.07, 460); }
      function sfxRotate() { playTone(520, 0.05, 'sine', 0.05, 620); }
      function sfxDemolish() { playTone(220, 0.08, 'sawtooth', 0.05, 110); }
      function sfxCoin() { playTone(740, 0.07, 'sine', 0.04, 1080); }
      function sfxOrder() {
        playTone(523.25, 0.12, 'triangle', 0.08);
        setTimeout(() => playTone(659.25, 0.12, 'triangle', 0.08), 90);
        setTimeout(() => playTone(783.99, 0.22, 'triangle', 0.09), 180);
      }

      // ===== Game State =====
      let grid = [];
      let coins = 120;
      let orderIndex = 0;
      let orderProgress = 0;
      let currentOrder = null;
      let stageIndex = 0;
      let stageProg = {};
      let deliveredFluids = {};
      let hubFluidCoinFrac = 0;
      let activePerks = [];
      let pendingPerkChoices = [];
      let freeContracts = [];
      let selectedContractIdx = 0;
      let contractSeq = 1;

      let activeTool = 'pan';
      let placeDir = 1; // Right
      let paused = false;
      let speedMult = 1;
      let showPowerOverlay = false;
      let showThermalOverlay = false;
      let creativeMode = false;
      let selectedCell = null; // { x, y }
      let selectedTerrain = null; // { x, y }
      let deliveredCounts = {}; // itemType -> count

      let incomeLog = []; // { time, amount }
      let particles = []; // floating text & sparks
      let beltAnimTime = 0;
      let bailoutTimer = 0;

      // Building placement preview state
      let buildPreview = null; // { x, y }

      function isPlaceableBuildingTool(tool) {
        return tool !== 'pan' && !isBeltType(tool) && !isDragPipeTool(tool) && tool !== 'demolish';
      }

      function hasHoverPreview(tool) {
        return tool !== 'pan' && tool !== 'demolish';
      }

      function hasTerminalCoverage(tx, ty) {
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (b && b.type === 'terminal' && circleIntersectsTile(x + 0.5, y + 0.5, TERMINAL_SUPPLY_RADIUS, tx, ty)) {
              return true;
            }
          }
        }
        return false;
      }

      function evaluatePlacement(x, y, type) {
        if (!inBounds(x, y)) return { ok: false, reason: '超出地图边界' };
        if (isHub(x, y)) return { ok: false, reason: '交易中心不可覆盖' };
        const obs = getObstacle(x, y);
        const existing = grid[y][x];
        const canReplaceBelt = existing && isBeltType(existing.type) && (
          type === 'splitter' || type === 'merger' || type === 'storage' || (isBeltType(type) && type !== existing.type)
        );
        const canReplacePipe = type === 'valve' && existing && existing.type === 'pipe';
        const canReplaceForBridge = type === 'bridge' && existing && (isBeltType(existing.type) || isDragPipeTool(existing.type));
        if (existing && !canReplaceBelt && !canReplacePipe && !canReplaceForBridge) return { ok: false, reason: '已有建筑' };
        if (type === 'pump') {
          if (obs !== 'water') return { ok: false, reason: '需放置在水域上', toast: '液体泵必须放置在水域上' };
          const netCost = creativeMode ? 0 : (COSTS[type] || 0);
          if (!creativeMode && coins < netCost) return { ok: false, reason: `金币不足 $${netCost}`, toast: `金币不足，需要 $${netCost}` };
          const hasPwr = hasTerminalCoverage(x, y);
          return { ok: true, reason: hasPwr ? '可抽取 水(H₂O)' : '可抽水 (需供电)', canReplaceBelt: false, canReplacePipe: false, canReplaceForBridge: false, replacedCost: 0, netCost };
        }
        if (obs === 'water') return { ok: false, reason: '水域无法建造', toast: '水域无法建造（仅限液体泵）' };
        if (obs === 'rock') return { ok: false, reason: '岩石障碍', toast: '岩石障碍无法建造，请绕行铺设' };

        if (type === 'chamber_ext') {
          if (!hasAdjacentChamber(x, y)) return { ok: false, reason: '需紧贴反应腔或扩展模块', toast: '扩展腔体必须紧贴电热反应腔或已有扩展模块放置' };
          if (getAdjacentChamberHosts(x, y, false).size > 1) return { ok: false, reason: '不可桥接两座独立反应腔', toast: '扩展腔体不能同时桥接两座独立的电热反应腔' };
        }
        if (isThermalChamber(type)) {
          if (getAdjacentChamberHosts(x, y, true).size > 0) return { ok: false, reason: '不可贴靠其他反应腔扩展模块', toast: '新反应腔/火炉不能直接贴靠其他腔体的扩展模块' };
        }
        if (type === 'tank_ext') {
          if (!hasAdjacentTank(x, y)) return { ok: false, reason: '需紧贴储罐或储罐扩展模块', toast: '储罐扩展模块必须紧贴普通储罐、高压储罐或已有储罐扩展放置' };
          if (getAdjacentTankHosts(x, y, false).size > 1) return { ok: false, reason: '不可桥接两座独立储罐', toast: '储罐扩展模块不能同时桥接两座独立的储罐' };
        }
        if (isTank(type)) {
          if (getAdjacentTankHosts(x, y, true).size > 0) return { ok: false, reason: '不可贴靠其他储罐的扩展模块', toast: '新储罐不能直接贴靠其他储罐的扩展模块' };
        }
        const ore = getOre(x, y);
        if (type === 'miner') {
          if (!ore) return { ok: false, reason: '缺少矿脉', toast: '采矿机必须放在矿脉（蓝/橙/黑晶石）上' };
          const netCost = creativeMode ? 0 : (COSTS[type] || 0);
          if (!creativeMode && coins < netCost) return { ok: false, reason: `金币不足 $${netCost}`, toast: `金币不足，需要 $${netCost}` };
          const hasPwr = hasTerminalCoverage(x, y);
          return { ok: true, reason: hasPwr ? `可开采 ${ITEMS[ore].name}` : `可开采 (需供电)`, canReplaceBelt: false, canReplacePipe: false, canReplaceForBridge: false, replacedCost: 0, netCost };
        }
        if (!isBeltType(type) && !isDragPipeTool(type) && type !== 'bridge' && ore) {
          return { ok: false, reason: '矿脉仅限采矿机', toast: '矿脉上只能放置采矿机、传送带、管道或运输桥' };
        }
        const replacedCost = canReplaceBelt ? (COSTS[existing.type] || COSTS.belt) : canReplacePipe ? COSTS.pipe : canReplaceForBridge ? (COSTS[existing.type] || 0) : 0;
        const netCost = creativeMode ? 0 : Math.max(0, (COSTS[type] || 0) - replacedCost);
        if (!creativeMode && coins < netCost) {
          return { ok: false, reason: `金币不足 $${netCost}`, toast: `金币不足，需要 $${netCost}` };
        }
        const meta = { ok: true, canReplaceBelt, canReplacePipe, canReplaceForBridge, replacedCost, netCost };
        if (canReplaceBelt) {
          return { ...meta, reason: `替换传送带 (${DIR_ARROWS[existing.dir]})` };
        }
        if (canReplacePipe) {
          return { ...meta, reason: `覆盖管道 (${DIR_ARROWS[inferPipeDir(x, y)]})` };
        }
        if (canReplaceForBridge) {
          const rLbl = existing.type === 'insulated_belt' ? '隧道传送带' : existing.type === 'belt' ? '传送带' : existing.type === 'hp_pipe' ? '高压管' : existing.type === 'insulated_pipe' ? '隔热管' : existing.type === 'heat_pipe' ? '导热管' : '低压管';
          if (isFluidContainer(existing.type)) {
            const fTot = getFluidTotal(existing.fluids || {});
            if (fTot > 0.05) {
              const fKind = getFluidMapKind(existing.fluids || {});
              const unit = fKind === 'gas' ? 'SL' : 'L';
              const amtStr = fKind === 'gas' ? Math.round(fTot) + unit : fTot.toFixed(1) + unit;
              return { ...meta, reason: `覆盖${rLbl}为运输桥 (含${amtStr}，优先回挤/余量弃掉)` };
            }
          } else if (isBeltType(existing.type) && existing.item) {
            const iName = (ITEMS[existing.item.type] && ITEMS[existing.item.type].name) || '物品';
            return { ...meta, reason: `覆盖传送带为运输桥 (含${iName}将弃掉)` };
          }
          return { ...meta, reason: `覆盖${rLbl}为运输桥` };
        }
        if (isConsumerMachine(type) && !hasTerminalCoverage(x, y)) {
          return { ...meta, reason: '可建造 (未通电)' };
        }
        if (type === 'chamber_ext') return { ...meta, reason: creativeMode ? '可拼接扩展腔体 (免费)' : `可拼接扩展腔体 ($${COSTS.chamber_ext})` };
        if (type === 'tank_ext') return { ...meta, reason: creativeMode ? '可拼接储罐扩展 (免费)' : `可拼接储罐扩展 ($${COSTS.tank_ext})` };
        if (type === 'terminal') return { ...meta, reason: '供电半径 3.5 格' };
        if (type === 'relay') return { ...meta, reason: '无线中继 8.0 格' };
        return { ...meta, reason: '可建造' };
      }

      // Pointer drag & long-press box-select state
      let isPointerDown = false;
      let pointerId = null;
      let dragMoved = false;
      let lastDragTile = null;
      let pendingCrossTile = null;
      let downTile = null;
      let downClientX = 0;
      let downClientY = 0;
      let longPressTimer = null;
      let longPressTile = null;
      let longPressStartTs = 0;
      let boxSelecting = false;
      let boxSelection = null; // { x1, y1, x2, y2 }

      // Canvas layout & Camera metrics
      const canvas = document.getElementById('gameCanvas');
      const ctx = canvas.getContext('2d');
      const stageWrap = document.getElementById('stageWrap');
      const BASE_TILE = 38;
      let tileSize = BASE_TILE;
      let viewW = 360;
      let viewH = 480;
      let dpr = 1;

      const cam = { x: 0, y: 0, zoom: 1, minZoom: 0.22, maxZoom: 2.2 };
      const activePointers = new Map();
      let pinchStartDist = 0;
      let pinchStartZoom = 1;
      let pinchWorldCenter = null;

      function getActiveInspectorBottomOcclusion() {
        let occ = 0;
        const inspBar = document.getElementById('inspectorBar');
        if (inspBar && inspBar.classList.contains('show')) {
          occ = Math.max(occ, (inspBar.offsetHeight || 0) + 16);
        }
        const batchBar = document.getElementById('batchDemolishBar');
        if (batchBar && batchBar.classList.contains('show')) {
          occ = Math.max(occ, (batchBar.offsetHeight || 0) + 16);
        }
        return occ;
      }

      function clampCamera() {
        const mapW = COLS * tileSize * cam.zoom;
        const mapH = ROWS * tileSize * cam.zoom;
        const margin = 80;
        const bottomMargin = Math.max(110, getActiveInspectorBottomOcclusion() + 44);
        if (mapW <= viewW) {
          cam.x = (viewW - mapW) / 2;
        } else {
          cam.x = Math.min(margin, Math.max(viewW - mapW - margin, cam.x));
        }
        if (mapH + bottomMargin <= viewH) {
          const idealY = Math.min(margin, (viewH - bottomMargin - mapH) / 2);
          cam.y = idealY;
        } else {
          cam.y = Math.min(margin, Math.max(viewH - mapH - bottomMargin, cam.y));
        }
      }

      function ensureSelectedVisibleAboveInspector() {
        const target = selectedCell || selectedTerrain;
        if (!target) return;
        const occ = getActiveInspectorBottomOcclusion();
        if (occ <= 0) return;
        const tileBottomY = cam.y + (target.y + 1) * tileSize * cam.zoom;
        const safeBottomY = viewH - occ - 26;
        if (tileBottomY > safeBottomY) {
          cam.y -= (tileBottomY - safeBottomY);
          clampCamera();
          render();
        }
      }

      function centerCamera(zoomLevel = null) {
        if (zoomLevel !== null) {
          cam.zoom = Math.max(cam.minZoom, Math.min(cam.maxZoom, zoomLevel));
        } else {
          cam.zoom = 1;
        }
        const cx = (hubOrigin.x + HUB_SIZE / 2) * tileSize;
        const cy = (hubOrigin.y + HUB_SIZE / 2) * tileSize;
        cam.x = viewW / 2 - cx * cam.zoom;
        cam.y = viewH / 2 - cy * cam.zoom;
        clampCamera();
        updateZoomLabel();
      }

      function zoomAround(factor, clientX = null, clientY = null) {
        const rect = canvas.getBoundingClientRect();
        const sx = clientX !== null ? (clientX - rect.left) : viewW / 2;
        const sy = clientY !== null ? (clientY - rect.top) : viewH / 2;
        const wx = (sx - cam.x) / cam.zoom;
        const wy = (sy - cam.y) / cam.zoom;
        cam.zoom = Math.max(cam.minZoom, Math.min(cam.maxZoom, cam.zoom * factor));
        cam.x = sx - wx * cam.zoom;
        cam.y = sy - wy * cam.zoom;
        clampCamera();
        updateZoomLabel();
      }

      function updateZoomLabel() {
        const btn = document.getElementById('btnRecenter');
        if (btn) btn.textContent = Math.round(cam.zoom * 100) + '%';
      }

      // ===== Grid Helpers =====
      function inBounds(x, y) {
        return x >= 0 && x < COLS && y >= 0 && y < ROWS;
      }

      function keyOf(x, y) {
        return x + ',' + y;
      }

      function isHub(x, y) {
        return HUB_TILES.has(keyOf(x, y));
      }

      function getOre(x, y) {
        return ORE_MAP[keyOf(x, y)] || null;
      }

      function makeEmptyGrid() {
        const g = [];
        for (let y = 0; y < ROWS; y++) {
          const row = [];
          for (let x = 0; x < COLS; x++) {
            row.push(null);
          }
          g.push(row);
        }
        return g;
      }

