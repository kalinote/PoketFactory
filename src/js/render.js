      function strokeBeltGeometry(x, y, b, inputs, lineWidth, color, capStyle = 'butt') {
        const px = x * tileSize;
        const py = y * tileSize;
        const cx = px + tileSize / 2;
        const cy = py + tileSize / 2;
        const half = tileSize / 2;
        const ox = cx + DX[b.dir] * half;
        const oy = cy + DY[b.dir] * half;

        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = capStyle;
        ctx.lineJoin = 'round';

        if (inputs.length === 1) {
          const inDir = inputs[0];
          const ix = cx + DX[inDir] * half;
          const iy = cy + DY[inDir] * half;
          ctx.beginPath();
          ctx.moveTo(ix, iy);
          if ((inDir + 2) % 4 === b.dir) {
            ctx.lineTo(ox, oy);
          } else {
            ctx.quadraticCurveTo(cx, cy, ox, oy);
          }
          ctx.stroke();
        } else if (inputs.length === 0) {
          // Standalone or start belt: straight from back-inset to front edge
          const backDir = (b.dir + 2) % 4;
          const sx = cx + DX[backDir] * (half * 0.62);
          const sy = cy + DY[backDir] * (half * 0.62);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ox, oy);
          ctx.stroke();
        } else {
          // Merge junction: draw each input arm smoothly curving/meeting toward output
          for (const inDir of inputs) {
            const ix = cx + DX[inDir] * half;
            const iy = cy + DY[inDir] * half;
            ctx.beginPath();
            ctx.moveTo(ix, iy);
            if ((inDir + 2) % 4 === b.dir) {
              ctx.lineTo(ox, oy);
            } else {
              ctx.quadraticCurveTo(cx, cy, ox, oy);
            }
            ctx.stroke();
          }
        }
      }

      function drawBeltChevrons(x, y, b, inputs) {
        const px = x * tileSize;
        const py = y * tileSize;
        const cx = px + tileSize / 2;
        const cy = py + tileSize / 2;
        const half = tileSize / 2;
        const phase = (beltAnimTime * 1.85) % 1;
        const ox = cx + DX[b.dir] * half;
        const oy = cy + DY[b.dir] * half;

        // Draw 2 moving chevrons along the belt path so motion feels continuous
        for (let k = 0; k < 2; k++) {
          const t = (phase + k * 0.5) % 1;
          let ax, ay, dir;
          if (inputs.length === 1 && (inputs[0] + 2) % 4 !== b.dir) {
            // Smoothly follow quadratic curve on turns
            const inDir = inputs[0];
            const ix = cx + DX[inDir] * half;
            const iy = cy + DY[inDir] * half;
            const mt = 1 - t;
            ax = mt * mt * ix + 2 * mt * t * cx + t * t * ox;
            ay = mt * mt * iy + 2 * mt * t * cy + t * t * oy;
            const tx = 2 * mt * (cx - ix) + 2 * t * (ox - cx);
            const ty = 2 * mt * (cy - iy) + 2 * t * (oy - cy);
            const ang = Math.atan2(ty, tx);
            ctx.save();
            ctx.translate(ax, ay);
            ctx.rotate(ang);
            const sz = tileSize * 0.14;
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
            ctx.lineWidth = 1.8;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(-sz * 0.6, -sz * 0.9);
            ctx.lineTo(sz * 0.7, 0);
            ctx.lineTo(-sz * 0.6, sz * 0.9);
            ctx.stroke();
            ctx.restore();
            continue;
          }
          const off = (t - 0.5) * tileSize * 0.85;
          ax = cx + DX[b.dir] * off;
          ay = cy + DY[b.dir] * off;
          dir = b.dir;
          ctx.save();
          ctx.translate(ax, ay);
          ctx.rotate((dir - 1) * Math.PI / 2);
          const sz = tileSize * 0.14;
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(-sz * 0.6, -sz * 0.9);
          ctx.lineTo(sz * 0.7, 0);
          ctx.lineTo(-sz * 0.6, sz * 0.9);
          ctx.stroke();
          ctx.restore();
        }
      }

      function drawArrow(cx, cy, dir, size, color) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((dir - 1) * Math.PI / 2);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(size, 0);
        ctx.lineTo(-size * 0.65, -size * 0.7);
        ctx.lineTo(-size * 0.25, 0);
        ctx.lineTo(-size * 0.65, size * 0.7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      function drawItem(cx, cy, itemType, scale = 1, tempC = AMBIENT_TEMP, mat = null) {
        const def = ITEMS[itemType];
        if (!def) return;
        const r = tileSize * 0.23 * scale;
        ctx.save();
        ctx.translate(cx, cy);
        // Subtle warm thermal glow for hot items (e.g. freshly smelted ingots)
        if (tempC >= 200) {
          const heat = Math.min(1, (tempC - 200) / 800);
          ctx.fillStyle = `rgba(249, 115, 22, ${(0.22 + heat * 0.35).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(0, 0, r * 1.48, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = (mat && mat.color) ? mat.color : def.color;
        ctx.strokeStyle = def.stroke;
        ctx.lineWidth = 1.6;

        if (def.shape === 'ore' || def.shape === 'coal') {
          ctx.beginPath();
          ctx.moveTo(0, -r);
          ctx.lineTo(r * 0.9, -r * 0.3);
          ctx.lineTo(r * 0.7, r * 0.85);
          ctx.lineTo(-r * 0.75, r * 0.75);
          ctx.lineTo(-r * 0.95, -r * 0.2);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          if (def.shape === 'coal') {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
            ctx.beginPath();
            ctx.arc(-r * 0.2, -r * 0.2, r * 0.25, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (def.shape === 'ingot') {
          drawRoundedRect(-r * 1.05, -r * 0.65, r * 2.1, r * 1.3, 3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.35)';
          ctx.fillRect(-r * 0.7, -r * 0.35, r * 1.4, r * 0.28);
        } else if (def.shape === 'gear') {
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.92, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.38, 0, Math.PI * 2);
          ctx.fill();
        } else if (def.shape === 'circuit') {
          drawRoundedRect(-r * 0.95, -r * 0.95, r * 1.9, r * 1.9, 3);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(-r * 0.5, 0);
          ctx.lineTo(0, 0);
          ctx.lineTo(0, -r * 0.5);
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(-r * 0.25, -r * 0.25, r * 0.5, r * 0.5);
        } else if (def.shape === 'core') {
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (Math.PI / 3) * i - Math.PI / 6;
            const px = Math.cos(a) * r * 1.08;
            const py = Math.sin(a) * r * 1.08;
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#e0f2fe';
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else if (def.shape === 'package') {
          drawRoundedRect(-r * 1.05, -r * 0.95, r * 2.1, r * 1.9, 3);
          ctx.fill();
          ctx.stroke();
          // Cross strapping bands
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = Math.max(1.2, r * 0.22);
          ctx.beginPath();
          ctx.moveTo(-r * 1.0, 0); ctx.lineTo(r * 1.0, 0);
          ctx.moveTo(0, -r * 0.9); ctx.lineTo(0, r * 0.9);
          ctx.stroke();
          const cnt = (mat && mat.kind === 'package' && Array.isArray(mat.items)) ? mat.items.length : 0;
          if (cnt > 0 && r >= 5) {
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(-r * 0.58, -r * 0.48, r * 1.16, r * 0.96);
            ctx.fillStyle = '#fef3c7';
            ctx.font = `700 ${Math.max(8, Math.round(r * 0.88))}px monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(cnt), 0, 0.5);
          }
        } else if (def.shape === 'canister') {
          const evC = (mat && mat.kind === 'canister') ? evalSolidEntity({ type: 'canister', mat }) : null;
          ctx.fillStyle = (evC && evC.color) ? evC.color : def.color;
          // Cylindrical pressurized bottle body
          drawRoundedRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.62, r * 0.36);
          ctx.fill();
          ctx.stroke();
          // Metallic neck/cap
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(-r * 0.34, -r * 1.08, r * 0.68, r * 0.38);
          ctx.strokeRect(-r * 0.34, -r * 1.08, r * 0.68, r * 0.38);
          // Glass highlight stripe
          ctx.fillStyle = 'rgba(255,255,255,0.42)';
          ctx.fillRect(-r * 0.44, -r * 0.42, r * 0.24, r * 0.98);
        }
        ctx.restore();
      }

      // ===== Phase 1: Offscreen SpriteBank (128x128 HiDPI) & Static Terrain Chunk Baking =====
      const SPRITE_SIZE = 128;
      const spriteCache = new Map();

      function bakeChassisBase(c, S, borderCol, topBg, botBg, radius = 18) {
        const p = 7, w = S - p * 2, h = S - p * 2;
        // Soft drop shadow
        c.save();
        c.fillStyle = 'rgba(0, 0, 0, 0.36)';
        c.beginPath();
        if (c.roundRect) c.roundRect(p + 2, p + 5, w, h, radius); else c.rect(p + 2, p + 5, w, h);
        c.fill();
        // Main metallic gradient chassis
        const g = c.createLinearGradient(0, p, 0, p + h);
        g.addColorStop(0, topBg);
        g.addColorStop(1, botBg);
        c.fillStyle = g;
        c.beginPath();
        if (c.roundRect) c.roundRect(p, p, w, h, radius); else c.rect(p, p, w, h);
        c.fill();
        // Top metallic bevel specular highlight
        c.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(p + radius, p + 3);
        c.lineTo(p + w - radius, p + 3);
        c.stroke();
        // Outer industrial rim
        c.strokeStyle = borderCol;
        c.lineWidth = 4.5;
        c.beginPath();
        if (c.roundRect) c.roundRect(p, p, w, h, radius); else c.rect(p, p, w, h);
        c.stroke();
        // 4 recessed corner rivets
        c.fillStyle = 'rgba(148, 163, 184, 0.55)';
        for (const [rx, ry] of [[p + 13, p + 13], [p + w - 13, p + 13], [p + 13, p + h - 13], [p + w - 13, p + h - 13]]) {
          c.beginPath(); c.arc(rx, ry, 3.2, 0, Math.PI * 2); c.fill();
        }
        c.restore();
      }

      function getBuildingSprite(type, variant = '') {
        const key = variant ? `${type}:${variant}` : type;
        if (spriteCache.has(key)) return spriteCache.get(key);

        const cv = document.createElement('canvas');
        cv.width = SPRITE_SIZE;
        cv.height = SPRITE_SIZE;
        const c = cv.getContext('2d');
        const S = SPRITE_SIZE, cx = S / 2, cy = S / 2;

        if (type === 'furnace') {
          bakeChassisBase(c, S, '#f97316', '#5c1d0b', '#2b0d06', 18);
          // Refractory brick inner ring
          c.fillStyle = '#1c0a04';
          c.beginPath(); c.arc(cx, cy, 34, 0, Math.PI * 2); c.fill();
          c.strokeStyle = '#c2410c'; c.lineWidth = 4; c.stroke();
          // Glowing hearth core
          const hg = c.createRadialGradient(cx, cy, 4, cx, cy, 26);
          hg.addColorStop(0, '#fef08a'); hg.addColorStop(0.45, '#f97316'); hg.addColorStop(1, '#7c2d12');
          c.fillStyle = hg;
          c.beginPath(); c.arc(cx, cy, 25, 0, Math.PI * 2); c.fill();
          // Vent louver ticks around hearth
          c.strokeStyle = 'rgba(255, 237, 213, 0.35)'; c.lineWidth = 2.5;
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            c.beginPath(); c.moveTo(cx + Math.cos(a) * 28, cy + Math.sin(a) * 28); c.lineTo(cx + Math.cos(a) * 35, cy + Math.sin(a) * 35); c.stroke();
          }
        } else if (type === 'smelter') {
          bakeChassisBase(c, S, '#fb923c', '#3b1d14', '#180d0b', 18);
          // 4 copper arc-furnace busbars
          c.fillStyle = '#d97706';
          for (const [bx, by] of [[24, 24], [S - 36, 24], [24, S - 36], [S - 36, S - 36]]) {
            c.fillRect(bx, by, 12, 12);
          }
          // Ceramic crucible ring
          c.fillStyle = '#0f172a';
          c.beginPath(); c.arc(cx, cy, 32, 0, Math.PI * 2); c.fill();
          c.strokeStyle = '#fb923c'; c.lineWidth = 4; c.stroke();
          const eg = c.createRadialGradient(cx, cy, 3, cx, cy, 24);
          eg.addColorStop(0, '#fff7ed'); eg.addColorStop(0.4, '#fb923c'); eg.addColorStop(1, '#9a3412');
          c.fillStyle = eg;
          c.beginPath(); c.arc(cx, cy, 23, 0, Math.PI * 2); c.fill();
        } else if (type === 'chamber_ext' || type === 'tank_ext') {
          const roleCol = variant === 'insulate' ? '#fbbf24' : (variant === 'catalyst' || variant === 'stir') ? '#c084fc' : '#38bdf8';
          const isHP = variant.includes('hp');
          bakeChassisBase(c, S, roleCol, isHP ? '#332615' : '#212e45', isHP ? '#1c150c' : '#111928', 16);
          // Inner industrial ribs
          c.strokeStyle = roleCol + '55'; c.lineWidth = 3;
          c.strokeRect(24, 24, S - 48, S - 48);
          c.strokeStyle = 'rgba(148,163,184,0.22)'; c.lineWidth = 2;
          for (let ry = 36; ry <= S - 36; ry += 18) {
            c.beginPath(); c.moveTo(28, ry); c.lineTo(S - 28, ry); c.stroke();
          }
        } else if (type === 'tank' || type === 'hp_tank') {
          const isHP = type === 'hp_tank';
          bakeChassisBase(c, S, isHP ? '#f59e0b' : '#38bdf8', isHP ? '#3b2c15' : '#24344d', isHP ? '#1b140a' : '#111a2b', 20);
          // Heavy reinforcement hoops for HP tank
          if (isHP) {
            c.strokeStyle = 'rgba(251, 191, 36, 0.45)'; c.lineWidth = 5;
            c.beginPath(); c.moveTo(14, 34); c.lineTo(S - 14, 34); c.moveTo(14, S - 34); c.lineTo(S - 14, S - 34); c.stroke();
          }
          // Recessed sight glass window frame
          c.fillStyle = '#070d19';
          c.beginPath();
          if (c.roundRect) c.roundRect(22, 18, S - 44, S - 36, 10); else c.rect(22, 18, S - 44, S - 36);
          c.fill();
          c.strokeStyle = 'rgba(148, 163, 184, 0.42)'; c.lineWidth = 2.5; c.stroke();
          // Graduated tick marks on sight glass
          c.strokeStyle = 'rgba(148, 163, 184, 0.35)'; c.lineWidth = 2;
          for (let gy = 34; gy <= S - 34; gy += 16) {
            c.beginPath(); c.moveTo(25, gy); c.lineTo(35, gy); c.stroke();
          }
        } else if (type === 'cell') {
          bakeChassisBase(c, S, '#a3e635', '#172a1c', '#0b1410', 18);
          c.fillStyle = '#07110d';
          c.fillRect(22, 24, S - 44, S - 48);
          c.strokeStyle = 'rgba(163, 230, 53, 0.55)'; c.lineWidth = 2.5;
          c.strokeRect(22, 24, S - 44, S - 48);
          c.fillStyle = '#38bdf8'; c.fillRect(28, 16, 12, 10);
          c.fillStyle = '#fbbf24'; c.fillRect(S - 40, 16, 12, 10);
        } else if (type === 'turbine' || type === 'hydro_turbine') {
          const isH = type === 'hydro_turbine';
          bakeChassisBase(c, S, isH ? '#38bdf8' : '#34d399', isH ? '#122c3f' : '#103028', '#09151a', 18);
          // Copper stator coil ring
          c.fillStyle = '#070f18';
          c.beginPath(); c.arc(cx, cy, 38, 0, Math.PI * 2); c.fill();
          c.strokeStyle = isH ? '#0284c7' : '#059669'; c.lineWidth = 6; c.stroke();
          c.strokeStyle = 'rgba(251, 191, 36, 0.5)'; c.lineWidth = 2.5;
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            c.beginPath(); c.moveTo(cx + Math.cos(a) * 32, cy + Math.sin(a) * 32); c.lineTo(cx + Math.cos(a) * 40, cy + Math.sin(a) * 40); c.stroke();
          }
        } else if (type === 'miner') {
          bakeChassisBase(c, S, '#38bdf8', '#25354e', '#111a29', 16);
          // Hazard stripes at bottom edge
          c.fillStyle = 'rgba(250, 204, 21, 0.25)';
          c.fillRect(22, S - 24, S - 44, 8);
          // Heavy drill bore collar
          c.fillStyle = '#09111e';
          c.beginPath(); c.arc(cx, cy, 31, 0, Math.PI * 2); c.fill();
          c.strokeStyle = '#64748b'; c.lineWidth = 5; c.stroke();
          c.strokeStyle = '#38bdf8'; c.lineWidth = 2.5;
          c.beginPath(); c.arc(cx, cy, 18, 0, Math.PI * 2); c.stroke();
          c.fillStyle = '#94a3b8'; c.beginPath(); c.arc(cx, cy, 8, 0, Math.PI * 2); c.fill();
        } else if (type === 'pump') {
          bakeChassisBase(c, S, '#38bdf8', '#0c3554', '#081b2e', 22);
          c.fillStyle = '#071422';
          c.beginPath(); c.arc(cx, cy, 34, 0, Math.PI * 2); c.fill();
          c.strokeStyle = '#38bdf8'; c.lineWidth = 4.5; c.stroke();
          c.strokeStyle = '#7dd3fc'; c.lineWidth = 3;
          c.beginPath(); c.arc(cx, cy, 20, 0, Math.PI * 2); c.stroke();
          c.fillStyle = '#e0f2fe'; c.beginPath(); c.arc(cx, cy, 9, 0, Math.PI * 2); c.fill();
        } else if (type === 'intake') {
          bakeChassisBase(c, S, '#22d3ee', '#113442', '#0a1b24', 18);
          c.fillStyle = '#07131a';
          c.beginPath(); c.arc(cx, cy, 36, 0, Math.PI * 2); c.fill();
          c.strokeStyle = 'rgba(34, 211, 238, 0.22)'; c.lineWidth = 2;
          c.beginPath(); c.arc(cx, cy, 22, 0, Math.PI * 2); c.stroke();
          c.strokeStyle = '#22d3ee'; c.lineWidth = 3.5;
          c.beginPath(); c.arc(cx, cy, 36, 0, Math.PI * 2); c.stroke();
        } else if (type === 'caster') {
          bakeChassisBase(c, S, '#f97316', '#3a2218', '#181114', 16);
          // Molten crucible pouring channel & mold rails
          c.fillStyle = '#0f172a';
          c.fillRect(24, 24, S - 48, S - 48);
          c.strokeStyle = '#ea580c'; c.lineWidth = 3; c.strokeRect(24, 24, S - 48, S - 48);
          c.fillStyle = 'rgba(251, 146, 60, 0.22)';
          c.fillRect(28, 28, S - 56, S - 56);
        } else if (type === 'assembler') {
          bakeChassisBase(c, S, '#0ea5e9', '#1e3545', '#0e1b26', 16);
          c.fillStyle = '#09131d';
          c.fillRect(24, 24, S - 48, S - 48);
          c.strokeStyle = 'rgba(56, 189, 248, 0.45)'; c.lineWidth = 2.5; c.strokeRect(24, 24, S - 48, S - 48);
          // Dual CNC rail guides
          c.strokeStyle = '#64748b'; c.lineWidth = 3;
          c.beginPath(); c.moveTo(24, 42); c.lineTo(S - 24, 42); c.moveTo(24, S - 42); c.lineTo(S - 24, S - 42); c.stroke();
        } else if (type === 'solar') {
          bakeChassisBase(c, S, '#60a5fa', '#1e3a8a', '#172554', 12);
          // 4x4 photovoltaic cell grid
          c.fillStyle = '#1d4ed8';
          c.fillRect(16, 16, S - 32, S - 32);
          c.strokeStyle = 'rgba(147, 197, 253, 0.55)'; c.lineWidth = 2;
          for (let i = 1; i < 4; i++) {
            const p = 16 + ((S - 32) * i) / 4;
            c.beginPath(); c.moveTo(p, 16); c.lineTo(p, S - 16); c.moveTo(16, p); c.lineTo(S - 16, p); c.stroke();
          }
          // Diagonal glass sheen
          c.fillStyle = 'rgba(255, 255, 255, 0.10)';
          c.beginPath(); c.moveTo(16, 16); c.lineTo(S * 0.62, 16); c.lineTo(16, S * 0.62); c.closePath(); c.fill();
        } else if (type === 'heat_exchanger') {
          bakeChassisBase(c, S, '#fb923c', '#33221a', '#151c2b', 16);
          // Alternating copper & cyan radiator fins
          for (let i = 0; i < 5; i++) {
            const fx = 24 + i * 18;
            c.fillStyle = i % 2 === 0 ? '#f97316' : '#38bdf8';
            c.fillRect(fx, 24, 9, S - 48);
          }
        } else if (type === 'compressor' || type === 'regulator') {
          const isComp = type === 'compressor';
          bakeChassisBase(c, S, isComp ? '#f59e0b' : '#34d399', isComp ? '#362612' : '#103024', '#0f172a', 16);
          // Cooling cylinder fins
          c.strokeStyle = isComp ? 'rgba(251,191,36,0.45)' : 'rgba(52,211,153,0.45)'; c.lineWidth = 4;
          for (let fy = 32; fy <= S - 32; fy += 16) {
            c.beginPath(); c.moveTo(24, fy); c.lineTo(S - 24, fy); c.stroke();
          }
          c.fillStyle = '#0f172a'; c.beginPath(); c.arc(cx, cy, 24, 0, Math.PI * 2); c.fill();
          c.strokeStyle = isComp ? '#fbbf24' : '#34d399'; c.lineWidth = 3.5; c.stroke();
        } else if (type === 'gas_sep' || type === 'electrolyzer') {
          const isEl = type === 'electrolyzer';
          bakeChassisBase(c, S, isEl ? '#c084fc' : '#a78bfa', '#241a3d', '#110f24', 16);
          c.fillStyle = '#0b1021'; c.fillRect(24, 24, S - 48, S - 48);
          if (isEl) {
            c.fillStyle = 'rgba(56,189,248,0.35)'; c.fillRect(26, 46, S - 52, S - 72);
            c.fillStyle = '#94a3b8'; c.fillRect(38, 30, 12, S - 60); c.fillRect(S - 50, 30, 12, S - 60);
          } else {
            // Membrane diagonal sieve
            c.strokeStyle = '#c084fc'; c.lineWidth = 4; c.setLineDash([7, 5]);
            c.beginPath(); c.moveTo(28, S - 28); c.lineTo(S - 28, 28); c.stroke(); c.setLineDash([]);
          }
        } else if (type === 'storage') {
          bakeChassisBase(c, S, '#94a3b8', '#2a364a', '#161e2e', 14);
          c.strokeStyle = 'rgba(148,163,184,0.35)'; c.lineWidth = 3;
          c.strokeRect(24, 24, S - 48, S - 48);
          c.beginPath(); c.moveTo(24, 24); c.lineTo(S - 24, S - 24); c.moveTo(S - 24, 24); c.lineTo(24, S - 24); c.stroke();
        } else if (type === 'splitter' || type === 'merger') {
          bakeChassisBase(c, S, '#818cf8', '#312e81', '#1e1b4b', 14);
          c.strokeStyle = 'rgba(199,210,254,0.35)'; c.lineWidth = 3;
          c.strokeRect(26, 26, S - 52, S - 52);
        } else if (type === 'steam_trap' || type === 'vent') {
          bakeChassisBase(c, S, type === 'steam_trap' ? '#38bdf8' : '#94a3b8', '#233146', '#101826', 16);
          c.strokeStyle = type === 'steam_trap' ? '#7dd3fc' : '#94a3b8'; c.lineWidth = 5; c.lineCap = 'round';
          for (let ly = 38; ly <= S - 38; ly += 18) {
            c.beginPath(); c.moveTo(30, ly); c.lineTo(S - 30, ly); c.stroke();
          }
        } else if (type === 'terminal' || type === 'relay') {
          bakeChassisBase(c, S, type === 'terminal' ? '#facc15' : '#38bdf8', '#1e2f4d', '#0d1729', 22);
          c.strokeStyle = type === 'terminal' ? 'rgba(250,204,21,0.55)' : 'rgba(56,189,248,0.55)';
          c.lineWidth = 4;
          c.beginPath(); c.arc(cx, cy, 34, 0, Math.PI * 2); c.stroke();
          c.beginPath(); c.arc(cx, cy, 20, 0, Math.PI * 2); c.stroke();
        } else {
          bakeChassisBase(c, S, '#64748b', '#1e293b', '#0f172a', 14);
        }

        spriteCache.set(key, cv);
        return cv;
      }

      function ensureTerrainCache() {
        if (!terrainCacheDirty && terrainCacheCanvas) return;
        const T = 48;
        if (!terrainCacheCanvas) terrainCacheCanvas = document.createElement('canvas');
        terrainCacheCanvas.width = COLS * T;
        terrainCacheCanvas.height = ROWS * T;
        const tc = terrainCacheCanvas.getContext('2d');
        tc.clearRect(0, 0, COLS * T, ROWS * T);

        cachedWaterTiles = [];
        // 1. Floor tiles, rocks & ore veins baked once per map seed
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const px = x * T, py = y * T;
            tc.fillStyle = (x + y) % 2 === 0 ? currentBiome.floorA : currentBiome.floorB;
            tc.fillRect(px, py, T, T);
            tc.strokeStyle = 'rgba(148, 163, 184, 0.08)';
            tc.lineWidth = 1;
            tc.strokeRect(px + 0.5, py + 0.5, T - 1, T - 1);

            const obs = getObstacle(x, y);
            if (obs === 'water') {
              cachedWaterTiles.push({
                x, y,
                wT: getObstacle(x, y - 1) === 'water',
                wR: getObstacle(x + 1, y) === 'water',
                wB: getObstacle(x, y + 1) === 'water',
                wL: getObstacle(x - 1, y) === 'water'
              });
              continue;
            } else if (obs === 'rock') {
              // Drop shadow under rock
              tc.fillStyle = 'rgba(0,0,0,0.28)';
              tc.beginPath();
              tc.ellipse(px + T * 0.52, py + T * 0.80, T * 0.34, T * 0.12, 0, 0, Math.PI * 2);
              tc.fill();
              tc.fillStyle = currentBiome.rock;
              tc.beginPath();
              tc.moveTo(px + T * 0.5, py + T * 0.14);
              tc.lineTo(px + T * 0.84, py + T * 0.36);
              tc.lineTo(px + T * 0.76, py + T * 0.82);
              tc.lineTo(px + T * 0.22, py + T * 0.84);
              tc.lineTo(px + T * 0.15, py + T * 0.4);
              tc.closePath();
              tc.fill();
              tc.fillStyle = currentBiome.rockHi;
              tc.beginPath();
              tc.moveTo(px + T * 0.5, py + T * 0.14);
              tc.lineTo(px + T * 0.84, py + T * 0.36);
              tc.lineTo(px + T * 0.52, py + T * 0.52);
              tc.lineTo(px + T * 0.28, py + T * 0.36);
              tc.closePath();
              tc.fill();
              continue;
            }

            const ore = getOre(x, y);
            if (ore) {
              const isIron = ore === 'iron_ore';
              const isCoal = ore === 'coal';
              const isGalena = ore === 'galena_ore';
              tc.fillStyle = isIron ? 'rgba(59, 130, 246, 0.16)' : isCoal ? 'rgba(2, 6, 23, 0.55)' : isGalena ? 'rgba(139, 92, 246, 0.18)' : 'rgba(249, 115, 22, 0.16)';
              tc.fillRect(px + 1, py + 1, T - 2, T - 2);
              const baseOreCol = isIron ? '#60a5fa' : isCoal ? '#090d14' : isGalena ? '#a78bfa' : '#fb923c';
              tc.fillStyle = baseOreCol;
              const s = T * 0.15;
              const spots = [[0.3, 0.35], [0.68, 0.3], [0.5, 0.68]];
              for (const [sx, sy] of spots) {
                tc.beginPath();
                tc.moveTo(px + T * sx, py + T * sy - s);
                tc.lineTo(px + T * sx + s * 0.9, py + T * sy);
                tc.lineTo(px + T * sx, py + T * sy + s);
                tc.lineTo(px + T * sx - s * 0.9, py + T * sy);
                tc.closePath();
                tc.fill();
                if (isCoal) {
                  tc.strokeStyle = '#475569'; tc.lineWidth = 1.1; tc.stroke();
                } else {
                  tc.fillStyle = 'rgba(255,255,255,0.32)';
                  tc.beginPath();
                  tc.moveTo(px + T * sx, py + T * sy - s);
                  tc.lineTo(px + T * sx + s * 0.45, py + T * sy - s * 0.15);
                  tc.lineTo(px + T * sx, py + T * sy);
                  tc.closePath(); tc.fill();
                  tc.fillStyle = baseOreCol;
                }
              }
            }
          }
        }

        // 2. Bake static water shore halo, unified water fill & outer shoreline rim
        if (cachedWaterTiles.length > 0) {
          const inset = 2;
          const cr = T * 0.28;
          const traceW = (x0, y0, x1, y1, rTL, rTR, rBR, rBL) => {
            tc.beginPath();
            tc.moveTo(x0 + rTL, y0);
            tc.lineTo(x1 - rTR, y0); if (rTR > 0) tc.quadraticCurveTo(x1, y0, x1, y0 + rTR);
            tc.lineTo(x1, y1 - rBR); if (rBR > 0) tc.quadraticCurveTo(x1, y1, x1 - rBR, y1);
            tc.lineTo(x0 + rBL, y1); if (rBL > 0) tc.quadraticCurveTo(x0, y1, x0, y1 - rBL);
            tc.lineTo(x0, y0 + rTL); if (rTL > 0) tc.quadraticCurveTo(x0, y0, x0 + rTL, y0);
            tc.closePath();
          };
          tc.fillStyle = 'rgba(56, 189, 248, 0.12)';
          for (const wt of cachedWaterTiles) {
            const x0 = wt.x * T + (wt.wL ? 0 : -1), y0 = wt.y * T + (wt.wT ? 0 : -1);
            const x1 = (wt.x + 1) * T + (wt.wR ? 0 : 1), y1 = (wt.y + 1) * T + (wt.wB ? 0 : 1);
            traceW(x0, y0, x1, y1, (!wt.wT && !wt.wL) ? cr + 2 : 0, (!wt.wT && !wt.wR) ? cr + 2 : 0, (!wt.wB && !wt.wR) ? cr + 2 : 0, (!wt.wB && !wt.wL) ? cr + 2 : 0);
            tc.fill();
          }
          tc.fillStyle = '#0c4a6e';
          for (const wt of cachedWaterTiles) {
            const x0 = wt.x * T + (wt.wL ? 0 : inset), y0 = wt.y * T + (wt.wT ? 0 : inset);
            const x1 = (wt.x + 1) * T - (wt.wR ? 0 : inset), y1 = (wt.y + 1) * T - (wt.wB ? 0 : inset);
            traceW(x0, y0, x1, y1, (!wt.wT && !wt.wL) ? cr : 0, (!wt.wT && !wt.wR) ? cr : 0, (!wt.wB && !wt.wR) ? cr : 0, (!wt.wB && !wt.wL) ? cr : 0);
            tc.fill();
          }
          tc.strokeStyle = 'rgba(125, 211, 252, 0.45)';
          tc.lineWidth = 1.5;
          for (const wt of cachedWaterTiles) {
            const x0 = wt.x * T + (wt.wL ? 0 : inset), y0 = wt.y * T + (wt.wT ? 0 : inset);
            const x1 = (wt.x + 1) * T - (wt.wR ? 0 : inset), y1 = (wt.y + 1) * T - (wt.wB ? 0 : inset);
            const rTL = (!wt.wT && !wt.wL) ? cr : 0, rTR = (!wt.wT && !wt.wR) ? cr : 0, rBR = (!wt.wB && !wt.wR) ? cr : 0, rBL = (!wt.wB && !wt.wL) ? cr : 0;
            if (!wt.wT) { tc.beginPath(); tc.moveTo(x0 + rTL, y0); tc.lineTo(x1 - rTR, y0); tc.stroke(); }
            if (!wt.wR) { tc.beginPath(); tc.moveTo(x1, y0 + rTR); tc.lineTo(x1, y1 - rBR); tc.stroke(); }
            if (!wt.wB) { tc.beginPath(); tc.moveTo(x1 - rBR, y1); tc.lineTo(x0 + rBL, y1); tc.stroke(); }
            if (!wt.wL) { tc.beginPath(); tc.moveTo(x0, y1 - rBL); tc.lineTo(x0, y0 + rTL); tc.stroke(); }
            if (rTL > 0) { tc.beginPath(); tc.moveTo(x0, y0 + rTL); tc.quadraticCurveTo(x0, y0, x0 + rTL, y0); tc.stroke(); }
            if (rTR > 0) { tc.beginPath(); tc.moveTo(x1 - rTR, y0); tc.quadraticCurveTo(x1, y0, x1, y0 + rTR); tc.stroke(); }
            if (rBR > 0) { tc.beginPath(); tc.moveTo(x1, y1 - rBR); tc.quadraticCurveTo(x1, y1, x1 - rBR, y1); tc.stroke(); }
            if (rBL > 0) { tc.beginPath(); tc.moveTo(x0 + rBL, y1); tc.quadraticCurveTo(x0, y1, x0, y1 - rBL); tc.stroke(); }
          }
        }
        terrainCacheDirty = false;
      }

      function render() {
        if (!grid || grid.length < ROWS) return;
        const w = tileSize * COLS;
        const h = tileSize * ROWS;
        ctx.clearRect(0, 0, viewW, viewH);

        ctx.save();
        ctx.translate(cam.x, cam.y);
        ctx.scale(cam.zoom, cam.zoom);
        // Viewport culling bounds (1-tile margin so edges & connected pipes never clip)
        const visX0 = Math.max(0, Math.floor(-cam.x / (tileSize * cam.zoom)) - 1);
        const visY0 = Math.max(0, Math.floor(-cam.y / (tileSize * cam.zoom)) - 1);
        const visX1 = Math.min(COLS - 1, Math.ceil((viewW - cam.x) / (tileSize * cam.zoom)) + 1);
        const visY1 = Math.min(ROWS - 1, Math.ceil((viewH - cam.y) / (tileSize * cam.zoom)) + 1);

        ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.lineWidth = 2 / cam.zoom;
        ctx.strokeRect(-1, -1, w + 2, h + 2);

        // 1. Blit pre-baked static terrain chunk (floor, grid, rocks, ore veins, water ponds) in 1 drawImage call!
        ensureTerrainCache();
        ctx.drawImage(terrainCacheCanvas, 0, 0, w, h);

        // 1b. Lightweight animated water shimmer only on water tiles
        if (cachedWaterTiles.length > 0) {
          ctx.save();
          ctx.strokeStyle = '#7dd3fc';
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 1.2;
          for (const wt of cachedWaterTiles) {
            if (wt.x < visX0 || wt.x > visX1 || wt.y < visY0 || wt.y > visY1) continue;
            const px = wt.x * tileSize;
            const py = wt.y * tileSize;
            const wave = Math.sin(beltAnimTime * 2.0 + wt.x * 0.85 + wt.y * 0.65) * 2.2;
            const wy = py + tileSize * 0.48 + wave * 0.45;
            ctx.beginPath();
            ctx.moveTo(px + tileSize * 0.24, wy);
            ctx.quadraticCurveTo(px + tileSize * 0.5, wy - 2.6, px + tileSize * 0.76, wy);
            ctx.stroke();
          }
          ctx.restore();
        }

        // 2. Central 4x4 Hub
        const hx = hubOrigin.x * tileSize;
        const hy = hubOrigin.y * tileSize;
        const hs = tileSize * HUB_SIZE;
        drawRoundedRect(hx + 2, hy + 2, hs - 4, hs - 4, 10);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.stroke();

        // Perimeter intake port indicators along all 4 sides
        ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
        const portW = Math.max(6, tileSize * 0.32);
        const portH = Math.max(3, tileSize * 0.11);
        for (let i = 0; i < HUB_SIZE; i++) {
          const off = (i + 0.5) * tileSize;
          ctx.fillRect(hx + off - portW / 2, hy + 3, portW, portH);
          ctx.fillRect(hx + off - portW / 2, hy + hs - 3 - portH, portW, portH);
          ctx.fillRect(hx + 3, hy + off - portW / 2, portH, portW);
          ctx.fillRect(hx + hs - 3 - portH, hy + off - portW / 2, portH, portW);
        }

        // Hub inner glowing core
        const corePad = Math.max(12, Math.round(tileSize * 0.38));
        drawRoundedRect(hx + corePad, hy + corePad, hs - corePad * 2, hs - corePad * 2, 8);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#e0f2fe';
        ctx.font = `700 ${Math.max(13, Math.round(tileSize * 0.52))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('交易中心', hx + hs / 2, hy + hs * 0.43);
        ctx.fillStyle = '#fbbf24';
        ctx.font = `700 ${Math.max(11, Math.round(tileSize * 0.38))}px sans-serif`;
        ctx.fillText('HUB 4×4', hx + hs / 2, hy + hs * 0.63);

        // 3. Buildings (layer 1: continuous seamless belts, then machines)
        const beltCells = [];
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (b && isBeltType(b.type)) {
              beltCells.push({ x, y, b, inputs: getBeltInputs(x, y) });
            }
          }
        }
        if (beltCells.length > 0) {
          const beltW = tileSize * 0.58;
          const railW = beltW + Math.max(4, tileSize * 0.14);
          const treadW = beltW * 0.72;
          // Pass A0: outer ceramic insulation casing for insulated_belt (drawn under belt rails so chevrons & items stay crisp)
          const tunnelOuterW = tileSize * 0.84;
          const tunnelBodyW = tileSize * 0.76;
          for (const c of beltCells) {
            if (c.b.type !== 'insulated_belt') continue;
            const cap = c.inputs.length === 0 ? 'round' : 'butt';
            strokeBeltGeometry(c.x, c.y, c.b, c.inputs, tunnelOuterW, '#784918', cap);
            strokeBeltGeometry(c.x, c.y, c.b, c.inputs, tunnelBodyW, '#b47d3a', cap);
          }
          // Pass A: continuous metallic outer rails
          for (const c of beltCells) {
            strokeBeltGeometry(c.x, c.y, c.b, c.inputs, railW, c.b.type === 'insulated_belt' ? '#64523a' : '#4b5e7e', c.inputs.length === 0 ? 'round' : 'butt');
          }
          // Pass B: continuous dark rubber belt body (merges seamlessly across tiles)
          for (const c of beltCells) {
            strokeBeltGeometry(c.x, c.y, c.b, c.inputs, beltW, '#222d42', c.inputs.length === 0 ? 'round' : 'butt');
          }
          // Pass C: inner track groove & moving chevrons
          for (const c of beltCells) {
            strokeBeltGeometry(c.x, c.y, c.b, c.inputs, treadW, '#1b2436', c.inputs.length === 0 ? 'round' : 'butt');
          }
          for (const c of beltCells) {
            drawBeltChevrons(c.x, c.y, c.b, c.inputs);
          }
        }

        function drawMachineTile(x, y, b, isPreview = false) {
          const px = x * tileSize;
          const py = y * tileSize;
          const cx = px + tileSize / 2;
          const cy = py + tileSize / 2;

          if (b.type === 'pump') {
            drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 8);
            ctx.fillStyle = '#1e293b';
            ctx.fill();
            ctx.strokeStyle = '#7dd3fc';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = '#0284c7';
            ctx.beginPath();
            ctx.arc(cx, cy, tileSize * 0.25, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#bae6fd';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.fillStyle = '#e0f2fe';
            ctx.beginPath();
            ctx.arc(cx, cy, tileSize * 0.08, 0, Math.PI * 2);
            ctx.fill();
            drawArrow(cx + DX[b.dir] * tileSize * 0.34, cy + DY[b.dir] * tileSize * 0.34, b.dir, tileSize * 0.14, '#fde047');
          } else if (b.type === 'intake') {
            ctx.drawImage(getBuildingSprite('intake'), px, py, tileSize, tileSize);
            ctx.save();
            ctx.translate(cx, cy);
            const actualSp = typeof b.actualRpm === 'number' ? (b.actualRpm / INTAKE_BASE_RPM) : (b.powered && b.powerRatio > 0 ? (b.speedMult || 1) : 0);
            const spin = (actualSp > 0.02 && !isPreview) ? beltAnimTime * 7.0 * actualSp : 0;
            ctx.rotate(spin);
            ctx.fillStyle = (b.powered && b.powerRatio > 0) ? '#67e8f9' : '#38bdf8';
            for (let k = 0; k < 3; k++) {
              ctx.save();
              ctx.rotate((k * Math.PI * 2) / 3);
              ctx.beginPath();
              ctx.ellipse(0, -tileSize * 0.135, tileSize * 0.055, tileSize * 0.125, 0.25, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
            ctx.fillStyle = '#cffafe';
            ctx.beginPath();
            ctx.arc(0, 0, tileSize * 0.075, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#0e7490';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.restore();
            drawArrow(cx + DX[b.dir] * tileSize * 0.34, cy + DY[b.dir] * tileSize * 0.34, b.dir, tileSize * 0.14, '#fde047');
            if (b.blowingEnv && b.powered && b.powerRatio > 0 && !isPreview) {
              ctx.save();
              ctx.strokeStyle = 'rgba(103, 232, 249, 0.6)';
              ctx.lineWidth = 1.6;
              for (let k = 0; k < 3; k++) {
                const phase = ((beltAnimTime * 2.2 + k * 0.33) % 1);
                const dist = tileSize * (0.45 + phase * 2.4);
                const wx = cx + DX[b.dir] * dist;
                const wy = cy + DY[b.dir] * dist;
                const perpX = -DY[b.dir];
                const perpY = DX[b.dir];
                const off = (k - 1) * tileSize * 0.16;
                ctx.beginPath();
                ctx.moveTo(wx + perpX * off - DX[b.dir] * 5, wy + perpY * off - DY[b.dir] * 5);
                ctx.lineTo(wx + perpX * off + DX[b.dir] * 5, wy + perpY * off + DY[b.dir] * 5);
                ctx.stroke();
              }
              ctx.restore();
            }
          } else if (b.type === 'valve') {
            const half = tileSize / 2 + 0.6;
            ctx.save();
            ctx.lineCap = 'butt';
            ctx.strokeStyle = '#64748b';
            ctx.lineWidth = tileSize * 0.38;
            ctx.beginPath();
            ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half);
            ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half);
            ctx.stroke();
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = tileSize * 0.22;
            ctx.beginPath();
            ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half);
            ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half);
            ctx.stroke();
            if (b.fluidType && b.volL > 0.05) {
              const fDef = FLUIDS[b.fluidType] || FLUIDS.water;
              ctx.strokeStyle = fDef.color;
              ctx.globalAlpha = 0.45 + Math.min(1, b.volL / PIPE_CAP_L) * 0.55;
              ctx.lineWidth = tileSize * 0.18;
              ctx.beginPath();
              ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half);
              ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half);
              ctx.stroke();
              ctx.globalAlpha = 1;
            }
            ctx.fillStyle = b.open ? '#0f766e' : '#7f1d1d';
            ctx.strokeStyle = b.open ? '#2dd4bf' : '#f87171';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(cx, cy, tileSize * 0.28, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            if (b.open) {
              drawArrow(cx, cy, b.dir, tileSize * 0.15, '#e0f2fe');
            } else {
              ctx.strokeStyle = '#fecaca';
              ctx.lineWidth = 2.2;
              ctx.beginPath();
              ctx.moveTo(cx - 5, cy - 5); ctx.lineTo(cx + 5, cy + 5);
              ctx.moveTo(cx + 5, cy - 5); ctx.lineTo(cx - 5, cy + 5);
              ctx.stroke();
            }
            ctx.restore();
          } else if (b.type === 'tank_ext') {
            const host = isPreview ? null : getTankHost(x, y);
            const isHP = host && host.b.type === 'hp_tank';
            const rObj = TANK_MOD_ROLES.find(m => m.id === (b.modRole || 'cap')) || TANK_MOD_ROLES[0];
            drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 7);
            ctx.fillStyle = isHP ? '#292012' : '#182438';
            ctx.fill();
            ctx.strokeStyle = host ? rObj.color : '#64748b';
            ctx.lineWidth = isHP ? 2.1 : 1.7;
            ctx.stroke();
            // Seamless internal bridges to adjacent tank / tank_ext
            if (!isPreview) {
              for (let d = 0; d < 4; d++) {
                const nx = x + DX[d], ny = y + DY[d];
                if (!inBounds(nx, ny)) continue;
                const nb = grid[ny][nx];
                if (nb && (isTank(nb.type) || nb.type === 'tank_ext')) {
                  ctx.fillStyle = isHP ? '#292012' : '#182438';
                  if (d === 0) ctx.fillRect(px + 6, py - 2, tileSize - 12, 6);
                  if (d === 1) ctx.fillRect(px + tileSize - 4, py + 6, 6, tileSize - 12);
                  if (d === 2) ctx.fillRect(px + 6, py + tileSize - 4, tileSize - 12, 6);
                  if (d === 3) ctx.fillRect(px - 2, py + 6, 6, tileSize - 12);
                } else if (!isPortClosed(b, d) && (((b.topPortMask || 0) & (1 << d)) !== 0)) {
                  const ex = cx + DX[d] * (tileSize * 0.43);
                  const ey = cy + DY[d] * (tileSize * 0.43);
                  ctx.fillStyle = '#38bdf8';
                  ctx.beginPath(); ctx.arc(ex, ey, 2.7, 0, Math.PI * 2); ctx.fill();
                }
              }
            }
            ctx.fillStyle = host ? rObj.color : '#94a3b8';
            ctx.font = '800 9px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(rObj.id === 'insulate' ? '承压' : rObj.id === 'stir' ? '搅拌' : '扩罐', cx, cy);
          } else if (b.type === 'tank' || b.type === 'hp_tank') {
            const isHP = b.type === 'hp_tank';
            ctx.drawImage(getBuildingSprite(b.type), px, py, tileSize, tileSize);
            const gx = px + tileSize * 0.19, gy = py + tileSize * 0.16, gw = tileSize * 0.62, gh = tileSize * 0.68;
            const liqL = getLiquidTotal(b.fluids);
            const gasSL = getGasTotal(b.fluids);
            ctx.save();
            drawRoundedRect(gx, gy, gw, gh, 4);
            ctx.clip();
            if (gasSL > 0.1) {
              const gKey = Object.keys(b.fluids || {}).find(k => FLUIDS[k] && FLUIDS[k].kind === 'gas' && b.fluids[k] > 0.1) || 'steam';
              const gDef = FLUIDS[gKey] || FLUIDS.steam;
              const gFill = Math.min(1, gasSL / Math.max(1, getGasCapSL(b.type)));
              ctx.fillStyle = gDef.color;
              ctx.globalAlpha = 0.18 + gFill * 0.45;
              ctx.fillRect(gx, gy, gw, gh);
            }
            if (liqL > 0.1) {
              const lKey = Object.keys(b.fluids || {}).find(k => FLUIDS[k] && FLUIDS[k].kind === 'liquid' && b.fluids[k] > 0.1) || 'water';
              const lDef = FLUIDS[lKey] || FLUIDS.water;
              const lFill = Math.min(1, liqL / TANK_CAP_L);
              const fh = Math.max(3, gh * lFill);
              ctx.fillStyle = lDef.color;
              ctx.globalAlpha = 0.86;
              ctx.fillRect(gx, gy + gh - fh, gw, fh);
            }
            const tileAllSolids = [...(b.outputQueue || []), ...(b.solids || [])];
            if (tileAllSolids.length > 0) {
              ctx.globalAlpha = 0.95;
              const showS = tileAllSolids.slice(0, 6);
              for (let si = 0; si < showS.length; si++) {
                const sDef = ITEMS[showS[si].type];
                if (!sDef) continue;
                ctx.fillStyle = sDef.color || '#cbd5e1';
                ctx.beginPath();
                ctx.arc(gx + 5 + (si % 3) * ((gw - 10) / 2), gy + gh - 4 - Math.floor(si / 3) * 5, 2.3, 0, Math.PI * 2);
                ctx.fill();
              }
            }
            ctx.restore();
            if (b.ventOpen) {
              ctx.strokeStyle = b.ventingNow ? '#38bdf8' : '#7dd3fc';
              ctx.lineWidth = 2.4;
              ctx.beginPath();
              ctx.moveTo(px + 8, py + 2);
              ctx.lineTo(px + tileSize - 8, py + 2);
              ctx.stroke();
            }
            for (let d = 0; d < 4; d++) {
              if (!isPortClosed(b, d) && (((b.topPortMask || 0) & (1 << d)) !== 0)) {
                const ex = cx + DX[d] * (tileSize * 0.43);
                const ey = cy + DY[d] * (tileSize * 0.43);
                ctx.fillStyle = '#38bdf8';
                ctx.beginPath();
                ctx.arc(ex, ey, 2.7, 0, Math.PI * 2);
                ctx.fill();
              }
            }
            if (isHP) {
              ctx.fillStyle = '#fbbf24';
              ctx.font = '800 8px sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('HP', cx, cy);
            }
          } else if (b.type === 'compressor') {
            ctx.drawImage(getBuildingSprite('compressor'), px, py, tileSize, tileSize);
            drawArrow(cx + DX[b.dir] * tileSize * 0.34, cy + DY[b.dir] * tileSize * 0.34, b.dir, tileSize * 0.15, '#fbbf24');
            ctx.fillStyle = '#fde68a';
            ctx.font = '800 9px sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('压', cx, cy);
          } else if (b.type === 'regulator') {
            ctx.drawImage(getBuildingSprite('regulator'), px, py, tileSize, tileSize);
            drawArrow(cx + DX[b.dir] * tileSize * 0.34, cy + DY[b.dir] * tileSize * 0.34, b.dir, tileSize * 0.15, '#38bdf8');
            ctx.fillStyle = (b.genKW || 0) > 0 ? '#6ee7b7' : '#cbd5e1';
            ctx.font = '800 11px sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('⚡', cx, cy);
          } else if (b.type === 'cell') {
            const gen = b.genKW || 0;
            ctx.drawImage(getBuildingSprite('cell'), px, py, tileSize, tileSize);
            const elTot = getFluidTotal(b.electrolyte || {});
            const elKey = getPrimaryFluidKey(b.electrolyte || {}) || 'h2so4';
            if (elTot > 0.02) {
              const frac = Math.min(1, elTot / 20);
              const winH = tileSize * 0.44;
              const fillH = Math.max(tileSize * 0.08, winH * frac);
              ctx.fillStyle = elKey === 'h2so4' ? 'rgba(163, 230, 53, 0.55)' : 'rgba(56, 189, 248, 0.55)';
              ctx.fillRect(px + tileSize * 0.24, py + tileSize * 0.72 - fillH, tileSize * 0.52, fillH);
            }
            const anT = b.anode && b.anode.length > 0 ? b.anode[0].type : null;
            const caT = b.cathode && b.cathode.length > 0 ? b.cathode[0].type : null;
            ctx.fillStyle = anT === 'lead_ingot' ? '#818cf8' : anT === 'pbso4' ? '#e2e8f0' : anT ? '#cbd5e1' : '#334155';
            ctx.fillRect(px + tileSize * 0.28, py + tileSize * 0.30, tileSize * 0.10, tileSize * 0.38);
            ctx.fillStyle = caT === 'pbo2' ? '#9a3412' : caT === 'pbso4' ? '#e2e8f0' : caT ? '#f59e0b' : '#334155';
            ctx.fillRect(px + tileSize * 0.62, py + tileSize * 0.30, tileSize * 0.10, tileSize * 0.38);
            const chKW = b.chargeKW || 0;
            if (gen > 0 || chKW > 0) {
              ctx.save();
              ctx.globalAlpha = 0.75 + 0.25 * Math.sin(beltAnimTime * 7);
              ctx.fillStyle = chKW > 0 ? '#38bdf8' : '#fde047';
              ctx.font = `700 ${Math.max(10, Math.round(tileSize * 0.30))}px sans-serif`;
              ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
              ctx.fillText(chKW > 0 ? '🔌' : '⚡', cx, cy + tileSize * 0.02);
              ctx.restore();
            }
            drawArrow(cx + DX[b.dir] * tileSize * 0.36, cy + DY[b.dir] * tileSize * 0.36, b.dir, tileSize * 0.13, '#a3e635');
          } else if (b.type === 'turbine') {
            const gen = b.genKW || 0;
            ctx.drawImage(getBuildingSprite('turbine'), px, py, tileSize, tileSize);
            if (gen > 0) {
              ctx.save();
              ctx.globalAlpha = 0.22 + 0.14 * Math.sin(beltAnimTime * 6);
              ctx.fillStyle = '#34d399';
              ctx.beginPath(); ctx.arc(cx, cy, tileSize * 0.28, 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }
            ctx.save();
            ctx.translate(cx, cy);
            const spin = (gen > 0 && !isPreview) ? beltAnimTime * (4 + Math.min(12, gen * 0.1)) : 0;
            ctx.rotate(spin);
            ctx.strokeStyle = gen > 0 ? '#6ee7b7' : '#94a3b8';
            ctx.lineWidth = 2.0;
            for (let k = 0; k < 4; k++) {
              const ang = (k * Math.PI) / 2;
              ctx.beginPath();
              ctx.moveTo(0, 0);
              ctx.lineTo(Math.cos(ang) * tileSize * 0.24, Math.sin(ang) * tileSize * 0.24);
              ctx.stroke();
            }
            ctx.fillStyle = gen > 0 ? '#fde047' : '#cbd5e1';
            ctx.beginPath();
            ctx.arc(0, 0, tileSize * 0.08, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            drawArrow(cx + DX[b.dir] * tileSize * 0.34, cy + DY[b.dir] * tileSize * 0.34, b.dir, tileSize * 0.14, '#38bdf8');
          } else if (b.type === 'hydro_turbine') {
            const gen = b.genKW || 0;
            ctx.drawImage(getBuildingSprite('hydro_turbine'), px, py, tileSize, tileSize);
            if (gen > 0) {
              ctx.save();
              ctx.globalAlpha = 0.22 + 0.14 * Math.sin(beltAnimTime * 5.5);
              ctx.fillStyle = '#38bdf8';
              ctx.beginPath(); ctx.arc(cx, cy, tileSize * 0.28, 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }
            ctx.save();
            ctx.translate(cx, cy);
            const spin = (gen > 0 && !isPreview) ? beltAnimTime * (3.5 + Math.min(10, gen * 0.12)) : 0;
            ctx.rotate(spin);
            ctx.strokeStyle = gen > 0 ? '#7dd3fc' : '#64748b';
            ctx.lineWidth = 2.2;
            for (let k = 0; k < 6; k++) {
              const ang = (k * Math.PI) / 3;
              ctx.beginPath();
              ctx.moveTo(0, 0);
              ctx.lineTo(Math.cos(ang) * tileSize * 0.24, Math.sin(ang) * tileSize * 0.24);
              ctx.stroke();
            }
            ctx.fillStyle = gen > 0 ? '#fde047' : '#bae6fd';
            ctx.beginPath();
            ctx.arc(0, 0, tileSize * 0.08, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            drawArrow(cx + DX[b.dir] * tileSize * 0.34, cy + DY[b.dir] * tileSize * 0.34, b.dir, tileSize * 0.14, '#38bdf8');
          } else if (b.type === 'heat_exchanger') {
            const tC = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP;
            ctx.drawImage(getBuildingSprite('heat_exchanger'), px, py, tileSize, tileSize);
            ctx.strokeStyle = tC >= 450 ? '#fb923c' : tC >= 120 ? '#fbbf24' : '#d97706';
            ctx.lineWidth = 1.7;
            for (let k = -1; k <= 1; k++) {
              ctx.beginPath();
              ctx.moveTo(px + 7, cy + k * 6);
              ctx.lineTo(px + tileSize - 7, cy + k * 6);
              ctx.stroke();
            }
            // Fixed 4-way thermal port copper nubs
            ctx.fillStyle = tC >= 300 ? '#fb923c' : '#ea580c';
            for (let d = 0; d < 4; d++) {
              const ex = cx + DX[d] * (tileSize * 0.44);
              const ey = cy + DY[d] * (tileSize * 0.44);
              ctx.beginPath();
              ctx.arc(ex, ey, 2.5, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (b.type === 'gas_sep') {
            ctx.drawImage(getBuildingSprite('gas_sep'), px, py, tileSize, tileSize);
            const gsOutMask = getGasSepOutMask(b);
            let firstFltGas = null;
            for (let d = 0; d < 4; d++) {
              if (isPortClosed(b, d) || (gsOutMask & (1 << d)) === 0) continue;
              const flt = getPortFilterList(b, d).filter(k => FLUIDS[k]?.kind === 'gas');
              if (flt.length > 0 && !firstFltGas) firstFltGas = flt[0];
              drawArrow(cx + DX[d] * tileSize * 0.34, cy + DY[d] * tileSize * 0.34, d, tileSize * (flt.length > 0 ? 0.14 : 0.12), flt.length > 0 ? '#c084fc' : '#94a3b8');
            }
            ctx.fillStyle = '#e9d5ff';
            ctx.font = '800 9px sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            const gLbl = (firstFltGas && FLUIDS[firstFltGas] && FLUIDS[firstFltGas].formula) || '气分';
            ctx.fillText(gLbl.replace('(g)', ''), cx, cy);
          } else if (b.type === 'electrolyzer') {
            ctx.drawImage(getBuildingSprite('electrolyzer'), px, py, tileSize, tileSize);
            if (b.working && !isPreview) {
              ctx.save();
              ctx.fillStyle = '#a78bfa';
              const by = py + tileSize * 0.65 - ((beltAnimTime * 18) % (tileSize * 0.35));
              ctx.beginPath(); ctx.arc(px + tileSize * 0.36, by, 1.8, 0, Math.PI * 2); ctx.fill();
              ctx.fillStyle = '#38bdf8';
              ctx.beginPath(); ctx.arc(px + tileSize * 0.64, by, 1.8, 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }
            const hDir = typeof b.h2OutDir === 'number' ? b.h2OutDir : b.dir;
            const oDir = typeof b.o2OutDir === 'number' ? b.o2OutDir : ((b.dir + 1) % 4);
            if (hDir >= 0 && !isPortClosed(b, hDir)) drawArrow(cx + DX[hDir] * tileSize * 0.34, cy + DY[hDir] * tileSize * 0.34, hDir, tileSize * 0.14, '#f472b6');
            if (oDir >= 0 && !isPortClosed(b, oDir)) drawArrow(cx + DX[oDir] * tileSize * 0.34, cy + DY[oDir] * tileSize * 0.34, oDir, tileSize * 0.13, '#22d3ee');
            ctx.fillStyle = b.working ? '#fde047' : '#bae6fd';
            ctx.font = '800 9px sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('H₂O⚡', cx, cy);
          } else if (b.type === 'steam_trap') {
            ctx.drawImage(getBuildingSprite('steam_trap'), px, py, tileSize, tileSize);
            drawArrow(cx + DX[b.dir] * tileSize * 0.33, cy + DY[b.dir] * tileSize * 0.33, b.dir, tileSize * 0.14, '#38bdf8');
            ctx.fillStyle = '#bae6fd';
            ctx.font = '800 9px sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('疏水', cx, cy);
          } else if (b.type === 'vent') {
            ctx.drawImage(getBuildingSprite('vent'), px, py, tileSize, tileSize);
            if (b.venting && !isPreview) {
              ctx.save();
              const p = (beltAnimTime * 1.4) % 1;
              ctx.strokeStyle = `rgba(226, 232, 240, ${(0.55 * (1 - p)).toFixed(2)})`;
              ctx.lineWidth = 1.5;
              ctx.beginPath(); ctx.arc(cx, cy, tileSize * (0.14 + p * 0.28), 0, Math.PI * 2); ctx.stroke();
              ctx.restore();
            }
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.4;
            for (let k = -1; k <= 1; k++) {
              ctx.beginPath();
              ctx.moveTo(cx - tileSize * 0.2, cy + k * 4.5);
              ctx.lineTo(cx + tileSize * 0.2, cy + k * 4.5);
              ctx.stroke();
            }
            if (b.venting) {
              const lift = (beltAnimTime * 12) % 8;
              ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
              ctx.beginPath(); ctx.arc(cx, cy - 4 - lift, 3.5, 0, Math.PI * 2); ctx.fill();
            }
          } else if (b.type === 'packer') {
            const isUnpack = b.mode === 'unpack';
            drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 7);
            ctx.fillStyle = isUnpack ? '#1e293b' : '#292218';
            ctx.fill();
            ctx.strokeStyle = isUnpack ? '#38bdf8' : '#f59e0b';
            ctx.lineWidth = 2;
            ctx.stroke();
            // Inner crate press frame
            drawRoundedRect(px + tileSize * 0.20, py + tileSize * 0.20, tileSize * 0.60, tileSize * 0.52, 4);
            ctx.fillStyle = isUnpack ? '#0c4a6e' : '#78350f';
            ctx.fill();
            ctx.strokeStyle = isUnpack ? '#7dd3fc' : '#fbbf24';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.font = `700 ${Math.max(9, Math.round(tileSize * 0.25))}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const cnt = isUnpack ? (b.outQueue ? b.outQueue.length : 0) : (b.buf ? b.buf.length : 0);
            ctx.fillText(isUnpack ? `拆${cnt > 0 ? cnt : ''}` : `包${cnt}`, cx, cy - tileSize * 0.04);
            // Progress bar along bottom
            const barW = tileSize * 0.64;
            const bx = cx - barW / 2, by = py + tileSize * 0.77;
            ctx.fillStyle = 'rgba(15,23,42,0.85)';
            ctx.fillRect(bx, by, barW, 4);
            let fillR = 0;
            if (isUnpack) fillR = Math.min(1, cnt / PACKER_MAX_ITEMS);
            else if (b.packPolicy === 'timer') fillR = cnt > 0 ? Math.min(1, (b.packTimer || 0) / Math.max(0.5, b.packIntervalSec || PACKER_DEFAULT_INTERVAL)) : 0;
            else fillR = Math.min(1, cnt / Math.max(1, b.packTargetCount || PACKER_DEFAULT_COUNT));
            ctx.fillStyle = isUnpack ? '#38bdf8' : (b.packPolicy === 'timer' ? '#fbbf24' : '#34d399');
            ctx.fillRect(bx, by, barW * fillR, 4);
            drawArrow(cx + DX[b.dir] * tileSize * 0.36, cy + DY[b.dir] * tileSize * 0.36, b.dir, tileSize * 0.14, isUnpack ? '#7dd3fc' : '#fde047');
          } else if (b.type === 'bottler') {
            const isEmpty = b.mode === 'empty';
            drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 7);
            ctx.fillStyle = isEmpty ? '#1b2638' : '#132a36';
            ctx.fill();
            ctx.strokeStyle = isEmpty ? '#a78bfa' : '#22d3ee';
            ctx.lineWidth = 2;
            ctx.stroke();
            const fMap = ensureFluidsMap(b);
            const fTot = getFluidTotal(fMap);
            const fKind = fTot > 0.005 ? getFluidMapKind(fMap) : null;
            const cap = fKind === 'gas' ? BOTTLER_GAS_SL : BOTTLER_LIQ_L;
            const fillR = fKind ? Math.min(1, fTot / cap) : 0;
            const pCol = (b.fluidType && FLUIDS[b.fluidType]) ? FLUIDS[b.fluidType].color : (isEmpty ? '#c084fc' : '#38bdf8');
            // Cylinder chamber gauge
            const cw = tileSize * 0.44, ch = tileSize * 0.50;
            drawRoundedRect(cx - cw / 2, cy - ch / 2 - tileSize * 0.04, cw, ch, 4);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
            if (fillR > 0.01) {
              ctx.fillStyle = pCol;
              const fh = ch * fillR;
              ctx.fillRect(cx - cw / 2 + 2, cy + ch / 2 - tileSize * 0.04 - fh, cw - 4, fh);
            }
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1.2;
            drawRoundedRect(cx - cw / 2, cy - ch / 2 - tileSize * 0.04, cw, ch, 4);
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.font = `700 ${Math.max(8, Math.round(tileSize * 0.22))}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(isEmpty ? '卸罐' : '灌装', cx, cy + tileSize * 0.30);
            drawArrow(cx + DX[b.dir] * tileSize * 0.36, cy + DY[b.dir] * tileSize * 0.36, b.dir, tileSize * 0.14, isEmpty ? '#c084fc' : '#fde047');
          } else if (b.type === 'storage') {
            ctx.drawImage(getBuildingSprite('storage'), px, py, tileSize, tileSize);

            // Inner crate recess
            drawRoundedRect(px + 5, py + 5, tileSize - 10, tileSize - 10, 4);
            ctx.fillStyle = '#1c1917';
            ctx.fill();

            // Output arrows on all enabled output sides
            const effOut = isPreview ? (1 << (b.dir & 3)) : getEffectiveStorageOutMask(x, y, b);
            for (let d = 0; d < 4; d++) {
              if (effOut & (1 << d)) {
                drawArrow(
                  cx + DX[d] * tileSize * 0.35,
                  cy + DY[d] * tileSize * 0.35,
                  d,
                  tileSize * 0.13,
                  b.outPaused ? '#64748b' : '#fbbf24'
                );
              }
            }

            // Show icon of stored item if non-empty, else subtle crate cross
            if (b.items && b.items.length > 0) {
              drawItem(cx, cy - 1, storageItemKey(b.items[0]), 0.72, storageItemTemp(b.items[0]), b.items[0]?.mat || null);
            } else {
              ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.moveTo(px + 9, py + 9);
              ctx.lineTo(px + tileSize - 9, py + tileSize - 9);
              ctx.moveTo(px + tileSize - 9, py + 9);
              ctx.lineTo(px + 9, py + tileSize - 9);
              ctx.stroke();
            }

            // Capacity fill bar at bottom
            if (b.items && b.items.length > 0) {
              const fillRatio = Math.min(1, b.items.length / STORAGE_CAP);
              ctx.fillStyle = fillRatio >= 0.99 ? '#f87171' : fillRatio >= 0.75 ? '#fbbf24' : '#38bdf8';
              ctx.fillRect(px + 5, py + tileSize - 6, (tileSize - 10) * fillRatio, 3);
            }
          } else if (b.type === 'merger') {
            drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 6);
            ctx.fillStyle = '#134e4a';
            ctx.fill();
            ctx.strokeStyle = '#2dd4bf';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            // Output arrow at front
            drawArrow(cx + DX[b.dir] * tileSize * 0.24, cy + DY[b.dir] * tileSize * 0.24, b.dir, tileSize * 0.17, '#99f6e4');
            // 3 input chevrons pointing inward
            const inDirs = [(b.dir + 3) % 4, (b.dir + 2) % 4, (b.dir + 1) % 4];
            for (const idir of inDirs) {
              drawArrow(cx + DX[idir] * tileSize * 0.27, cy + DY[idir] * tileSize * 0.27, (idir + 2) % 4, tileSize * 0.1, '#5eead4');
            }
          } else if (b.type === 'bridge') {
            const ns = isPreview ? { mode: 'empty', color: '#60a5fa' } : getBridgeAxisInfo(x, y, 0);
            const ew = isPreview ? { mode: 'empty', color: '#38bdf8' } : getBridgeAxisInfo(x, y, 1);
            // Base junction pad
            drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 6);
            ctx.fillStyle = '#131d2f';
            ctx.fill();
            ctx.strokeStyle = '#475569';
            ctx.lineWidth = 1.4;
            ctx.stroke();

            // Underpass: East-West (horizontal) channel
            const hH = tileSize * 0.28;
            ctx.fillStyle = ew.mode === 'empty' || ew.mode === 'open' ? '#1e293b' : '#0f172a';
            ctx.fillRect(px + 2, cy - hH / 2, tileSize - 4, hH);
            ctx.strokeStyle = ew.color;
            ctx.lineWidth = ew.mode === 'high' ? 2.4 : 1.8;
            ctx.beginPath();
            ctx.moveTo(px + 2, cy - hH / 2); ctx.lineTo(px + tileSize - 2, cy - hH / 2);
            ctx.moveTo(px + 2, cy + hH / 2); ctx.lineTo(px + tileSize - 2, cy + hH / 2);
            ctx.stroke();
            if (ew.mode === 'low' || ew.mode === 'high') {
              ctx.fillStyle = ew.color;
              ctx.globalAlpha = b.ewPulse > 0 ? 0.72 : 0.35;
              ctx.fillRect(px + 3, cy - hH * 0.32, tileSize - 6, hH * 0.64);
              ctx.globalAlpha = 1;
            } else if (ew.mode === 'belt' && b.ewPulse > 0) {
              ctx.fillStyle = b.ewColor || '#60a5fa';
              ctx.beginPath(); ctx.arc(cx, cy, 3.2, 0, Math.PI * 2); ctx.fill();
            }

            // Overpass: North-South (vertical) bridge deck with dark shadow gap
            const vW = tileSize * 0.34;
            ctx.fillStyle = '#090f1c';
            ctx.fillRect(cx - vW / 2 - 2, py + 1, vW + 4, tileSize - 2);
            ctx.fillStyle = ns.mode === 'empty' || ns.mode === 'open' ? '#243249' : '#162238';
            ctx.fillRect(cx - vW / 2, py + 2, vW, tileSize - 4);
            ctx.strokeStyle = ns.color;
            ctx.lineWidth = ns.mode === 'high' ? 2.4 : 1.8;
            ctx.beginPath();
            ctx.moveTo(cx - vW / 2, py + 2); ctx.lineTo(cx - vW / 2, py + tileSize - 2);
            ctx.moveTo(cx + vW / 2, py + 2); ctx.lineTo(cx + vW / 2, py + tileSize - 2);
            ctx.stroke();
            if (ns.mode === 'low' || ns.mode === 'high') {
              ctx.fillStyle = ns.color;
              ctx.globalAlpha = b.nsPulse > 0 ? 0.78 : 0.42;
              ctx.fillRect(cx - vW * 0.3, py + 3, vW * 0.6, tileSize - 6);
              ctx.globalAlpha = 1;
            } else if (ns.mode === 'belt' && b.nsPulse > 0) {
              ctx.fillStyle = b.nsColor || '#60a5fa';
              ctx.beginPath(); ctx.arc(cx, cy, 3.2, 0, Math.PI * 2); ctx.fill();
            }

            // Subtle cross overpass arch rails in center
            ctx.strokeStyle = '#94a3b8';
            ctx.lineWidth = 1;
            ctx.strokeRect(cx - vW / 2, cy - hH / 2, vW, hH);
            if (ns.mode === 'mismatch' || ew.mode === 'mismatch') {
              ctx.fillStyle = '#ef4444';
              ctx.beginPath(); ctx.arc(cx, cy, 3.6, 0, Math.PI * 2); ctx.fill();
            }
          } else if (b.type === 'splitter') {
              drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 6);
              ctx.fillStyle = '#312e81';
              ctx.fill();
              ctx.strokeStyle = '#818cf8';
              ctx.lineWidth = 1.6;
              ctx.stroke();
              drawArrow(cx, cy, b.dir, tileSize * 0.19, '#e0e7ff');
              drawArrow(cx + DX[(b.dir + 1) % 4] * tileSize * 0.26, cy + DY[(b.dir + 1) % 4] * tileSize * 0.26, (b.dir + 1) % 4, tileSize * 0.12, '#a5b4fc');
              drawArrow(cx + DX[(b.dir + 3) % 4] * tileSize * 0.26, cy + DY[(b.dir + 3) % 4] * tileSize * 0.26, (b.dir + 3) % 4, tileSize * 0.12, '#a5b4fc');
            } else if (b.type === 'miner') {
              ctx.drawImage(getBuildingSprite('miner'), px, py, tileSize, tileSize);
              // Drill circle
              ctx.fillStyle = '#0f172a';
              ctx.beginPath();
              ctx.arc(cx, cy, tileSize * 0.22, 0, Math.PI * 2);
              ctx.fill();
              // Output port indicator
              drawArrow(cx + DX[b.dir] * tileSize * 0.3, cy + DY[b.dir] * tileSize * 0.3, b.dir, tileSize * 0.14, '#fbbf24');
            } else if (isThermalChamber(b.type)) {
              const isFurnace = b.type === 'furnace';
              const isBurning = isFurnace && (b.burnTimer || 0) > 0;
              const tC = typeof b.chamberTemp === 'number' ? b.chamberTemp : AMBIENT_TEMP;
              const isHot = tC >= 400;
              const isVeryHot = tC >= 680;
              ctx.drawImage(getBuildingSprite(b.type), px, py, tileSize, tileSize);
              drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 7);
              ctx.fillStyle = 'rgba(0,0,0,0)';
              ctx.fill();
              ctx.strokeStyle = (b.activeRuleId || isBurning) ? '#f97316' : isHot ? '#d97706' : (isFurnace ? '#9a3412' : '#64748b');
              ctx.lineWidth = 1.8;
              ctx.stroke();
              // Chamber core (furnace shows warm brick flame diamond; electric chamber shows round coil core)
              ctx.fillStyle = (b.activeRuleId || isBurning) ? '#fb923c' : isVeryHot ? '#f97316' : isHot ? '#b45309' : (isFurnace ? '#7c2d12' : '#475569');
              ctx.beginPath();
              ctx.arc(cx, cy, tileSize * 0.2, 0, Math.PI * 2);
              ctx.fill();
              if (isFurnace) {
                ctx.fillStyle = isBurning ? '#fef08a' : '#fdba74';
                ctx.font = `800 ${Math.round(tileSize * 0.26)}px sans-serif`;
                ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                ctx.fillText('火', cx, cy + 0.5);
              }
              // Dual output arrows: hide arrow on any internal wall connected to a chamber_ext/smelter/furnace
              const isChamberWall = (dir) => {
                if (isPreview || dir < 0) return false;
                const nx = x + DX[dir], ny = y + DY[dir];
                return inBounds(nx, ny) && grid[ny][nx] && (isThermalChamber(grid[ny][nx].type) || grid[ny][nx].type === 'chamber_ext');
              };
              for (let d = 0; d < 4; d++) {
                if (isPortClosed(b, d) || isChamberWall(d)) continue;
                if (isChamberDirSolidOut(b, d)) {
                  drawArrow(cx + DX[d] * tileSize * 0.33, cy + DY[d] * tileSize * 0.33, d, tileSize * 0.14, '#fbbf24');
                } else if (isChamberDirGasOut(b, d)) {
                  drawArrow(cx + DX[d] * tileSize * 0.33, cy + DY[d] * tileSize * 0.33, d, tileSize * 0.12, '#a78bfa');
                } else if (b.type === 'furnace' && isChamberDirFuelIn(b, d)) {
                  drawArrow(cx + DX[d] * tileSize * 0.34, cy + DY[d] * tileSize * 0.34, (d + 2) % 4, tileSize * 0.14, '#fb923c');
                }
                const flt = getPortFilterList(b, d);
                if (flt.length > 0 && (isChamberDirSolidOut(b, d) || isChamberDirGasOut(b, d))) {
                  const info = getSubstanceInfo(flt[0]);
                  ctx.beginPath();
                  ctx.arc(cx + DX[d] * tileSize * 0.43, cy + DY[d] * tileSize * 0.43, 2.7, 0, Math.PI * 2);
                  ctx.fillStyle = info.color; ctx.fill();
                  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.8; ctx.stroke();
                }
              }
if (b.activeRuleId) {
                ctx.fillStyle = '#fb923c';
                ctx.fillRect(px + 5, py + tileSize - 6, (tileSize - 10) * Math.min(1, b.progress), 3);
              }
            } else if (b.type === 'chamber_ext') {
              const host = isPreview ? null : getChamberHost(x, y);
              const tC = host ? (host.b.chamberTemp ?? AMBIENT_TEMP) : AMBIENT_TEMP;
              const role = CHAMBER_MOD_ROLES.find(m => m.id === (b.modRole || 'port')) || CHAMBER_MOD_ROLES[0];
              // Draw seamless connector bridges to adjacent smelter/chamber_ext tiles
              if (!isPreview) {
                ctx.fillStyle = tC >= 400 ? '#3b180a' : '#232833';
                for (let d = 0; d < 4; d++) {
                  const nx = x + DX[d], ny = y + DY[d];
                  if (inBounds(nx, ny) && grid[ny][nx] && (isThermalChamber(grid[ny][nx].type) || grid[ny][nx].type === 'chamber_ext')) {
                    if (d === 0) ctx.fillRect(px + 5, py - 2, tileSize - 10, 8);
                    if (d === 1) ctx.fillRect(px + tileSize - 6, py + 5, 8, tileSize - 10);
                    if (d === 2) ctx.fillRect(px + 5, py + tileSize - 6, tileSize - 10, 8);
                    if (d === 3) ctx.fillRect(px - 2, py + 5, 8, tileSize - 10);
                  }
                }
              }
              drawRoundedRect(px + 3, py + 3, tileSize - 6, tileSize - 6, 6);
              ctx.fillStyle = tC >= 680 ? '#3b180a' : tC >= 400 ? '#33221a' : '#1e2532';
              ctx.fill();
              ctx.strokeStyle = host ? role.color : '#64748b';
              ctx.lineWidth = 1.7;
              ctx.stroke();
              const isExtWall = (dir) => {
                if (isPreview || dir < 0) return false;
                const nx = x + DX[dir], ny = y + DY[dir];
                return inBounds(nx, ny) && grid[ny][nx] && (isThermalChamber(grid[ny][nx].type) || grid[ny][nx].type === 'chamber_ext');
              };
              for (let d = 0; d < 4; d++) {
                if (isPortClosed(b, d) || isExtWall(d)) continue;
                if (isChamberDirFuelIn(b, d)) {
                  drawArrow(cx + DX[d] * tileSize * 0.34, cy + DY[d] * tileSize * 0.34, (d + 2) % 4, tileSize * 0.14, '#fb923c');
                } else if (isChamberDirSolidOut(b, d)) {
                  drawArrow(cx + DX[d] * tileSize * 0.33, cy + DY[d] * tileSize * 0.33, d, tileSize * 0.14, '#fbbf24');
                } else if (isChamberDirGasOut(b, d)) {
                  drawArrow(cx + DX[d] * tileSize * 0.33, cy + DY[d] * tileSize * 0.33, d, tileSize * 0.12, '#a78bfa');
                }
                const flt = getPortFilterList(b, d);
                if (flt.length > 0 && (isChamberDirSolidOut(b, d) || isChamberDirGasOut(b, d))) {
                  const info = getSubstanceInfo(flt[0]);
                  ctx.beginPath();
                  ctx.arc(cx + DX[d] * tileSize * 0.43, cy + DY[d] * tileSize * 0.43, 2.7, 0, Math.PI * 2);
                  ctx.fillStyle = info.color; ctx.fill();
                  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.8; ctx.stroke();
                }
              }
              ctx.fillStyle = role.color;
              ctx.font = '800 9px sans-serif';
              ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
              ctx.fillText(role.id === 'catalyst' ? '催化' : role.id === 'insulate' ? '保温' : '扩腔', cx, cy);
            } else if (b.type === 'caster') {
              ctx.drawImage(getBuildingSprite('caster'), px, py, tileSize, tileSize);
              if (b.crafting && !isPreview) {
                ctx.save();
                ctx.fillStyle = `rgba(251, 146, 60, ${(0.22 + 0.16 * Math.sin(beltAnimTime * 7)).toFixed(2)})`;
                ctx.fillRect(px + tileSize * 0.22, py + tileSize * 0.22, tileSize * 0.56, tileSize * 0.56);
                ctx.restore();
              }
              drawItem(cx, cy, 'gear', 0.78, b.crafting ? 600 : AMBIENT_TEMP, b.activeMat || b.outputMat || null);
              drawArrow(cx + DX[b.dir] * tileSize * 0.33, cy + DY[b.dir] * tileSize * 0.33, b.dir, tileSize * 0.14, '#fbbf24');
              if (b.crafting) {
                ctx.fillStyle = '#fb923c';
                ctx.fillRect(px + 5, py + tileSize - 6, (tileSize - 10) * Math.min(1, b.progress), 3);
              }
            } else if (b.type === 'assembler') {
              ctx.drawImage(getBuildingSprite('assembler'), px, py, tileSize, tileSize);
              // Target recipe icon right on roof
              drawItem(cx, cy, b.recipe, 0.78);
              // Output arrow
              drawArrow(cx + DX[b.dir] * tileSize * 0.33, cy + DY[b.dir] * tileSize * 0.33, b.dir, tileSize * 0.14, '#fbbf24');
              if (b.crafting) {
                ctx.fillStyle = '#34d399';
                ctx.fillRect(px + 5, py + tileSize - 6, (tileSize - 10) * Math.min(1, b.progress), 3);
              }
            } else if (b.type === 'solar') {
              ctx.drawImage(getBuildingSprite('solar'), px, py, tileSize, tileSize);
              // Solar cells grid
              ctx.fillStyle = '#2563eb';
              const pad = 6;
              const cw = (tileSize - pad * 2 - 2) / 2;
              const ch = (tileSize - pad * 2 - 2) / 2;
              for (let r = 0; r < 2; r++) {
                for (let c = 0; c < 2; c++) {
                  ctx.fillRect(px + pad + c * (cw + 2), py + pad + r * (ch + 2), cw, ch);
                }
              }
            } else if (b.type === 'coal_gen') {
              drawRoundedRect(px + 2, py + 2, tileSize - 4, tileSize - 4, 7);
              ctx.fillStyle = b.burning ? '#3f1d0b' : '#1f2937';
              ctx.fill();
              ctx.strokeStyle = b.burning ? '#f59e0b' : '#64748b';
              ctx.lineWidth = 1.8;
              ctx.stroke();
              ctx.fillStyle = b.burning ? '#fbbf24' : '#475569';
              ctx.beginPath();
              ctx.arc(cx, cy, tileSize * 0.22, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#0f172a';
              ctx.font = `800 ${Math.round(tileSize * 0.28)}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('⚡', cx, cy + 0.5);
              if (b.burning) {
                ctx.fillStyle = '#fbbf24';
                ctx.fillRect(px + 5, py + tileSize - 6, (tileSize - 10) * Math.max(0, b.burnTimer / COAL_BURN_TIME), 3);
              }
            } else if (b.type === 'relay') {
              ctx.drawImage(getBuildingSprite('relay'), px, py, tileSize, tileSize);
              ctx.strokeStyle = '#7dd3fc';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(cx, cy, tileSize * 0.24, 0, Math.PI * 2);
              ctx.stroke();
              ctx.fillStyle = '#38bdf8';
              ctx.beginPath();
              ctx.arc(cx, cy, tileSize * 0.1, 0, Math.PI * 2);
              ctx.fill();
            } else if (b.type === 'terminal') {
              ctx.drawImage(getBuildingSprite('terminal'), px, py, tileSize, tileSize);
              ctx.fillStyle = '#e0f2fe';
              ctx.font = `800 ${Math.round(tileSize * 0.38)}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText('⚡', cx, cy + 1);
            }

          // Unpowered / underpowered indicator badge on consumer machines
          // Visual sealed indicator on any closed port face
          if (!isPreview && b.closedMask) {
            ctx.save();
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 2.6;
            ctx.lineCap = 'round';
            const padE = tileSize * 0.24;
            if (b.closedMask & 1) { ctx.beginPath(); ctx.moveTo(px + padE, py + 3); ctx.lineTo(px + tileSize - padE, py + 3); ctx.stroke(); }
            if (b.closedMask & 2) { ctx.beginPath(); ctx.moveTo(px + tileSize - 3, py + padE); ctx.lineTo(px + tileSize - 3, py + tileSize - padE); ctx.stroke(); }
            if (b.closedMask & 4) { ctx.beginPath(); ctx.moveTo(px + padE, py + tileSize - 3); ctx.lineTo(px + tileSize - padE, py + tileSize - 3); ctx.stroke(); }
            if (b.closedMask & 8) { ctx.beginPath(); ctx.moveTo(px + 3, py + padE); ctx.lineTo(px + 3, py + tileSize - padE); ctx.stroke(); }
            ctx.restore();
          }

          if (!isPreview && isConsumerMachine(b.type) && (!b.powered || b.powerRatio < 0.99)) {
            ctx.fillStyle = !b.powered ? 'rgba(239, 68, 68, 0.92)' : 'rgba(245, 158, 11, 0.92)';
            ctx.beginPath();
            ctx.arc(px + tileSize - 7, py + 7, 5.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = '800 8px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('⚡', px + tileSize - 7, py + 7.5);
          }
        }

        // Seamless Low-Pressure & High-Pressure fluid/gas pipes pass
        const pipeConnected = (x, y, tier, d) => {
          const selfB = grid[y] && grid[y][x];
          if (selfB && isPortClosed(selfB, d)) return false;
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (!inBounds(nx, ny)) return false;
          if (isHub(nx, ny)) return true;
          const nb = grid[ny][nx];
          if (!nb) return false;
          if (nb.type === 'bridge') {
            const far = resolveThroughBridge(nx, ny, d);
            if (!far.b || !inBounds(far.x, far.y)) return false;
            const farKinds = getEndpointTransportKinds(far.x, far.y, (d + 2) % 4);
            return farKinds.has(tier);
          }
          const intoNeighbor = d;
          const fromNeighbor = (d + 2) % 4;
          if (isPortClosed(nb, fromNeighbor)) return false;
          if (nb.type === 'vent') return true;
          if (nb.type === 'tank_ext') {
            const th = getTankHost(nx, ny);
            return !!(th && getPressureTier(th.b.type) === tier);
          }
          if (tier === 'low') {
            if (nb.type === 'pipe' || nb.type === 'insulated_pipe' || nb.type === 'tank' || nb.type === 'gas_sep' || nb.type === 'electrolyzer' || nb.type === 'steam_trap') return true;
            if (nb.type === 'heat_exchanger') return isHxFluidOpen(nb, fromNeighbor);
            if (nb.type === 'caster') return fromNeighbor !== nb.dir;
            if (nb.type === 'valve') return d === nb.dir || d === (nb.dir + 2) % 4;
            if (nb.type === 'pump' || nb.type === 'intake') return nb.dir === fromNeighbor;
            if (isThermalChamber(nb.type) || nb.type === 'chamber_ext') return !isChamberDirSolidOut(nb, fromNeighbor) && !isChamberDirFuelIn(nb, fromNeighbor);
            if (nb.type === 'compressor') return nb.dir === intoNeighbor; // back of compressor is low-P intake
            if (nb.type === 'regulator') return nb.dir === fromNeighbor;  // front of regulator is low-P outlet
            if (nb.type === 'cell') return !isPortClosed(nb, fromNeighbor);
          if (nb.type === 'turbine' || nb.type === 'hydro_turbine') return nb.dir === intoNeighbor || nb.dir === fromNeighbor;
            return false;
          } else {
            if (nb.type === 'hp_pipe' || nb.type === 'hp_tank') return true;
            if (isThermalChamber(nb.type) || nb.type === 'chamber_ext') return !isChamberDirSolidOut(nb, fromNeighbor) && !isChamberDirFuelIn(nb, fromNeighbor);
            if (nb.type === 'compressor') return nb.dir === fromNeighbor; // front of compressor is high-P outlet
            if (nb.type === 'regulator' || nb.type === 'turbine' || nb.type === 'hydro_turbine') return nb.dir === intoNeighbor;  // back is high-P intake
            return false;
          }
        };

        const lpPipes = [];
        const insPipes = [];
        const hpPipes = [];
        for (let y = visY0; y <= visY1; y++) {
          for (let x = visX0; x <= visX1; x++) {
            const b = grid[y][x];
            if (!b || (b.type !== 'pipe' && b.type !== 'insulated_pipe' && b.type !== 'hp_pipe')) continue;
            const tier = b.type === 'hp_pipe' ? 'high' : 'low';
            const dirs = [];
            for (let d = 0; d < 4; d++) if (pipeConnected(x, y, tier, d)) dirs.push(d);
            if (b.type === 'hp_pipe') hpPipes.push({ x, y, b, dirs });
            else if (b.type === 'insulated_pipe') insPipes.push({ x, y, b, dirs });
            else lpPipes.push({ x, y, b, dirs });
          }
        }

        const renderPipeGroup = (cells, outerColor, outerScale) => {
          if (cells.length === 0) return;
          const half = tileSize / 2;
          const outerW = tileSize * outerScale;
          const innerW = tileSize * 0.22;

          const drawPipeLayer = (width, colorFn, alphaFn) => {
            ctx.save();
            ctx.lineCap = 'butt';
            ctx.lineJoin = 'round';
            for (const c of cells) {
              const col = colorFn(c);
              if (!col) continue;
              const cx = c.x * tileSize + half;
              const cy = c.y * tileSize + half;
              const lw = typeof width === 'function' ? width(c) : width;
              ctx.globalAlpha = alphaFn ? alphaFn(c) : 1;
              ctx.fillStyle = col;
              ctx.strokeStyle = col;
              ctx.lineWidth = lw;
              ctx.beginPath();
              ctx.arc(cx, cy, lw * 0.5, 0, Math.PI * 2);
              ctx.fill();
              for (const d of c.dirs) {
                ctx.beginPath();
                ctx.moveTo(cx, cy);
                ctx.lineTo(cx + DX[d] * (half + 0.6), cy + DY[d] * (half + 0.6));
                ctx.stroke();
              }
            }
            ctx.restore();
          };

          drawPipeLayer(outerW, () => outerColor);
          drawPipeLayer(innerW, () => '#0f172a');
          drawPipeLayer(
            (c) => {
              const cap = getFluidMapKind(c.b.fluids) === 'gas' ? getGasCapSL(c.b.type) : PIPE_CAP_L;
              const fill = Math.min(1, (c.b.volL || 0) / Math.max(1, cap));
              return Math.max(2.5, innerW * (0.48 + fill * 0.52));
            },
            (c) => (c.b.fluidType && c.b.volL > 0.05) ? (FLUIDS[c.b.fluidType] || FLUIDS.water).color : null,
            (c) => {
              const cap = getFluidMapKind(c.b.fluids) === 'gas' ? getGasCapSL(c.b.type) : PIPE_CAP_L;
              return 0.45 + Math.min(1, (c.b.volL || 0) / Math.max(1, cap)) * 0.55;
            }
          );
          // Metallic flange collars on pipe ends & junctions + subtle flow shimmer pulses
          ctx.save();
          for (const c of cells) {
            const cx = c.x * tileSize + half;
            const cy = c.y * tileSize + half;
            const isIns = c.b.type === 'insulated_pipe';
            const flangeCol = c.b.type === 'hp_pipe' ? '#fbbf24' : isIns ? '#fb923c' : '#94a3b8';
            // Flange ring on insulated/HP joints or terminal/corner junctions
            if (isIns || c.b.type === 'hp_pipe' || c.dirs.length !== 2) {
              ctx.strokeStyle = flangeCol;
              ctx.globalAlpha = 0.55;
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.arc(cx, cy, outerW * 0.48, 0, Math.PI * 2);
              ctx.stroke();
            }
            // Sealed cap indicator on explicitly closed pipe faces (parallel isolation)
            if (c.b.closedMask) {
              ctx.strokeStyle = '#f87171';
              ctx.globalAlpha = 0.85;
              ctx.lineWidth = 2;
              for (let d = 0; d < 4; d++) {
                if (!isPortClosed(c.b, d)) continue;
                const ex = cx + DX[d] * (outerW * 0.52);
                const ey = cy + DY[d] * (outerW * 0.52);
                const px = -DY[d] * (outerW * 0.42);
                const py = DX[d] * (outerW * 0.42);
                ctx.beginPath();
                ctx.moveTo(ex - px, ey - py);
                ctx.lineTo(ex + px, ey + py);
                ctx.stroke();
              }
            }
            // Active flow highlight pulse inside moving pipes
            if ((c.b.lastFlowLS || 0) > 0.25 && c.b.fluidType) {
              const pulse = (Math.sin(beltAnimTime * 7 + c.x * 0.9 + c.y * 0.7) * 0.5 + 0.5);
              ctx.fillStyle = '#ffffff';
              ctx.globalAlpha = 0.14 + pulse * 0.24;
              ctx.beginPath();
              ctx.arc(cx, cy, Math.max(1.6, innerW * 0.26), 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        };

        renderPipeGroup(lpPipes, '#64748b', 0.38);
        renderPipeGroup(insPipes, '#ea580c', 0.46);
        renderPipeGroup(hpPipes, '#d97706', 0.44);

        // Dedicated Heat Pipe layer (copper sheath + temperature-reactive glowing core)
        const heatPipes = [];
        for (let y = visY0; y <= visY1; y++) {
          for (let x = visX0; x <= visX1; x++) {
            const b = grid[y][x];
            if (!b || b.type !== 'heat_pipe') continue;
            const dirs = [];
            for (let d = 0; d < 4; d++) {
              if (isPortClosed(b, d)) continue;
              const nx = x + DX[d], ny = y + DY[d];
              if (!inBounds(nx, ny)) continue;
              const nb = grid[ny][nx];
              if (!nb) continue;
              const opp = (d + 2) % 4;
              if (nb.type === 'heat_pipe') {
                if (!isPortClosed(nb, opp)) dirs.push(d);
              } else if (nb.type === 'bridge' || canHeatConductTarget(nb.type)) {
                dirs.push(d);
              }
            }
            heatPipes.push({ x, y, b, dirs });
          }
        }
        if (heatPipes.length > 0) {
          const half = tileSize / 2;
          const outerW = tileSize * 0.40;
          const coreW = tileSize * 0.18;
          const heatCoreColor = (tC) => {
            if (tC >= 700) return '#fde047';
            if (tC >= 400) return '#fb923c';
            if (tC >= 150) return '#f59e0b';
            if (tC >= 60) return '#ea580c';
            return '#94a3b8';
          };
          const drawHeatLayer = (width, colorFn) => {
            ctx.save();
            ctx.lineCap = 'butt';
            ctx.lineJoin = 'round';
            for (const c of heatPipes) {
              const col = colorFn(c);
              const cx = c.x * tileSize + half;
              const cy = c.y * tileSize + half;
              ctx.fillStyle = col;
              ctx.strokeStyle = col;
              ctx.lineWidth = width;
              ctx.beginPath();
              ctx.arc(cx, cy, width * 0.5, 0, Math.PI * 2);
              ctx.fill();
              for (const d of c.dirs) {
                ctx.beginPath();
                ctx.moveTo(cx, cy);
                ctx.lineTo(cx + DX[d] * (half + 0.6), cy + DY[d] * (half + 0.6));
                ctx.stroke();
              }
            }
            ctx.restore();
          };
          drawHeatLayer(outerW, () => '#7c2d12');
          drawHeatLayer(outerW * 0.72, () => '#c2410c');
          drawHeatLayer(coreW, (c) => heatCoreColor(typeof c.b.temp === 'number' ? c.b.temp : AMBIENT_TEMP));
          ctx.save();
          for (const c of heatPipes) {
            const cx = c.x * tileSize + half;
            const cy = c.y * tileSize + half;
            // Copper coupling ring
            ctx.strokeStyle = '#fdba74';
            ctx.globalAlpha = 0.65;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(cx, cy, outerW * 0.44, 0, Math.PI * 2);
            ctx.stroke();
            // Sealed face indicators
            if (c.b.closedMask) {
              ctx.strokeStyle = '#f87171';
              ctx.globalAlpha = 0.85;
              ctx.lineWidth = 2;
              for (let d = 0; d < 4; d++) {
                if (!isPortClosed(c.b, d)) continue;
                const ex = cx + DX[d] * (outerW * 0.52);
                const ey = cy + DY[d] * (outerW * 0.52);
                const px2 = -DY[d] * (outerW * 0.42);
                const py2 = DX[d] * (outerW * 0.42);
                ctx.beginPath();
                ctx.moveTo(ex - px2, ey - py2);
                ctx.lineTo(ex + px2, ey + py2);
                ctx.stroke();
              }
            }
            // Active thermal conduction pulse
            if ((c.b.lastTransferKW || 0) > 0) {
              const pulse = Math.sin(beltAnimTime * 6 + c.x * 0.8 + c.y * 0.8) * 0.5 + 0.5;
              ctx.fillStyle = '#fef08a';
              ctx.globalAlpha = 0.22 + pulse * 0.35;
              ctx.beginPath();
              ctx.arc(cx, cy, Math.max(2, coreW * 0.42), 0, Math.PI * 2);
              ctx.fill();
            }
          }
          ctx.restore();
        }

        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b || isBeltType(b.type) || b.type === 'pipe' || b.type === 'insulated_pipe' || b.type === 'hp_pipe' || b.type === 'heat_pipe') continue;
            drawMachineTile(x, y, b, false);
          }
        }

        // 4. Items moving on belts & splitters
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const b = grid[y][x];
            if (!b || !b.item) continue;
            const p = b.item.progress;
            let fx, fy;
            if (p < 0.5) {
              const t = p * 2;
              const sx = 0.5 + DX[b.item.fromDir] * 0.5;
              const sy = 0.5 + DY[b.item.fromDir] * 0.5;
              fx = sx + (0.5 - sx) * t;
              fy = sy + (0.5 - sy) * t;
            } else {
              const t = (p - 0.5) * 2;
              const ex = 0.5 + DX[b.dir] * 0.5;
              const ey = 0.5 + DY[b.dir] * 0.5;
              fx = 0.5 + (ex - 0.5) * t;
              fy = 0.5 + (ey - 0.5) * t;
            }
            drawItem((x + fx) * tileSize, (y + fy) * tileSize, b.item.type, 1, b.item.temp, b.item.mat || null);
          }
        }

        // 4a. Insulated Tunnel Belt Glass Canopy & Geometry-Aware Ceramic Collar Ribs
        if (beltCells.length > 0) {
          const hoodW = tileSize * 0.76;
          const glassW = tileSize * 0.46;
          const drawCollarAtDir = (cx, cy, dir, distFrac) => {
            const rx = cx + DX[dir] * tileSize * distFrac;
            const ry = cy + DY[dir] * tileSize * distFrac;
            const perpX = -DY[dir] * (hoodW * 0.50);
            const perpY = DX[dir] * (hoodW * 0.50);
            ctx.beginPath();
            ctx.moveTo(rx - perpX, ry - perpY);
            ctx.lineTo(rx + perpX, ry + perpY);
            ctx.stroke();
          };
          for (const c of beltCells) {
            if (c.b.type !== 'insulated_belt') continue;
            const cap = c.inputs.length === 0 ? 'round' : 'butt';
            ctx.save();
            // Subtle translucent glass sheen over center channel (preserves bright cyan chevrons & items)
            strokeBeltGeometry(c.x, c.y, c.b, c.inputs, glassW, 'rgba(186, 230, 253, 0.14)', cap);
            // Draw ceramic reinforcing ribs strictly along actual entry/exit belt spans (never floating on corners)
            const cx = (c.x + 0.5) * tileSize;
            const cy = (c.y + 0.5) * tileSize;
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.82)';
            ctx.lineWidth = Math.max(1.5, tileSize * 0.055);
            ctx.lineCap = 'butt';
            const isCorner = (c.inputs.length === 1 && (c.inputs[0] + 2) % 4 !== c.b.dir);
            if (isCorner) {
              drawCollarAtDir(cx, cy, c.inputs[0], 0.36);
              drawCollarAtDir(cx, cy, c.b.dir, 0.36);
            } else if (c.inputs.length === 0) {
              // Start tile: single collar near exit edge so it doesn't slice the rounded start cap
              drawCollarAtDir(cx, cy, c.b.dir, 0.28);
            } else {
              // Straight or merge tile: collar near exit edge and each incoming edge
              drawCollarAtDir(cx, cy, c.b.dir, 0.32);
              for (const inD of c.inputs) {
                drawCollarAtDir(cx, cy, inD, 0.32);
              }
            }
            ctx.restore();
          }
        }

        // 4b. Thermal Environment & Building/Pipe Temperature Overlay
        if (showThermalOverlay) {
          const getBuildingOverlayTemp = (bx, by, b) => {
            if (!b) return null;
            if (isThermalChamber(b.type)) return typeof b.chamberTemp === 'number' ? b.chamberTemp : AMBIENT_TEMP;
            if (b.type === 'chamber_ext') {
              const ch = getChamberHost(bx, by);
              return ch ? (typeof ch.b.chamberTemp === 'number' ? ch.b.chamberTemp : AMBIENT_TEMP) : null;
            }
            if (isTank(b.type)) return typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP;
            if (b.type === 'tank_ext') {
              const th = getTankHost(bx, by);
              return th ? (typeof th.b.temp === 'number' ? th.b.temp : AMBIENT_TEMP) : null;
            }
            if (isFluidContainer(b.type)) return typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP;
            if (b.type === 'heat_pipe' || b.type === 'heat_exchanger' || b.type === 'cell' || b.type === 'caster') {
              return typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP;
            }
            if ((b.type === 'turbine' || b.type === 'hydro_turbine') && typeof b.lastInTemp === 'number' && (b.genKW || 0) > 0) {
              return b.lastInTemp;
            }
            if ((isBeltType(b.type) || b.type === 'splitter') && b.item && typeof b.item.temp === 'number') {
              return b.item.temp;
            }
            return null;
          };

          ctx.save();
          for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
              const envT = getEnvTemp(x, y);
              const baseT = getTileBaseTemp(x, y);
              const obs = getObstacle(x, y);
              const b = grid[y][x];
              const bTemp = getBuildingOverlayTemp(x, y, b);
              const visT = bTemp !== null ? bTemp : envT;

              let fill = null;
              if (visT <= 0) {
                const cold = Math.min(1, Math.abs(visT) / 40);
                const a = 0.22 + cold * 0.34;
                fill = `rgba(34, 211, 238, ${a.toFixed(2)})`;
              } else if (visT < 22.5) {
                const a = Math.min(0.45, (23 - visT) * 0.06 + (obs === 'water' ? 0.14 : 0));
                fill = `rgba(56, 189, 248, ${a.toFixed(2)})`;
              } else if (visT > 28) {
                const hot = Math.min(1, (visT - 28) / 140);
                const r = 249;
                const g = Math.round(180 - hot * 125);
                const bl = Math.round(45 - hot * 40);
                const a = 0.14 + hot * 0.44;
                fill = `rgba(${r}, ${g}, ${bl}, ${a.toFixed(2)})`;
              } else if (obs === 'water') {
                fill = 'rgba(56, 189, 248, 0.16)';
              }
              if (fill) {
                ctx.fillStyle = fill;
                ctx.fillRect(x * tileSize, y * tileSize, tileSize, tileSize);
              }
              const wb = (envWindBoost[y] && envWindBoost[y][x]) || 0;
              if (wb > 0.08) {
                ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
                ctx.lineWidth = 1.2;
                ctx.strokeRect(x * tileSize + 2, y * tileSize + 2, tileSize - 4, tileSize - 4);
              }

              if (bTemp !== null) {
                const label = `${Math.round(bTemp)}°`;
                ctx.font = '700 8.5px sans-serif';
                const tw = ctx.measureText(label).width;
                const pw = Math.max(18, tw + 6);
                const ph = 11;
                const bx0 = (x + 0.5) * tileSize - pw / 2;
                const by0 = (y + 1) * tileSize - ph - 1.5;
                ctx.fillStyle = 'rgba(9, 14, 26, 0.80)';
                ctx.fillRect(bx0, by0, pw, ph);
                ctx.strokeStyle = bTemp <= 0 ? 'rgba(34, 211, 238, 0.85)' : bTemp > 200 ? 'rgba(248, 113, 113, 0.75)' : bTemp > 60 ? 'rgba(251, 146, 60, 0.70)' : 'rgba(148, 163, 184, 0.45)';
                ctx.lineWidth = 0.8;
                ctx.strokeRect(bx0, by0, pw, ph);
                ctx.fillStyle = bTemp <= 0 ? '#67e8f9' : bTemp < 20 ? '#93c5fd' : bTemp > 200 ? '#fca5a5' : bTemp > 60 ? '#fdba74' : '#f8fafc';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(label, (x + 0.5) * tileSize, by0 + ph / 2 + 0.4);
              } else if (Math.abs(envT - baseT) >= 1.5 || obs === 'water' || envT <= 20) {
                ctx.fillStyle = envT <= 0 ? '#67e8f9' : envT > 60 ? '#fed7aa' : envT < 22 ? '#bae6fd' : '#e2e8f0';
                ctx.font = '700 8px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(`${Math.round(envT)}°`, (x + 0.5) * tileSize, (y + 1) * tileSize - 2);
              }
            }
          }
          ctx.restore();
        }

        // 5. Power Grid Visualization (Global Power View OR Selected Relay/Terminal) + Selection highlight
        if (showPowerOverlay) {
          // Draw all terminal supply circles across the map
          ctx.save();
          const radPx = TERMINAL_SUPPLY_RADIUS * tileSize;
          for (let y = 0; y < ROWS; y++) {
            for (let x = 0; x < COLS; x++) {
              const b = grid[y][x];
              if (b && b.type === 'terminal') {
                const cx = (x + 0.5) * tileSize;
                const cy = (y + 0.5) * tileSize;
                ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
                ctx.beginPath();
                ctx.arc(cx, cy, radPx, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
                ctx.lineWidth = 1.6;
                ctx.setLineDash([5, 4]);
                ctx.stroke();
                ctx.setLineDash([]);
              }
            }
          }
          // Draw all wireless power links across the map
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.2;
          ctx.shadowColor = '#38bdf8';
          ctx.shadowBlur = 7;
          for (const lk of powerState.links) {
            ctx.beginPath();
            ctx.moveTo((lk.x1 + 0.5) * tileSize, (lk.y1 + 0.5) * tileSize);
            ctx.lineTo((lk.x2 + 0.5) * tileSize, (lk.y2 + 0.5) * tileSize);
            ctx.stroke();
          }
          ctx.restore();
        }

        if (selectedCell) {
          const sb = grid[selectedCell.y][selectedCell.x];
          if (!showPowerOverlay && sb && (sb.type === 'relay' || sb.type === 'terminal')) {
            const scx = (selectedCell.x + 0.5) * tileSize;
            const scy = (selectedCell.y + 0.5) * tileSize;

            // If Terminal: draw blue semi-transparent circular supply range
            if (sb.type === 'terminal') {
              const radPx = TERMINAL_SUPPLY_RADIUS * tileSize;
              ctx.save();
              ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
              ctx.beginPath();
              ctx.arc(scx, scy, radPx, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
              ctx.lineWidth = 2;
              ctx.setLineDash([6, 4]);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }

            // Draw glowing blue lines to all connected power facilities
            ctx.save();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2.4;
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 8;
            for (const lk of powerState.links) {
              if ((lk.x1 === selectedCell.x && lk.y1 === selectedCell.y) ||
                  (lk.x2 === selectedCell.x && lk.y2 === selectedCell.y)) {
                ctx.beginPath();
                ctx.moveTo((lk.x1 + 0.5) * tileSize, (lk.y1 + 0.5) * tileSize);
                ctx.lineTo((lk.x2 + 0.5) * tileSize, (lk.y2 + 0.5) * tileSize);
                ctx.stroke();
              }
            }
            ctx.restore();
          }

          const px = selectedCell.x * tileSize;
          const py = selectedCell.y * tileSize;
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.4;
          drawRoundedRect(px + 1, py + 1, tileSize - 2, tileSize - 2, 6);
          ctx.stroke();
        } else if (selectedTerrain) {
          const px = selectedTerrain.x * tileSize;
          const py = selectedTerrain.y * tileSize;
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2.2;
          drawRoundedRect(px + 1, py + 1, tileSize - 2, tileSize - 2, 6);
          ctx.stroke();
        }

        // Long-press progress ring (delayed 120ms so quick taps never flash the ring)
        if (longPressTile && !boxSelecting && longPressTimer) {
          const elapsed = performance.now() - longPressStartTs;
          const ringDelay = 120;
          const ringDur = 200;
          if (elapsed >= ringDelay) {
            const prog = Math.min(1, (elapsed - ringDelay) / ringDur);
            const r = Math.max(10, tileSize * 0.3);
            const rx = Math.max(r + 4, longPressTile.x * tileSize - r * 0.45);
            const ry = Math.max(r + 4, longPressTile.y * tileSize - r * 0.45);
            ctx.save();
            ctx.globalAlpha = Math.min(1, prog * 2.5);
            ctx.fillStyle = 'rgba(15, 20, 30, 0.85)';
            ctx.beginPath();
            ctx.arc(rx, ry, r + 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#f87171';
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.arc(rx, ry, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
            ctx.stroke();
            ctx.restore();
          }
        }

        if (rightDemolishTile && rightDemolishTimer) {
          const elapsed = performance.now() - rightDemolishStartTs;
          const ringDelay = rightDemolishRingDelay;
          const ringDur = Math.max(40, rightDemolishDuration - ringDelay);
          if (elapsed >= ringDelay) {
            const prog = Math.min(1, (elapsed - ringDelay) / ringDur);
            const r = Math.max(12, tileSize * 0.36);
            const rx = (rightDemolishTile.x + 0.5) * tileSize;
            const ry = (rightDemolishTile.y + 0.5) * tileSize;
            ctx.save();
            ctx.globalAlpha = Math.min(1, prog * 2.5);
            ctx.fillStyle = 'rgba(15, 20, 30, 0.72)';
            ctx.beginPath();
            ctx.arc(rx, ry, r + 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(rx, ry, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
            ctx.stroke();
            ctx.restore();
          }
        }

        if (boxSelection) {
          const { minX, maxX, minY, maxY } = getBoxBounds(boxSelection);
          const bx = minX * tileSize;
          const by = minY * tileSize;
          const bw = (maxX - minX + 1) * tileSize;
          const bh = (maxY - minY + 1) * tileSize;

          ctx.save();
          ctx.fillStyle = 'rgba(248, 113, 113, 0.16)';
          drawRoundedRect(bx + 1, by + 1, bw - 2, bh - 2, 6);
          ctx.fill();

          // Highlight each matched building inside the box
          const matched = getBuildingsInBox(boxSelection);
          for (const { x, y } of matched) {
            ctx.strokeStyle = '#f87171';
            ctx.lineWidth = 2.2;
            drawRoundedRect(x * tileSize + 2, y * tileSize + 2, tileSize - 4, tileSize - 4, 6);
            ctx.stroke();
          }

          // Dashed selection rectangle border
          ctx.strokeStyle = '#fca5a5';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          drawRoundedRect(bx + 1.5, by + 1.5, bw - 3, bh - 3, 6);
          ctx.stroke();
          ctx.setLineDash([]);

          // Live count pill on top of selection box
          if (boxSelecting || matched.length > 0) {
            const label = `已选 ${matched.length} 座`;
            ctx.font = '700 11px sans-serif';
            const tw = ctx.measureText(label).width + 12;
            const lx = Math.max(4, Math.min(w - tw - 4, bx + bw / 2 - tw / 2));
            const ly = by >= 24 ? by - 22 : by + 4;
            drawRoundedRect(lx, ly, tw, 18, 9);
            ctx.fillStyle = 'rgba(220, 38, 38, 0.92)';
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, lx + tw / 2, ly + 9.5);
          }
          ctx.restore();
        }

        // 5b. Building placement preview (touch press-drag or desktop mouse hover)
        if (buildPreview && hasHoverPreview(activeTool)) {
          const { x, y } = buildPreview;
          const ev = evaluatePlacement(x, y, activeTool);
          const px = x * tileSize;
          const py = y * tileSize;
          const cx = px + tileSize / 2;
          const cy = py + tileSize / 2;

          // Preview wireless range circle & power links when placing terminal or relay
          if (ev.ok && (activeTool === 'terminal' || activeTool === 'relay')) {
            ctx.save();
            if (activeTool === 'terminal') {
              ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
              ctx.beginPath();
              ctx.arc(cx, cy, TERMINAL_SUPPLY_RADIUS * tileSize, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
              ctx.lineWidth = 1.8;
              ctx.setLineDash([5, 4]);
              ctx.stroke();
              ctx.setLineDash([]);
            }
            const linkRange = activeTool === 'relay' ? RELAY_RANGE : TERMINAL_LINK_RANGE;
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
            ctx.lineWidth = 2;
            for (let ny = 0; ny < ROWS; ny++) {
              for (let nx = 0; nx < COLS; nx++) {
                const nb = grid[ny][nx];
                if (!nb || !isPowerFacility(nb.type)) continue;
                const r = (activeTool === 'relay' || nb.type === 'relay') ? RELAY_RANGE : linkRange;
                if (Math.hypot(x - nx, y - ny) <= r + 1e-6) {
                  ctx.beginPath();
                  ctx.moveTo(cx, cy);
                  ctx.lineTo((nx + 0.5) * tileSize, (ny + 0.5) * tileSize);
                  ctx.stroke();
                }
              }
            }
            ctx.restore();
          }

          // Tile highlight & semi-transparent building icon
          ctx.save();
          ctx.fillStyle = ev.ok ? 'rgba(52, 211, 153, 0.2)' : 'rgba(248, 113, 113, 0.24)';
          drawRoundedRect(px + 1, py + 1, tileSize - 2, tileSize - 2, 6);
          ctx.fill();

          ctx.globalAlpha = 0.62;
          const existingUnder = grid[y][x];
          const previewDir = ((activeTool === 'splitter' || activeTool === 'merger' || activeTool === 'storage' || isBeltType(activeTool)) && existingUnder && isBeltType(existingUnder.type))
            ? existingUnder.dir
            : (activeTool === 'valve' && existingUnder && existingUnder.type === 'pipe')
              ? inferPipeDir(x, y)
              : placeDir;
          const previewB = createBuilding(activeTool, previewDir);
          if (isBeltType(activeTool)) {
            const beltW = tileSize * 0.58;
            const railW = beltW + Math.max(4, tileSize * 0.14);
            const treadW = beltW * 0.72;
            const pInputs = getBeltInputs(x, y);
            const pCap = pInputs.length === 0 ? 'round' : 'butt';
            if (activeTool === 'insulated_belt') {
              strokeBeltGeometry(x, y, previewB, pInputs, tileSize * 0.84, '#784918', pCap);
              strokeBeltGeometry(x, y, previewB, pInputs, tileSize * 0.76, '#b47d3a', pCap);
            }
            strokeBeltGeometry(x, y, previewB, pInputs, railW, activeTool === 'insulated_belt' ? '#64523a' : '#64748b', pCap);
            strokeBeltGeometry(x, y, previewB, pInputs, beltW, '#222d42', pCap);
            strokeBeltGeometry(x, y, previewB, pInputs, treadW, '#1b2436', pCap);
            drawBeltChevrons(x, y, previewB, pInputs);
            drawArrow(cx + DX[previewDir] * tileSize * 0.28, cy + DY[previewDir] * tileSize * 0.28, previewDir, tileSize * 0.15, '#fbbf24');
          } else if (isDragPipeTool(activeTool)) {
            const isHeat = activeTool === 'heat_pipe';
            const isHP = activeTool === 'hp_pipe';
            ctx.fillStyle = isHeat ? '#c2410c' : isHP ? '#b45309' : '#475569';
            ctx.beginPath();
            ctx.arc(cx, cy, tileSize * 0.22, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = isHeat ? '#fdba74' : isHP ? '#fbbf24' : '#38bdf8';
            ctx.lineWidth = 2;
            ctx.stroke();
          } else {
            drawMachineTile(x, y, previewB, true);
          }
          ctx.globalAlpha = 1;

          ctx.strokeStyle = ev.ok ? '#34d399' : '#f87171';
          ctx.lineWidth = 2.2;
          drawRoundedRect(px + 1, py + 1, tileSize - 2, tileSize - 2, 6);
          ctx.stroke();

          // Status badge positioned above tile so fingertip doesn't obscure it
          const badgeText = (ev.ok ? '✓ ' : '✕ ') + ev.reason;
          ctx.font = '700 11px sans-serif';
          const tw = ctx.measureText(badgeText).width + 14;
          const bx = Math.max(2, Math.min(w - tw - 2, cx - tw / 2));
          const by = py >= 44 ? py - 40 : py + tileSize + 10;
          drawRoundedRect(bx, by, tw, 20, 10);
          ctx.fillStyle = ev.ok ? 'rgba(6, 95, 70, 0.94)' : 'rgba(153, 27, 27, 0.94)';
          ctx.fill();
          ctx.strokeStyle = ev.ok ? '#34d399' : '#f87171';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badgeText, bx + tw / 2, by + 10.5);
          ctx.restore();
        }

        // 6. Particles & floating rewards
        for (const p of particles) {
          const alpha = Math.max(0, p.life / p.maxLife);
          ctx.save();
          ctx.globalAlpha = alpha;
          if (p.kind === 'text') {
            ctx.font = `800 ${Math.max(11, Math.round(tileSize * 0.36))}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#0b111c';
            ctx.fillText(p.text, p.x * tileSize + 1, p.y * tileSize + 1);
            ctx.fillStyle = p.color;
            ctx.fillText(p.text, p.x * tileSize, p.y * tileSize);
          } else {
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x * tileSize, p.y * tileSize, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }
        ctx.restore();
      }

