      // ===== Pointer Input (Touch + Mouse + Pan/Pinch Zoom) =====
      function getTileFromEvent(e) {
        const rect = canvas.getBoundingClientRect();
        const worldX = (e.clientX - rect.left - cam.x) / cam.zoom;
        const worldY = (e.clientY - rect.top - cam.y) / cam.zoom;
        const x = Math.floor(worldX / tileSize);
        const y = Math.floor(worldY / tileSize);
        return inBounds(x, y) ? { x, y } : null;
      }

      function dirBetween(a, b) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) + Math.abs(dy) !== 1) return null;
        if (dy === -1) return 0;
        if (dx === 1) return 1;
        if (dy === 1) return 2;
        if (dx === -1) return 3;
        return null;
      }

      let panLastX = 0;
      let panLastY = 0;

      canvas.addEventListener('pointerdown', (e) => {
        if (e.button === 2) return;
        ensureAudio();
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}

        if (activePointers.size === 2) {
          isPointerDown = false;
          pointerId = null;
          buildPreview = null;
          if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
          longPressTile = null;
          boxSelecting = false;

          const pts = Array.from(activePointers.values());
          pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          pinchStartZoom = cam.zoom;
          const rect = canvas.getBoundingClientRect();
          const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
          const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
          pinchWorldCenter = {
            wx: (midX - cam.x) / cam.zoom,
            wy: (midY - cam.y) / cam.zoom
          };
          return;
        }

        if (activePointers.size > 2 || isPointerDown) return;

        isPointerDown = true;
        pointerId = e.pointerId;
        dragMoved = false;
        downClientX = e.clientX;
        downClientY = e.clientY;
        panLastX = e.clientX;
        panLastY = e.clientY;

        const tile = getTileFromEvent(e);
        lastDragTile = tile;
        downTile = tile;
        pendingCrossTile = null;

        if (isPlaceableBuildingTool(activeTool) && tile) {
          buildPreview = { x: tile.x, y: tile.y };
        }

        if (activeTool === 'demolish' && tile) {
          if (boxSelection && !boxSelecting) {
            clearBoxSelection();
          }
          if (e.pointerType !== 'mouse') {
            longPressTile = tile;
            longPressStartTs = performance.now();
            if (longPressTimer) clearTimeout(longPressTimer);
            longPressTimer = setTimeout(() => {
              if (!isPointerDown || activeTool !== 'demolish') return;
              boxSelecting = true;
              boxSelection = { x1: tile.x, y1: tile.y, x2: tile.x, y2: tile.y };
              try { if (navigator.vibrate) navigator.vibrate(15); } catch (_) {}
              sfxRotate();
              showToast('拖拽框选要拆除的建筑');
            }, 320);
          }
        }
      });

      canvas.addEventListener('pointermove', (e) => {
        if (activePointers.has(e.pointerId)) {
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        if (activePointers.size === 2 && pinchWorldCenter) {
          const pts = Array.from(activePointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          if (pinchStartDist > 10) {
            cam.zoom = Math.max(cam.minZoom, Math.min(cam.maxZoom, pinchStartZoom * (dist / pinchStartDist)));
            const rect = canvas.getBoundingClientRect();
            const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
            const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
            cam.x = midX - pinchWorldCenter.wx * cam.zoom;
            cam.y = midY - pinchWorldCenter.wy * cam.zoom;
            clampCamera();
            updateZoomLabel();
          }
          return;
        }

        const hoverTile = getTileFromEvent(e);
        updateCanvasCursor(hoverTile);

        // Desktop mouse hover preview (without holding mouse button) for belts, pipes, and all buildings
        if (!isPointerDown && e.pointerType === 'mouse' && hasHoverPreview(activeTool)) {
          buildPreview = hoverTile ? { x: hoverTile.x, y: hoverTile.y } : null;
          return;
        }

        if (!isPointerDown || e.pointerId !== pointerId) return;

        if (activeTool === 'pan') {
          const dx = e.clientX - panLastX;
          const dy = e.clientY - panLastY;
          if (!dragMoved && Math.hypot(e.clientX - downClientX, e.clientY - downClientY) > 6) {
            dragMoved = true;
          }
          if (dragMoved) {
            cam.x += dx;
            cam.y += dy;
            clampCamera();
            canvas.style.cursor = 'grabbing';
          }
          panLastX = e.clientX;
          panLastY = e.clientY;
          return;
        }

        const tile = getTileFromEvent(e);
        if (isPlaceableBuildingTool(activeTool)) {
          buildPreview = tile ? { x: tile.x, y: tile.y } : null;
          if (tile && lastDragTile && (tile.x !== lastDragTile.x || tile.y !== lastDragTile.y)) {
            dragMoved = true;
            lastDragTile = tile;
          }
          return;
        }

        if (!tile || !lastDragTile) return;

        if (activeTool === 'demolish') {
          if (boxSelecting && boxSelection) {
            dragMoved = true;
            boxSelection.x2 = tile.x;
            boxSelection.y2 = tile.y;
            lastDragTile = tile;
            return;
          }
          const moveDist = Math.hypot(e.clientX - downClientX, e.clientY - downClientY);
          if (e.pointerType === 'mouse') {
            if (moveDist > 6) {
              const startT = downTile || lastDragTile;
              boxSelecting = true;
              boxSelection = { x1: startT.x, y1: startT.y, x2: tile.x, y2: tile.y };
              dragMoved = true;
              lastDragTile = tile;
            }
            return;
          }
          if (moveDist > 12 && (tile.x !== lastDragTile.x || tile.y !== lastDragTile.y)) {
            if (longPressTimer) {
              clearTimeout(longPressTimer);
              longPressTimer = null;
              longPressTile = null;
            }
            dragMoved = true;
            demolishAt(lastDragTile.x, lastDragTile.y);
            demolishAt(tile.x, tile.y);
            lastDragTile = tile;
            updateInspector();
          }
          return;
        }

        if (tile.x === lastDragTile.x && tile.y === lastDragTile.y) return;
        dragMoved = true;

        if (isDragPipeTool(activeTool)) {
          const isHeatDrag = activeTool === 'heat_pipe';
          const placeDragPipe = (px, py) => {
            if (grid[py][px] || isHub(px, py) || getObstacle(px, py)) return false;
            if (!placeAt(px, py, activeTool, 0, true)) return false;
            const pb = grid[py][px];
            if (pb) {
              // Scheme A: isolate new dragged pipe from pre-existing parallel pipes on all sides
              let mask = 0;
              const myTier = getPressureTier(pb.type);
              for (let k = 0; k < 4; k++) {
                const nx = px + DX[k], ny = py + DY[k];
                const nb = inBounds(nx, ny) ? grid[ny][nx] : null;
                if (isHeatDrag) {
                  if (nb && nb.type === 'heat_pipe') mask |= (1 << k);
                } else if (nb && isPipeType(nb.type) && getPressureTier(nb.type) === myTier) {
                  mask |= (1 << k);
                }
              }
              pb.closedMask = mask;
            }
            return true;
          };

          const connectPipeStep = (ax, ay, bx, by) => {
            const d = dirBetween({ x: ax, y: ay }, { x: bx, y: by });
            if (d === null) return;
            const opp = (d + 2) % 4;
            const ba = grid[ay][ax];
            const bb = grid[by][bx];
            if (ba && isDragPipeTool(ba.type)) ba.closedMask = (ba.closedMask || 0) & ~(1 << d);
            if (bb && isDragPipeTool(bb.type)) bb.closedMask = (bb.closedMask || 0) & ~(1 << opp);
          };

          // Step along Manhattan path: auto-bridge across belts/other pipes, and isolate parallel pipes
          let cx = lastDragTile.x, cy = lastDragTile.y;
          placeDragPipe(cx, cy);
          let guard = 0;
          while ((cx !== tile.x || cy !== tile.y) && guard++ < 32) {
            const nx = cx !== tile.x ? cx + Math.sign(tile.x - cx) : cx;
            const ny = nx === cx && cy !== tile.y ? cy + Math.sign(tile.y - cy) : cy;
            const d = dirBetween({ x: cx, y: cy }, { x: nx, y: ny });

            // If previous tile was a same-type pipe we stepped onto, passing through it on the same axis converts it to a bridge
            if (pendingCrossTile && pendingCrossTile.x === cx && pendingCrossTile.y === cy && d !== null && (d % 2 === pendingCrossTile.axis)) {
              const exCross = grid[cy][cx];
              if (exCross && isDragPipeTool(exCross.type)) {
                placeAt(cx, cy, 'bridge', 0, true);
                connectPipeStep(pendingCrossTile.prevX, pendingCrossTile.prevY, cx, cy);
              }
              pendingCrossTile = null;
            }

            const existing = grid[ny][nx];
            if (!existing) {
              placeDragPipe(nx, ny);
              connectPipeStep(cx, cy, nx, ny);
            } else if (isBeltType(existing.type) || (isDragPipeTool(existing.type) && existing.type !== activeTool)) {
              // Dragging across any belt or different pipe type -> auto-place bridge
              placeAt(nx, ny, 'bridge', 0, true);
              connectPipeStep(cx, cy, nx, ny);
              pendingCrossTile = null;
            } else if (isDragPipeTool(existing.type) && existing.type === activeTool && d !== null) {
              // Same pipe type: defer bridging until user drags past it on the same axis (stopping = T-junction merge)
              pendingCrossTile = { x: nx, y: ny, prevX: cx, prevY: cy, axis: d % 2 };
              connectPipeStep(cx, cy, nx, ny);
            } else {
              connectPipeStep(cx, cy, nx, ny);
              pendingCrossTile = null;
            }
            cx = nx;
            cy = ny;
          }
          selectedCell = null;
          updateHUD();
          updateInspector();
          lastDragTile = tile;
          return;
        }

        if (isBeltType(activeTool)) {
          let cx = lastDragTile.x, cy = lastDragTile.y;
          let guard = 0;
          while ((cx !== tile.x || cy !== tile.y) && guard++ < 32) {
            const nx = cx !== tile.x ? cx + Math.sign(tile.x - cx) : cx;
            const ny = nx === cx && cy !== tile.y ? cy + Math.sign(tile.y - cy) : cy;
            const d = dirBetween({ x: cx, y: cy }, { x: nx, y: ny });
            if (d !== null) {
              placeDir = d;
              if (pendingCrossTile && pendingCrossTile.x === cx && pendingCrossTile.y === cy && (d % 2 === pendingCrossTile.axis)) {
                const exCross = grid[cy][cx];
                if (exCross && isBeltType(exCross.type)) {
                  placeAt(cx, cy, 'bridge', 0, true);
                }
                pendingCrossTile = null;
              }
              const prevB = grid[cy][cx];
              if (!prevB && !isHub(cx, cy)) {
                placeAt(cx, cy, activeTool, d, true);
              } else if (prevB && prevB.type === activeTool && (!pendingCrossTile || pendingCrossTile.x !== cx || pendingCrossTile.y !== cy)) {
                prevB.dir = d;
              }

              const existing = grid[ny][nx];
              if (!existing && !isHub(nx, ny) && !getObstacle(nx, ny)) {
                placeAt(nx, ny, activeTool, d, true);
                pendingCrossTile = null;
              } else if (existing && isDragPipeTool(existing.type)) {
                // Belt dragging across any pipe -> auto-place bridge
                placeAt(nx, ny, 'bridge', 0, true);
                pendingCrossTile = null;
              } else if (existing && isBeltType(existing.type) && (existing.dir % 2 !== d % 2)) {
                // Belt dragging onto perpendicular belt: bridge if user drags through it
                pendingCrossTile = { x: nx, y: ny, prevX: cx, prevY: cy, axis: d % 2 };
              } else if (existing && isBeltType(existing.type) && existing.type !== activeTool && (existing.dir % 2 === d % 2)) {
                // Upgrade/replace along same axis (belt <-> insulated_belt)
                placeAt(nx, ny, activeTool, d, true);
                pendingCrossTile = null;
              } else {
                pendingCrossTile = null;
              }
            }
            cx = nx;
            cy = ny;
          }
          selectedCell = null;
          updateHUD();
          updateInspector();
          lastDragTile = tile;
        }
      });

      function endPointer(e) {
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) {
          pinchWorldCenter = null;
        }

        if (!isPointerDown || e.pointerId !== pointerId) return;
        isPointerDown = false;
        const tile = getTileFromEvent(e) || lastDragTile;

        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        longPressTile = null;

        if (activeTool === 'pan') {
          if (!dragMoved && tile) {
            if (isHub(tile.x, tile.y)) {
              selectedCell = null;
              selectedTerrain = null;
              updateInspector();
              sfxRotate();
              openHubStatsModal();
            } else if (grid[tile.y][tile.x]) {
              selectedTerrain = null;
              selectedCell = { x: tile.x, y: tile.y };
              sfxRotate();
              updateInspector();
            } else {
              selectedCell = null;
              selectedTerrain = { x: tile.x, y: tile.y };
              sfxRotate();
              updateInspector();
            }
          }
        } else if (activeTool === 'demolish') {
          if (boxSelecting && boxSelection) {
            boxSelecting = false;
            const matched = getBuildingsInBox(boxSelection);
            if (matched.length === 0) {
              clearBoxSelection();
              showToast('框选范围内没有可拆除的建筑');
            } else {
              updateBatchDemolishBar();
              showToast(`已选中 ${matched.length} 座建筑，点击「拆除」批量移除`);
            }
          } else if (!dragMoved && tile) {
            demolishAt(tile.x, tile.y);
            updateInspector();
          }
        } else if (isPlaceableBuildingTool(activeTool)) {
          const target = tile || buildPreview;
          const isCancel = e.type === 'pointercancel';
          if (!isCancel && target) {
            const ev = evaluatePlacement(target.x, target.y, activeTool);
            if (ev.ok) {
              const placed = placeAt(target.x, target.y, activeTool, placeDir, false);
              if (placed && activeTool === 'assembler') {
                selectedCell = { x: target.x, y: target.y };
                updateInspector();
              }
            } else if (!dragMoved && grid[target.y][target.x]) {
              // Quick tap on an existing machine opens its inspector
              selectedTerrain = null;
              selectedCell = { x: target.x, y: target.y };
              sfxRotate();
              updateInspector();
            } else if (!dragMoved && isHub(target.x, target.y)) {
              selectedCell = null;
              selectedTerrain = null;
              updateInspector();
              sfxRotate();
              openHubStatsModal();
            } else {
              showToast(ev.reason);
            }
          }
          if (e.pointerType !== 'mouse') {
            buildPreview = null;
          }
        } else if (!dragMoved && tile) {
          handleSingleTap(tile.x, tile.y);
        }

        lastDragTile = null;
        pendingCrossTile = null;
        pointerId = null;
      }

      canvas.addEventListener('pointerup', endPointer);
      canvas.addEventListener('pointercancel', endPointer);
      canvas.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse' && !isPointerDown) {
          buildPreview = null;
        }
      });

      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        zoomAround(factor, e.clientX, e.clientY);
      }, { passive: false });

      function handleSingleTap(x, y) {
        if (isHub(x, y)) {
          selectedCell = null;
          selectedTerrain = null;
          updateInspector();
          sfxRotate();
          openHubStatsModal();
          return;
        }

        const existing = grid[y][x];
        if (existing) {
          if (isBeltType(existing.type) && activeTool === existing.type) {
            existing.dir = (existing.dir + 1) % 4;
            placeDir = existing.dir;
            selectedCell = null;
            sfxRotate();
            saveGame();
            updateHUD();
            updateInspector();
          } else if (isBeltType(existing.type) && isBeltType(activeTool) && activeTool !== existing.type) {
            placeAt(x, y, activeTool, existing.dir, false);
            selectedCell = null;
            updateInspector();
          } else {
            selectedCell = { x, y };
            sfxRotate();
            updateInspector();
          }
          return;
        }

        // Empty tile -> place active tool
        selectedCell = null;
        updateInspector();
        const placed = placeAt(x, y, activeTool, placeDir, false);
        if (placed && activeTool === 'assembler') {
          selectedCell = { x, y };
          updateInspector();
        }
      }

      // ===== UI Event Wiring =====
      const MENU_CATEGORIES = {
        prod: [
          { tool: 'miner', icon: '⛏️', name: '采矿机', cost: '$' + COSTS.miner },
          { tool: 'pump', icon: '💧', name: '液体泵', cost: '$' + COSTS.pump },
          { tool: 'intake', icon: '🌬️', name: '鼓风机', cost: '$' + COSTS.intake }
        ],
        craft: [
          { tool: 'furnace', icon: '🧱', name: '火炉', cost: '$' + COSTS.furnace },
          { tool: 'smelter', icon: '🔥', name: '电热腔', cost: '$' + COSTS.smelter },
          { tool: 'electrolyzer', icon: '⚗️', name: '电解槽', cost: '$' + COSTS.electrolyzer },
          { tool: 'gas_sep', icon: '🔬', name: '气分阀', cost: '$' + COSTS.gas_sep },
          { tool: 'caster', icon: '🏗️', name: '铸造机', cost: '$' + COSTS.caster },
          { tool: 'assembler', icon: '⚙️', name: '组装机', cost: '$' + COSTS.assembler }
        ],
        logistics: [
          { tool: 'belt', icon: '➡️', name: '传送带', cost: '$' + COSTS.belt },
          { tool: 'insulated_belt', icon: '🚇', name: '隧道带', cost: '$' + COSTS.insulated_belt },
          { tool: 'splitter', icon: '🔀', name: '分流器', cost: '$' + COSTS.splitter },
          { tool: 'merger', icon: '🔗', name: '合流器', cost: '$' + COSTS.merger },
          { tool: 'bridge', icon: '🌉', name: '运输桥', cost: '$' + COSTS.bridge },
          { tool: 'storage', icon: '📦', name: '缓存箱', cost: '$' + COSTS.storage },
          { tool: 'packer', icon: '🎁', name: '打包机', cost: '$' + COSTS.packer },
          { tool: 'bottler', icon: '🧴', name: '灌装机', cost: '$' + COSTS.bottler },
          { tool: 'pipe', icon: '🧪', name: '低压管', cost: '$' + COSTS.pipe },
          { tool: 'insulated_pipe', icon: '🧱', name: '隔热管', cost: '$' + COSTS.insulated_pipe },
          { tool: 'hp_pipe', icon: '🟨', name: '高压管', cost: '$' + COSTS.hp_pipe },
          { tool: 'valve', icon: '🎛️', name: '管道阀', cost: '$' + COSTS.valve },
          { tool: 'steam_trap', icon: '🚰', name: '疏水阀', cost: '$' + COSTS.steam_trap },
          { tool: 'tank', icon: '🛢️', name: '储罐', cost: '$' + COSTS.tank },
          { tool: 'hp_tank', icon: '🔋', name: '高压罐', cost: '$' + COSTS.hp_tank },
          { tool: 'compressor', icon: '🗜️', name: '压缩机', cost: '$' + COSTS.compressor },
          { tool: 'regulator', icon: '🌀', name: '减压阀', cost: '$' + COSTS.regulator },
          { tool: 'heat_pipe', icon: '🔥', name: '导热管', cost: '$' + COSTS.heat_pipe },
          { tool: 'heat_exchanger', icon: '🌡️', name: '换热器', cost: '$' + COSTS.heat_exchanger },
          { tool: 'vent', icon: '💨', name: '排气口', cost: '$' + COSTS.vent }
        ],
        power: [
          { tool: 'solar', icon: '☀️', name: '太阳能', cost: '$' + COSTS.solar },
          { tool: 'turbine', icon: '🌀', name: '气轮发电', cost: '$' + COSTS.turbine },
          { tool: 'hydro_turbine', icon: '🌊', name: '水轮发电', cost: '$' + COSTS.hydro_turbine },
          { tool: 'cell', icon: '🔋', name: '电化学槽', cost: '$' + COSTS.cell },
          { tool: 'relay', icon: '📡', name: '中继器', cost: '$' + COSTS.relay },
          { tool: 'terminal', icon: '⚡', name: '输电端', cost: '$' + COSTS.terminal }
        ]
      };

      let activeMenuCat = 'pan';

      function findCatForTool(tool) {
        if (tool === 'pan') return 'pan';
        for (const [cat, items] of Object.entries(MENU_CATEGORIES)) {
          if (items.some(it => it.tool === tool)) return cat;
        }
        return null;
      }

      function renderSubMenu(cat) {
        const sub = document.getElementById('subMenu');
        const items = MENU_CATEGORIES[cat];
        if (!items || items.length === 0) {
          sub.classList.remove('show');
          sub.innerHTML = '';
          return;
        }
        sub.innerHTML = items.map(it => `
          <button class="sub-btn ${activeTool === it.tool ? 'active' : ''}" data-tool="${it.tool}">
            <span class="tool-icon">${it.icon}</span>
            <span class="tool-name">${it.name}</span>
            <span class="tool-cost">${creativeMode ? '免费' : it.cost}</span>
          </button>
        `).join('');
        sub.classList.add('show');
        sub.querySelectorAll('.sub-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            ensureAudio();
            selectTool(btn.dataset.tool);
            sfxRotate();
          });
        });
      }

      function syncMenuUI() {
        document.querySelectorAll('#toolGrid .tool-btn').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.cat === activeMenuCat);
        });
        renderSubMenu(activeMenuCat);
      }

      function updateCanvasCursor(tile = null) {
        if (!canvas) return;
        if (activeTool === 'pan') {
          if (isPointerDown && dragMoved) {
            canvas.style.cursor = 'grabbing';
          } else if (tile && inBounds(tile.x, tile.y) && grid[tile.y][tile.x]) {
            canvas.style.cursor = 'pointer';
          } else {
            canvas.style.cursor = 'default';
          }
          return;
        }
        if (activeTool === 'demolish') {
          canvas.style.cursor = 'crosshair';
          return;
        }
        if (tile && inBounds(tile.x, tile.y)) {
          const ev = evaluatePlacement(tile.x, tile.y, activeTool);
          canvas.style.cursor = ev.ok ? 'crosshair' : 'not-allowed';
        } else {
          canvas.style.cursor = 'crosshair';
        }
      }

      function selectTool(tool) {
        if (tool !== 'demolish') {
          clearBoxSelection();
        }
        if (tool !== 'pan') {
          selectedTerrain = null;
        }
        if (!hasHoverPreview(tool)) {
          buildPreview = null;
        }
        activeTool = tool;
        const cat = findCatForTool(tool);
        if (cat) {
          activeMenuCat = cat;
        } else if (tool === 'demolish') {
          activeMenuCat = 'demolish';
          selectedCell = null;
          updateInspector();
        }
        document.getElementById('dockHint').textContent = TOOL_HINTS[tool] || '';
        syncMenuUI();
        updateCanvasCursor(buildPreview);
      }

      document.querySelectorAll('#toolGrid .tool-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          ensureAudio();
          const cat = btn.dataset.cat;
          if (cat === 'pan') {
            selectTool('pan');
            sfxRotate();
            return;
          }
          if (cat === 'demolish') {
            if (activeTool === 'demolish' && boxSelection && !boxSelecting) {
              executeBatchDemolish();
              return;
            }
            selectTool('demolish');
            sfxRotate();
            return;
          }
          const items = MENU_CATEGORIES[cat];
          if (items && items.length > 0) {
            if (activeMenuCat !== cat || !items.some(it => it.tool === activeTool)) {
              selectTool(items[0].tool);
            } else {
              syncMenuUI();
            }
            sfxRotate();
          }
        });
      });

      document.getElementById('btnConfirmBatchDemolish').addEventListener('click', () => {
        ensureAudio();
        executeBatchDemolish();
      });
      document.getElementById('btnCancelBatchDemolish').addEventListener('click', () => {
        clearBoxSelection();
      });
      document.getElementById('batchCancel').addEventListener('click', () => {
        clearBoxSelection();
      });

      document.getElementById('btnZoomIn').addEventListener('click', () => {
        ensureAudio();
        zoomAround(1.2);
      });
      document.getElementById('btnZoomOut').addEventListener('click', () => {
        ensureAudio();
        zoomAround(0.83);
      });
      document.getElementById('btnRecenter').addEventListener('click', () => {
        ensureAudio();
        centerCamera(1);
        sfxRotate();
      });

      document.getElementById('btnQuickRotate').addEventListener('click', () => {
        ensureAudio();
        placeDir = (placeDir + 1) % 4;
        sfxRotate();
        updateHUD();
      });

      document.getElementById('inspClose').addEventListener('click', () => {
        selectedCell = null;
        selectedTerrain = null;
        updateInspector();
      });

      const hubModal = document.getElementById('hubModal');
      document.getElementById('closeHub').addEventListener('click', () => hubModal.classList.remove('show'));
      document.getElementById('closeHubFooter').addEventListener('click', () => hubModal.classList.remove('show'));
      hubModal.addEventListener('click', (e) => {
        if (e.target === hubModal) hubModal.classList.remove('show');
      });

      document.getElementById('btnPowerView').addEventListener('click', () => {
        ensureAudio();
        showPowerOverlay = !showPowerOverlay;
        sfxRotate();
        updateHUD();
        render();
        showToast(showPowerOverlay ? '⚡ 已开启全图电力视图' : '已关闭全图电力视图');
      });

      document.getElementById('btnThermalView').addEventListener('click', () => {
        ensureAudio();
        showThermalOverlay = !showThermalOverlay;
        sfxRotate();
        updateHUD();
        render();
        showToast(showThermalOverlay ? '🌡️ 已开启全图环境温度视图' : '已关闭环境温度视图');
      });

      document.getElementById('btnPause').addEventListener('click', () => {
        ensureAudio();
        paused = !paused;
        updateHUD();
      });

      document.getElementById('btnSpeed').addEventListener('click', () => {
        ensureAudio();
        speedMult = speedMult === 1 ? 2 : 1;
        updateHUD();
        updateInspectorStatusOnly();
      });

      document.getElementById('btnMute').addEventListener('click', () => {
        muted = !muted;
        if (!muted) ensureAudio();
        updateHUD();
      });

      document.getElementById('btnCreative').addEventListener('click', () => {
        ensureAudio();
        creativeMode = !creativeMode;
        sfxRotate();
        saveGame();
        updateHUD();
        renderSubMenu(activeMenuCat);
        updateBatchDemolishBar();
        showToast(creativeMode ? '♾️ 已开启创造模式：所有建筑免费建造' : '已关闭创造模式：恢复常规金币成本');
      });

      // ===== Scalable Goals, Recipes & Guide System =====
      const recipesModal = document.getElementById('recipesModal');
      let activeGuideTab = 'goals';
      let recipeFilter = 'all';
      let recipeQuery = '';
      let expandedRecipeId = null;

      function formatEmergentRuleFormula(rule) {
        const lhs = [];
        if (rule.solidInputs) {
          for (const [k, cnt] of Object.entries(rule.solidInputs)) {
            const d = ITEMS[k];
            lhs.push(d ? `${d.name}(${formatMass(d.massG * cnt)})` : `${k}×${cnt}`);
          }
        }
        if (rule.liquidInputs) {
          for (const [k, amt] of Object.entries(rule.liquidInputs)) {
            const d = FLUIDS[k];
            lhs.push(d ? `${d.name} ${amt}L` : `${k} ${amt}L`);
          }
        }
        if (rule.gasInputs) {
          for (const [k, amt] of Object.entries(rule.gasInputs)) {
            const d = FLUIDS[k];
            lhs.push(d ? `${amt}SL ${d.formula}` : `${amt}SL ${k}`);
          }
        }
        const rhs = [];
        const outSolids = rule.solidOutputs ? rule.solidOutputs : (rule.primaryOutput ? [rule.primaryOutput] : []);
        for (const ok of outSolids) {
          const d = ITEMS[ok];
          if (d) rhs.push(`${d.name}(${formatMass(d.massG)})`);
        }
        if (rule.gasOutputs) {
          for (const [k, amt] of Object.entries(rule.gasOutputs)) {
            const d = FLUIDS[k];
            rhs.push(d ? `${amt}SL ${d.formula}` : `${amt}SL ${k}`);
          }
        }
        return `${lhs.join(' + ')} → ${rhs.join(' + ')}`;
      }

      function getAllRecipes() {
        const list = [];
        const seenPrimaryOut = new Set();

        // 1. Dynamically derive all thermal/phase/chemical rules directly from EMERGENT_RULES (Single Source of Truth)
        for (const rule of EMERGENT_RULES) {
          const dT = rule.deltaTempC || 0;
          const cat = rule.isPhysical ? 'phase' : dT >= 0 ? 'exothermic' : 'endothermic';
          const tempStr = rule.useBoilPoint ? 'T≥沸点(P)' : `T≥${rule.minTempC}°C`;
          const tagPrefix = rule.isPhysical ? '🌡️ 物理相变' : dT >= 0 ? '🔥 放热' : '❄️ 吸热';
          const badgeText = `${dT >= 0 ? '+' : ''}${dT}°C`;
          const badgeColor = rule.isPhysical ? '#7dd3fc' : dT >= 0 ? '#fb923c' : '#38bdf8';

          // First solid-output rule for each ingot binds id=outputItem so Goal -> Recipe chain jump works seamlessly
          if (rule.primaryOutput && !seenPrimaryOut.has(rule.primaryOutput) && rule.solidInputs) {
            seenPrimaryOut.add(rule.primaryOutput);
            list.push({
              id: rule.primaryOutput,
              category: cat,
              tagLabel: `${tagPrefix} · ${tempStr}`,
              isThermal: true,
              time: rule.duration || SMELT_TIME,
              inputs: { ...rule.solidInputs },
              output: rule.primaryOutput,
              gasNeed: rule.gasInputs || null,
              gasProd: rule.gasOutputs || null,
              note: `${rule.condition}`
            });
          } else {
            list.push({
              id: 'rxn_' + rule.id,
              category: cat,
              tagLabel: `${tagPrefix} · ${tempStr}`,
              badgeText,
              badgeColor,
              time: rule.duration || SMELT_TIME,
              inputs: rule.solidInputs ? { ...rule.solidInputs } : {},
              output: null,
              customFormula: formatEmergentRuleFormula(rule),
              customMeta: `${rule.name} · ${rule.condition}`,
              customEq: rule.equation
            });
          }
        }

        // 2. Non-chamber physical phase / thermodynamic laws (derived from FLUIDS constants)
        const wDef = FLUIDS.water;
        const co2Def = FLUIDS.co2;
        const o2Def = FLUIDS.o2;
        list.push(
          { id: 'rxn_water_cond', category: 'phase', tagLabel: '🌡️ 冷凝相变 · T<沸点(P)', badgeText: '放热冷凝', badgeColor: '#7dd3fc', time: 1.0, inputs: {}, output: null, customFormula: `${FLUIDS.steam.name} ${FLUIDS.steam.formula} → ${wDef.name} ${wDef.formula}(l)（1SL = ${(FLUIDS.steam.density * 1000).toFixed(3)}g）`, customMeta: `触发条件：纯水蒸气冷却至实时压力沸点以下（常压 ${wDef.boilC}°C）自动冷凝`, customEq: 'H₂O(g) === H₂O(l)  (T < T_b(P))' },
          { id: 'rxn_co2_liq', category: 'phase', tagLabel: `🌡️ 高压液化 · P>${co2Def.liqPress25Bar}bar`, badgeText: `T≤${co2Def.critTempC}°C`, badgeColor: '#c084fc', time: 1.0, inputs: {}, output: null, customFormula: `气态 ${co2Def.formula}(g) → 液态 ${co2Def.formula}(l)（ρ = ${co2Def.liqDensity} g/cm³）`, customMeta: `触发条件：温度 ≤ 临界温度 ${co2Def.critTempC}°C 且绝对压力 > ${co2Def.liqPress25Bar} bar（临界压 ${co2Def.critPressBar} bar）`, customEq: `CO₂(g) === CO₂(l)  (T ≤ ${co2Def.critTempC}°C, P > ${co2Def.liqPress25Bar} bar)` },
          { id: 'rxn_thermal_exp', category: 'phase', tagLabel: '🌡️ 膨胀做功 · 高温/高压', badgeText: `最高 +${formatPower(TURBINE_MAX_KW)}`, badgeColor: '#34d399', time: 1.0, inputs: {}, output: null, customFormula: '高温/高压气体 (T≥110°C 或 ΔP>0.3bar) → 膨胀降温 + 电能', customMeta: `触发条件：气体存在足够焓差或压差 · 绝热膨胀降温并回收电能（减压最高 +${formatPower(REGULATOR_MAX_KW)}，气轮最高 +${formatPower(TURBINE_MAX_KW)}）`, customEq: 'ΔH + VΔP → W_elec' },
          { id: 'rxn_gas_sep', category: 'phase', tagLabel: '🌡️ 物理分离 · 混合气', badgeText: `${GAS_SEP_RATE_SLS}SL/s`, badgeColor: '#a78bfa', time: 1.0, inputs: {}, output: null, customFormula: '多组分混合气体 → 目标纯气 (CO/CO₂/O₂/H₂/汽) + 余气', customMeta: `触发条件：消耗分离电能 ${formatPower(POWER_DEMAND.gas_sep)}，按目标组分物理分离`, customEq: 'Mix(A, B, ...) → Pure(A) + Rest(B, ...)' },
          { id: 'rxn_electrolysis', category: 'electro', tagLabel: '⚡ 电化学 · 直流电解', badgeText: `${ELECTROLYZER_WATER_LS}L/s`, badgeColor: '#f472b6', time: 1.0, inputs: {}, output: null, customFormula: `液态水 ${wDef.formula}(l) ${ELECTROLYZER_WATER_LS}L/s → ${(ELECTROLYZER_WATER_LS * 1358.7).toFixed(0)}SL H₂ + ${(ELECTROLYZER_WATER_LS * 679.3).toFixed(0)}SL O₂`, customMeta: `触发条件：液态水通电电解（${formatPower(POWER_DEMAND.electrolyzer)}）· 严格 2:1 摩尔比`, customEq: CHEMICAL_REACTIONS.water_electrolysis.equation },
          { id: 'ec_h2_o2', category: 'electro', tagLabel: '⚡ 电化学槽 · 氢氧燃料电池', badgeText: `${ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.voltageV}V · +${ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.maxKW}kW`, badgeColor: '#38bdf8', time: 1.0, inputs: {}, output: null, customFormula: 'H₂ + O₂ + 硫酸/水 (+电极载体) → 纯水 H₂O(l) + 直流电', customMeta: ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.desc, customEq: ELECTROCHEM_SYSTEMS.h2_o2_fuel_cell.equation },
          { id: 'ec_dmfc', category: 'electro', tagLabel: '⚡ 电化学槽 · 直接甲醇燃料电池', badgeText: `${ELECTROCHEM_SYSTEMS.dmfc_methanol.voltageV}V · +${ELECTROCHEM_SYSTEMS.dmfc_methanol.maxKW}kW`, badgeColor: '#2dd4bf', time: 1.0, inputs: {}, output: null, customFormula: '液态甲醇 CH₃OH + O₂ + 硫酸/水 (+电极载体) → CO₂ + H₂O(l) + 直流电', customMeta: ELECTROCHEM_SYSTEMS.dmfc_methanol.desc, customEq: ELECTROCHEM_SYSTEMS.dmfc_methanol.equation },
          { id: 'ec_lead_acid', category: 'electro', tagLabel: '⚡ 电化学槽 · 可逆铅酸蓄电池', badgeText: `${ELECTROCHEM_SYSTEMS.lead_acid_battery.voltageV}V · +140/-120kW`, badgeColor: '#a3e635', time: 1.0, inputs: {}, output: null, customFormula: '负极 Pb + 正极 PbO₂ + 硫酸 ⇌ 硫酸铅 PbSO₄ + 水（自动调峰/强充/强放）', customMeta: ELECTROCHEM_SYSTEMS.lead_acid_battery.desc, customEq: ELECTROCHEM_SYSTEMS.lead_acid_battery.equation },
          { id: 'ec_fe_cu', category: 'electro', tagLabel: '⚡ 电化学槽 · 铁-铜伏打原电池', badgeText: `${ELECTROCHEM_SYSTEMS.fe_cu_voltaic.voltageV}V · +${ELECTROCHEM_SYSTEMS.fe_cu_voltaic.maxKW}kW`, badgeColor: '#fb923c', time: 1.0, inputs: {}, output: null, customFormula: '负极 Fe + 正极 Cu + 硫酸 → 氢气 H₂↑ + 直流电', customMeta: ELECTROCHEM_SYSTEMS.fe_cu_voltaic.desc, customEq: ELECTROCHEM_SYSTEMS.fe_cu_voltaic.equation },
          { id: 'iron_ore', category: 'mech', tagLabel: '⛏️ 自然资源 · 矿脉', time: MINER_TIME, inputs: {}, output: 'iron_ore', note: `条件：铁矿脉（常温固态 ${ITEMS.iron_ore.formula}）` },
          { id: 'copper_ore', category: 'mech', tagLabel: '⛏️ 自然资源 · 矿脉', time: MINER_TIME, inputs: {}, output: 'copper_ore', note: `条件：铜矿脉（常温固态 ${ITEMS.copper_ore.formula}）` },
          { id: 'coal', category: 'mech', tagLabel: '⛏️ 自然资源 · 矿脉', time: MINER_TIME, inputs: {}, output: 'coal', note: `条件：煤矿脉（常温固态碳 ${ITEMS.coal.formula}）` },
          { id: 'galena_ore', category: 'mech', tagLabel: '⛏️ 自然资源 · 矿脉', time: MINER_TIME, inputs: {}, output: 'galena_ore', note: `条件：方铅矿脉（常温固态硫化铅 ${ITEMS.galena_ore.formula}，氧化炼铅副产 SO₂）` },
          { id: 'fluid_water', category: 'mech', tagLabel: '💧 自然资源 · 水域', badgeText: `${wDef.defaultTemp}°C · ${PUMP_RATE_LS}L/s`, badgeColor: wDef.color, time: 1.0, inputs: {}, output: null, customFormula: `天然水域 → 液态${wDef.name} ${wDef.formula}(l)`, customMeta: `条件：水域采集 · 初始 ${wDef.defaultTemp}°C · ρ${wDef.density}g/cm³ · cp ${wDef.cp} J/(g·K)`, customEq: '自然液态水源（可汽化、冷凝、电解或作冷源）' },
          { id: 'fluid_o2', category: 'mech', tagLabel: '🌬️ 自然资源 · 大气', badgeText: `${o2Def.defaultTemp}°C · ${INTAKE_RATE_LS}SL/s`, badgeColor: o2Def.color, time: 1.0, inputs: {}, output: null, customFormula: `环境大气 → ${o2Def.name} ${o2Def.formula}(g)`, customMeta: `条件：任意空地进气 · 初始 ${o2Def.defaultTemp}°C · cp ${o2Def.cp} J/(g·K)`, customEq: '自然氧化剂气源（支持燃烧与氧化冶炼）' }
        );

        // 3. Mechanical assembly derived directly from ASSEMBLER_RECIPES
        for (const rec of Object.values(ASSEMBLER_RECIPES)) {
          list.push({
            id: rec.id,
            category: 'mech',
            tagLabel: '🔩 机械装配 · 加工合成',
            isMechCraft: true,
            time: rec.time,
            inputs: rec.inputs,
            output: rec.id,
            note: '条件：固态零件机械加工（继承原料热容与余温）'
          });
        }
        return list;
      }

      function itemChipHtml(itemKey, count = null) {
        const def = ITEMS[itemKey];
        if (!def) return itemKey;
        const sym = def.formula ? `<span style="color:#93a4c3;font-size:0.88em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">(${def.formula})</span>` : '';
        const suffix = count && count > 1 ? ` ×${count}` : '';
        return `<span style="white-space:nowrap;"><span class="item-dot" style="background:${def.color};"></span>${def.name}${sym}${suffix}</span>`;
      }

      function collectRawRequirements(itemKey, mult = 1, acc = {}) {
        const rec = getAllRecipes().find(r => r.output === itemKey);
        if (!rec || Object.keys(rec.inputs).length === 0) {
          acc[itemKey] = (acc[itemKey] || 0) + mult;
          return acc;
        }
        for (const [k, cnt] of Object.entries(rec.inputs)) {
          collectRawRequirements(k, mult * cnt, acc);
        }
        return acc;
      }

      function buildStepChainText(itemKey, visited = new Set()) {
        if (visited.has(itemKey)) return [];
        visited.add(itemKey);
        const rec = getAllRecipes().find(r => r.output === itemKey);
        if (!rec) return [];
        const steps = [];
        for (const dep of Object.keys(rec.inputs)) {
          steps.push(...buildStepChainText(dep, visited));
        }
        const inKeys = Object.keys(rec.inputs);
        const lhs = inKeys.length
          ? inKeys.map(k => itemChipHtml(k, rec.inputs[k])).join(' + ')
          : `<span style="color:#93a4c3;">${rec.note}</span>`;
        steps.push(`${lhs} → ${itemChipHtml(rec.output)} <span style="color:#93a4c3;">(${rec.tagLabel || ''})</span>`);
        return steps;
      }

      function renderGoalsTab() {
        const { stage: st, doneCount, pct } = getStageSummary();
        const hero = document.getElementById('goalHero');
        const branchHtml = st.goals.map(g => {
          const done = isGoalComplete(g);
          const gPct = Math.min(100, Math.round((getGoalProgressValue(g) / Math.max(1, g.target)) * 100));
          const typeTag = g.kind.startsWith('steady') ? '⚡ 稳态' : g.kind.startsWith('fluid') ? '🧪 流体直输' : g.kind === 'entity_match' ? '⚙️ 物性条件' : '📦 交付';
          return `
            <div style="padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.75);border:1px solid ${done ? 'rgba(52,211,153,0.5)' : '#263552'};margin-top:6px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;">
                <span style="font-weight:700;color:${done ? '#34d399' : '#e2e8f0'};">${done ? '✓ ' : ''}${g.label}</span>
                <span style="font-size:11px;color:#93a4c3;flex-shrink:0;">${typeTag} · <strong style="color:${done ? '#34d399' : '#38bdf8'};">${formatGoalProgressText(g)}</strong></span>
              </div>
              <div class="progress-track" style="height:4px;margin-top:5px;">
                <div class="progress-fill" style="width:${gPct}%;background:${done ? '#34d399' : ''};"></div>
              </div>
            </div>
          `;
        }).join('');

        hero.innerHTML = `
          <div class="goal-hero-top">
            <div>
              <span class="order-badge">${st.isEndless ? `无尽扩展` : `阶段 ${st.num}/${MAIN_STAGES.length} · ${st.title}`}</span>
              <div style="font-size:13px;font-weight:700;color:#cbd5e1;margin-top:4px;">
                ${st.subtitle}（完成 ${doneCount}/${st.reqCount} 项即可晋级）
              </div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:11px;color:#93a4c3;">阶段奖励</div>
              <div style="font-size:15px;font-weight:800;color:#fbbf24;">+$${st.reward}</div>
            </div>
          </div>
          <div class="progress-track" style="height:6px;margin-bottom:4px;">
            <div class="progress-fill" style="width:${pct}%;"></div>
          </div>
          ${branchHtml}
        `;

        const listEl = document.getElementById('goalList');
        const rows = MAIN_STAGES.map((ms, idx) => {
          const isDone = idx < stageIndex;
          const isCur = idx === stageIndex;
          const cls = isDone ? 'done' : isCur ? 'current' : '';
          const status = isDone ? '✓ 已通关' : isCur ? '进行中' : '待解锁';
          return `
            <div class="goal-row ${cls}">
              <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                <span style="font-weight:800;color:${isCur ? '#38bdf8' : '#93a4c3'};">阶段 ${ms.num}</span>
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;">${ms.title}</span>
                <span style="font-size:11px;color:#93a4c3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">· ${ms.subtitle}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                <span style="color:#fbbf24;font-weight:700;">+$${ms.reward}</span>
                <span style="font-size:11px;color:${isDone ? '#34d399' : isCur ? '#38bdf8' : '#93a4c3'};">${status}</span>
              </div>
            </div>
          `;
        });
        listEl.innerHTML = rows.join('');

        // Render active engineering perks
        const perkSec = document.getElementById('activePerksSection');
        const perkRow = document.getElementById('activePerksRow');
        if (perkSec && perkRow) {
          if (activePerks.length > 0) {
            perkSec.style.display = 'block';
            perkRow.innerHTML = activePerks.map(pid => {
              const p = ENG_PERKS.find(x => x.id === pid);
              return p ? `<span class="perk-chip" title="${p.desc}">${p.icon} ${p.name}</span>` : '';
            }).join('');
          } else {
            perkSec.style.display = 'none';
          }
        }

        // Render Free Contract Board after Stage 5
        const ctSec = document.getElementById('freeContractSection');
        const ctGrid = document.getElementById('freeContractGrid');
        if (ctSec && ctGrid) {
          if (stageIndex >= MAIN_STAGES.length) {
            ensureFreeContracts();
            ctSec.style.display = 'block';
            ctGrid.innerHTML = '';
            freeContracts.forEach((ct, idx) => {
              const isAct = idx === selectedContractIdx;
              const rew = Math.round((ct.reward || 800) * (hasPerk('trade_protocol') ? 1.35 : 1.0));
              const card = document.createElement('div');
              card.className = 'contract-card' + (isAct ? ' active' : '');
              card.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;">
                  <span style="font-weight:800;color:${isAct ? '#38bdf8' : '#93a4c3'};">${isAct ? '🎯 追踪中' : '点击接取'}</span>
                  <span style="font-weight:800;color:#fbbf24;">+$${rew}</span>
                </div>
                <div style="font-size:12px;font-weight:700;color:#e2e8f0;">${ct.label}</div>
                <div style="font-size:11px;color:#94a3b8;">目标：${ct.target}${ct.unit || ''}</div>
              `;
              card.addEventListener('click', () => {
                if (selectedContractIdx !== idx) {
                  selectedContractIdx = idx;
                  stageProg = {};
                  sfxRotate();
                  saveGame();
                  updateHUD();
                  renderGoalsTab();
                }
              });
              ctGrid.appendChild(card);
            });
          } else {
            ctSec.style.display = 'none';
          }
        }
      }

      function renderRecipesTab() {
        const all = getAllRecipes();
        const q = recipeQuery.trim().toLowerCase();
        const filtered = all.filter(r => {
          if (recipeFilter !== 'all' && r.category !== recipeFilter) return false;
          if (!q) return true;
          if (r.customFormula) {
            return `${r.customFormula} ${r.customMeta || ''} ${r.customEq || ''} ${r.tagLabel || ''}`.toLowerCase().includes(q);
          }
          const outName = ITEMS[r.output].name.toLowerCase();
          const inNames = Object.keys(r.inputs).map(k => ITEMS[k].name.toLowerCase()).join(' ');
          const outFormula = (ITEMS[r.output].formula || '').toLowerCase();
          return outName.includes(q) || inNames.includes(q) || outFormula.includes(q) || (r.tagLabel || '').toLowerCase().includes(q) || (r.note || '').toLowerCase().includes(q);
        });

        const listEl = document.getElementById('dynamicRecipeList');
        if (filtered.length === 0) {
          listEl.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:18px 0;">未找到匹配的物理或化学规则</div>`;
          return;
        }

        listEl.innerHTML = filtered.map(r => {
          const isExp = expandedRecipeId === r.id;
          if (r.customFormula) {
            const detailHtml = isExp ? `
              <div class="recipe-chain">
                <div class="chain-row"><span class="chain-label">触发条件:</span><span>${r.customMeta}</span></div>
                <div class="chain-row"><span class="chain-label">规律方程:</span><span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#e0f2fe;">${r.customEq}</span></div>
              </div>
            ` : '';
            return `
              <div class="recipe-card ${isExp ? 'expanded' : ''}" data-rid="${r.id}">
                <div class="recipe-card-top">
                  <div class="recipe-left">
                    <div class="recipe-meta-row">
                      <span class="machine-tag">${r.tagLabel}</span>
                      <span>⏱ ${r.time}s</span>
                      <span>${isExp ? '▾ 收起' : '▸ 详情'}</span>
                    </div>
                    <div class="recipe-formula">${r.customFormula}</div>
                  </div>
                  <div class="recipe-val" style="color:${r.badgeColor || '#38bdf8'};font-size:11px;white-space:nowrap;">${r.badgeText || '规则'}</div>
                </div>
                ${detailHtml}
              </div>
            `;
          }
          const outDef = ITEMS[r.output];
          const inKeys = Object.keys(r.inputs);
          const gasInSuffix = r.gasNeed ? ' + ' + Object.entries(r.gasNeed).map(([gk, gv]) => `<span style="color:#a78bfa;">${FLUIDS[gk].formula} ${gv}SL</span>`).join(' + ') : '';
          const gasOutSuffix = r.gasProd ? ' + ' + Object.entries(r.gasProd).map(([gk, gv]) => `<span style="color:#94a3b8;">${FLUIDS[gk].formula} ${gv}SL</span>`).join(' + ') : '';
          const formula = inKeys.length
            ? `${inKeys.map(k => itemChipHtml(k, r.inputs[k])).join(' + ')}${gasInSuffix} → ${itemChipHtml(r.output)}${gasOutSuffix}`
            : `<span style="color:#93a4c3;">${r.note}</span> → ${itemChipHtml(r.output)}`;

          let detailHtml = '';
          if (isExp) {
            const steps = buildStepChainText(r.output);
            const raws = collectRawRequirements(r.output);
            const rawTotalG = Object.entries(raws).reduce((sum, [k, v]) => sum + v * ((ITEMS[k] && ITEMS[k].massG) || 0), 0);
            const inTotalG = Object.entries(r.inputs).reduce((sum, [k, v]) => sum + v * ((ITEMS[k] && ITEMS[k].massG) || 0), 0);
            const rawStr = Object.entries(raws).map(([k, v]) => itemChipHtml(k, v)).join(' + ');
            const usedIn = all.filter(other => other.inputs[r.output]).map(other => itemChipHtml(other.output));
            const yieldText = inTotalG > 0
              ? `投入 ${formatMass(inTotalG)} → 产出 ${formatMass(outDef.massG)}（收率 ${Math.round((outDef.massG / inTotalG) * 100)}%）`
              : `单次产出 ${formatMass(outDef.massG)}`;
            detailHtml = `
              <div class="recipe-chain">
                <div class="chain-row"><span class="chain-label">物性参数:</span><span>质量 ${formatMass(outDef.massG)} · 体积 ${formatVolume(getItemVolumeCm3(r.output))} · 密度 ${outDef.density} g/cm³</span></div>
                ${(() => { const rx = getReactionByOutput(r.output); return rx ? `<div class="chain-row"><span class="chain-label">反应方程:</span><span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#e0f2fe;">${rx.equation} <span style="color:#fbbf24;">(${rx.condition})</span></span></div>` : ''; })()}
                <div class="chain-row"><span class="chain-label">热学属性:</span><span>${outDef.sublimes ? `常压升华 ${outDef.sublimeC}°C` : outDef.decompC ? `高温热分解 ~${outDef.decompC}°C` : `熔点 ${outDef.meltC}°C · 沸点 ${outDef.boilC}°C`} · cp ${outDef.cp || 0.5} J/(g·K) · ${r.isThermal ? '出产温度随反应腔实时温度变化' : r.isMechCraft ? '继承入料余温 + 加工温升' : '常温 25°C (固态)'}</span></div>
                <div class="chain-row"><span class="chain-label">质量核算:</span><span>${yieldText}</span></div>
                <div class="chain-row"><span class="chain-label">原矿总计:</span><span>${rawStr} <span style="color:#34d399;">(共 ${formatMass(rawTotalG)})</span></span></div>
                <div class="chain-row"><span class="chain-label">生产步骤:</span><div style="display:flex;flex-direction:column;gap:3px;">${steps.map((st, idx) => `<div>${idx + 1}. ${st}</div>`).join('')}</div></div>
                <div class="chain-row"><span class="chain-label">后续用途:</span><span>${usedIn.length ? usedIn.join('、') : '终极产物（直接出售）'}</span></div>
              </div>
            `;
          }

          return `
            <div class="recipe-card ${isExp ? 'expanded' : ''}" data-rid="${r.id}">
              <div class="recipe-card-top">
                <div class="recipe-left">
                  <div class="recipe-meta-row">
                    <span class="machine-tag">${r.tagLabel}</span>
                    <span>⏱ ${r.time}s</span>
                    <span style="color:#34d399;font-weight:700;">⚖️ ${formatMass(outDef.massG)}</span>
                    <span style="color:#a78bfa;font-weight:700;">🧊 ${formatVolume(getItemVolumeCm3(r.output))}</span>
                    <span>ρ${outDef.density}</span>
                    <span>${isExp ? '▾ 收起' : '▸ 合成链'}</span>
                  </div>
                  <div class="recipe-formula">${formula}</div>
                </div>
                <div class="recipe-val">$${outDef.value}</div>
              </div>
              ${detailHtml}
            </div>
          `;
        }).join('');

        listEl.querySelectorAll('.recipe-card').forEach(card => {
          card.addEventListener('click', () => {
            const id = card.dataset.rid;
            expandedRecipeId = expandedRecipeId === id ? null : id;
            renderRecipesTab();
          });
        });
      }

      let guideFilter = 'all';
      let guideQuery = '';
      let expandedGuideId = null;

      let activeGuideBp = null;
      let activeGuideBpSel = -1;

      function renderBlueprintContainer(bp) {
        if (!bp || !bp.tiles) return '';
        return `
          <div class="bp-box" id="guideBpBox">
            <div class="bp-head">
              <span>📐 推荐结构 · ${bp.title}</span>
              <span style="color:#64748b;font-weight:600;font-size:10px;">点击建筑查看名称与状态</span>
            </div>
            <canvas class="bp-canvas" id="guideBpCanvas"></canvas>
            <div class="bp-inspect" id="guideBpInspect">
              <span style="color:#93a4c3;">👆 点击上方地图示例中的任意建筑，查看建筑名称与推荐配置状态</span>
            </div>
            <div class="bp-cap">${bp.caption}</div>
          </div>
        `;
      }

      function drawMiniMapBlueprint(canvas, bp, selIdx = -1) {
        if (!canvas || !bp) return;
        const cols = bp.cols || 5;
        const rows = bp.rows || 2;
        const rect = canvas.getBoundingClientRect();
        const cssW = Math.max(260, Math.round(rect.width || 340));
        const pad = 12;
        const ts = Math.max(36, Math.min(52, Math.floor((cssW - pad * 2) / cols)));
        const cssH = rows * ts + pad * 2;
        const offX = Math.floor((cssW - cols * ts) / 2);
        const offY = pad;
        canvas.style.height = cssH + 'px';
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
        }
        canvas._bpLayout = { offX, offY, ts, cols, rows };

        const c = canvas.getContext('2d');
        c.save();
        c.scale(dpr, dpr);
        c.clearRect(0, 0, cssW, cssH);

        const rRect = (x, y, w, h, r) => {
          c.beginPath();
          if (c.roundRect) c.roundRect(x, y, w, h, r);
          else c.rect(x, y, w, h);
        };
        const miniArrow = (ax, ay, dir, sz, col) => {
          const ang = (dir - 1) * Math.PI / 2;
          c.save(); c.translate(ax, ay); c.rotate(ang);
          c.fillStyle = col;
          c.beginPath(); c.moveTo(sz, 0); c.lineTo(-sz * 0.7, -sz * 0.7); c.lineTo(-sz * 0.7, sz * 0.7); c.closePath(); c.fill();
          c.restore();
        };

        // 1. Real map grid tiles
        for (let r = 0; r < rows; r++) {
          for (let col = 0; col < cols; col++) {
            const px = offX + col * ts, py = offY + r * ts;
            c.fillStyle = (r + col) % 2 === 0 ? '#111927' : '#141d2e';
            c.fillRect(px, py, ts, ts);
            c.strokeStyle = 'rgba(51, 65, 85, 0.35)';
            c.lineWidth = 1;
            c.strokeRect(px + 0.5, py + 0.5, ts - 1, ts - 1);
          }
        }

        // 2. Real terrain tiles (water, iron_ore, copper_ore, coal)
        for (const tr of (bp.terrains || [])) {
          const px = offX + tr.c * ts, py = offY + tr.r * ts;
          if (tr.kind === 'water') {
            c.fillStyle = '#0c4a6e';
            c.fillRect(px, py, ts, ts);
            c.strokeStyle = 'rgba(56,189,248,0.45)'; c.lineWidth = 1.2;
            c.beginPath(); c.arc(px + ts * 0.5, py + ts * 0.55, ts * 0.22, Math.PI * 0.15, Math.PI * 0.85); c.stroke();
          } else {
            const colMap = { iron_ore: '#60a5fa', copper_ore: '#f97316', coal: '#64748b', galena_ore: '#a78bfa' };
            c.fillStyle = tr.kind === 'copper_ore' ? 'rgba(124,45,18,0.42)' : tr.kind === 'iron_ore' ? 'rgba(30,58,138,0.35)' : 'rgba(30,41,59,0.55)';
            c.fillRect(px, py, ts, ts);
            c.fillStyle = colMap[tr.kind] || '#94a3b8';
            for (const [ox, oy] of [[0.32, 0.34], [0.66, 0.36], [0.49, 0.66]]) {
              c.beginPath();
              c.moveTo(px + ts * ox, py + ts * (oy - 0.11));
              c.lineTo(px + ts * (ox + 0.11), py + ts * oy);
              c.lineTo(px + ts * ox, py + ts * (oy + 0.11));
              c.lineTo(px + ts * (ox - 0.11), py + ts * oy);
              c.closePath(); c.fill();
            }
          }
        }

        // Lookup grid for auto-connecting pipes & seamless extensions
        const tileAt = (cc, rr) => (bp.tiles || []).find(t => t.c === cc && t.r === rr);
        const isFluidLike = (t, tier) => {
          if (!t) return false;
          if (t.type === 'bridge') return true;
          if (tier === 'high') return ['hp_pipe', 'hp_tank', 'tank_ext', 'compressor', 'regulator', 'turbine', 'hydro_turbine', 'furnace', 'smelter', 'chamber_ext'].includes(t.type);
          return ['pipe', 'valve', 'tank', 'tank_ext', 'pump', 'intake', 'furnace', 'smelter', 'chamber_ext', 'electrolyzer', 'gas_sep', 'steam_trap', 'vent', 'turbine', 'hydro_turbine', 'compressor', 'regulator'].includes(t.type);
        };

        // 3. Draw wireless power wires (if any)
        for (const w of (bp.wires || [])) {
          c.save();
          c.setLineDash([4, 3]);
          c.strokeStyle = 'rgba(250, 204, 21, 0.72)';
          c.lineWidth = 1.6;
          c.beginPath();
          c.moveTo(offX + (w.x1 + 0.5) * ts, offY + (w.y1 + 0.5) * ts);
          c.lineTo(offX + (w.x2 + 0.5) * ts, offY + (w.y2 + 0.5) * ts);
          c.stroke();
          c.restore();
        }

        // 4. Draw each building in authentic in-game map style
        (bp.tiles || []).forEach((t, idx) => {
          const px = offX + t.c * ts, py = offY + t.r * ts;
          const cx = px + ts / 2, cy = py + ts / 2;
          const d = t.dir ?? 1;

          if (t.type === 'belt') {
            const bw = ts * 0.56;
            c.fillStyle = '#1e293b';
            c.strokeStyle = '#64748b';
            c.lineWidth = 1.6;
            if (d === 1 || d === 3) {
              c.fillRect(px, cy - bw / 2, ts, bw);
              c.beginPath(); c.moveTo(px, cy - bw / 2); c.lineTo(px + ts, cy - bw / 2); c.moveTo(px, cy + bw / 2); c.lineTo(px + ts, cy + bw / 2); c.stroke();
            } else {
              c.fillRect(cx - bw / 2, py, bw, ts);
              c.beginPath(); c.moveTo(cx - bw / 2, py); c.lineTo(cx - bw / 2, py + ts); c.moveTo(cx + bw / 2, py); c.lineTo(cx + bw / 2, py + ts); c.stroke();
            }
            // Cyan directional chevrons
            const ang = (d - 1) * Math.PI / 2;
            c.save(); c.translate(cx, cy); c.rotate(ang);
            c.strokeStyle = '#38bdf8'; c.lineWidth = 1.8; c.lineCap = 'round';
            for (const ox of [-ts * 0.16, ts * 0.16]) {
              c.beginPath(); c.moveTo(ox - 4, -5); c.lineTo(ox + 2, 0); c.lineTo(ox - 4, 5); c.stroke();
            }
            c.restore();
            if (t.itemColor) {
              c.fillStyle = t.itemColor;
              c.beginPath(); c.arc(cx, cy, ts * 0.14, 0, Math.PI * 2); c.fill();
              c.strokeStyle = '#e2e8f0'; c.lineWidth = 1; c.stroke();
            }
          } else if (t.type === 'pipe' || t.type === 'hp_pipe' || t.type === 'valve') {
            const isHP = t.type === 'hp_pipe';
            const tier = isHP ? 'high' : 'low';
            const pw = ts * 0.34;
            const rimCol = isHP ? '#f59e0b' : '#38bdf8';
            const fillCol = t.fluidColor || (isHP ? '#fbbf24' : '#38bdf8');
            c.lineCap = 'round';
            let anyConn = false;
            for (let dd = 0; dd < 4; dd++) {
              const nb = tileAt(t.c + DX[dd], t.r + DY[dd]);
              if (isFluidLike(nb, tier)) {
                anyConn = true;
                c.strokeStyle = rimCol; c.lineWidth = pw;
                c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + DX[dd] * ts * 0.5, cy + DY[dd] * ts * 0.5); c.stroke();
                c.strokeStyle = fillCol; c.lineWidth = pw * 0.58;
                c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + DX[dd] * ts * 0.5, cy + DY[dd] * ts * 0.5); c.stroke();
              }
            }
            if (!anyConn) {
              c.fillStyle = rimCol; c.beginPath(); c.arc(cx, cy, pw * 0.5, 0, Math.PI * 2); c.fill();
            }
            if (t.type === 'valve') {
              c.fillStyle = '#0f172a'; c.beginPath(); c.arc(cx, cy, ts * 0.24, 0, Math.PI * 2); c.fill();
              c.strokeStyle = '#34d399'; c.lineWidth = 2; c.stroke();
              miniArrow(cx + DX[d] * ts * 0.14, cy + DY[d] * ts * 0.14, d, 4.5, '#34d399');
            }
          } else if (t.type === 'hub') {
            rRect(px + 2, py + 2, ts - 4, ts - 4, 7);
            c.fillStyle = '#1e293b'; c.fill();
            c.strokeStyle = '#38bdf8'; c.lineWidth = 2; c.stroke();
            c.fillStyle = '#f8fafc'; c.font = '700 9px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
            c.fillText('交易', cx, cy - 5);
            c.fillStyle = '#fbbf24'; c.font = '800 8px sans-serif';
            c.fillText('HUB', cx, cy + 7);
          } else if (t.type === 'miner' || t.type === 'pump' || t.type === 'intake') {
            c.drawImage(getBuildingSprite(t.type), px, py, ts, ts);
            if (t.type === 'intake') {
              c.save(); c.translate(cx, cy); c.fillStyle = '#67e8f9';
              for (let k = 0; k < 3; k++) {
                c.save(); c.rotate((k * Math.PI * 2) / 3);
                c.beginPath(); c.ellipse(0, -ts * 0.135, ts * 0.055, ts * 0.125, 0.25, 0, Math.PI * 2); c.fill();
                c.restore();
              }
              c.fillStyle = '#cffafe'; c.beginPath(); c.arc(0, 0, ts * 0.075, 0, Math.PI * 2); c.fill();
              c.restore();
            }
            miniArrow(cx + DX[d] * ts * 0.34, cy + DY[d] * ts * 0.34, d, 5, '#fbbf24');
          } else if (t.type === 'furnace' || t.type === 'smelter') {
            c.drawImage(getBuildingSprite(t.type), px, py, ts, ts);
            if (t.type === 'furnace') {
              c.fillStyle = '#fff7ed'; c.font = '800 10px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
              c.fillText('火', cx, cy + 0.5);
            }
            if (typeof t.sOut === 'number') miniArrow(cx + DX[t.sOut] * ts * 0.34, cy + DY[t.sOut] * ts * 0.34, t.sOut, 4.5, '#fbbf24');
            if (typeof t.gOut === 'number') miniArrow(cx + DX[t.gOut] * ts * 0.34, cy + DY[t.gOut] * ts * 0.34, t.gOut, 4.5, '#a78bfa');
          } else if (t.type === 'chamber_ext' || t.type === 'tank_ext') {
            const isT = t.type === 'tank_ext';
            const roleCol = t.modRole === 'insulate' ? '#fbbf24' : (t.modRole === 'catalyst' || t.modRole === 'stir') ? '#c084fc' : '#38bdf8';
            rRect(px + 2, py + 2, ts - 4, ts - 4, 7);
            c.fillStyle = isT ? '#182438' : '#1e1b2e'; c.fill();
            c.strokeStyle = roleCol; c.lineWidth = 1.8; c.stroke();
            const txt = isT ? (t.modRole === 'insulate' ? '承压' : t.modRole === 'stir' ? '搅拌' : '扩罐') : (t.modRole === 'insulate' ? '保温' : t.modRole === 'catalyst' ? '催化' : '扩腔');
            c.fillStyle = roleCol; c.font = '800 9.5px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
            c.fillText(txt, cx, cy);
            if (typeof t.sOut === 'number') miniArrow(cx + DX[t.sOut] * ts * 0.36, cy + DY[t.sOut] * ts * 0.36, t.sOut, 4.2, '#fbbf24');
            if (typeof t.gOut === 'number') miniArrow(cx + DX[t.gOut] * ts * 0.36, cy + DY[t.gOut] * ts * 0.36, t.gOut, 4.2, '#a78bfa');
          } else if (t.type === 'tank' || t.type === 'hp_tank') {
            const isHP = t.type === 'hp_tank';
            rRect(px + 2, py + 2, ts - 4, ts - 4, 7);
            c.fillStyle = isHP ? '#292012' : '#1e293b'; c.fill();
            c.strokeStyle = isHP ? '#f59e0b' : '#38bdf8'; c.lineWidth = 2; c.stroke();
            rRect(px + 6, py + 6, ts - 12, ts - 12, 4);
            c.fillStyle = '#0b1220'; c.fill();
            c.fillStyle = t.fluidColor || (isHP ? 'rgba(245,158,11,0.55)' : 'rgba(56,189,248,0.65)');
            c.fillRect(px + 6, py + ts * 0.5, ts - 12, ts * 0.5 - 6);
            if (isHP) {
              c.fillStyle = '#fbbf24'; c.font = '800 9px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
              c.fillText('HP', cx, cy);
            }
            if (t.topPortMask) {
              for (let dd = 0; dd < 4; dd++) {
                if (t.topPortMask & (1 << dd)) {
                  c.fillStyle = '#38bdf8'; c.beginPath(); c.arc(cx + DX[dd] * ts * 0.42, cy + DY[dd] * ts * 0.42, 2.5, 0, Math.PI * 2); c.fill();
                }
              }
            }
          } else if (t.type === 'turbine' || t.type === 'hydro_turbine') {
            const isH = t.type === 'hydro_turbine';
            c.drawImage(getBuildingSprite(t.type), px, py, ts, ts);
            c.strokeStyle = isH ? '#7dd3fc' : '#6ee7b7'; c.lineWidth = 2;
            c.beginPath(); c.moveTo(cx - 8, cy); c.lineTo(cx + 8, cy); c.moveTo(cx, cy - 8); c.lineTo(cx, cy + 8); c.stroke();
            miniArrow(cx + DX[d] * ts * 0.34, cy + DY[d] * ts * 0.34, d, 4.5, '#38bdf8');
          } else if (t.type === 'bridge') {
            rRect(px + 2, py + 2, ts - 4, ts - 4, 6);
            c.fillStyle = '#131d2f'; c.fill(); c.strokeStyle = '#475569'; c.lineWidth = 1.4; c.stroke();
            const hH = ts * 0.28, vW = ts * 0.34;
            c.fillStyle = 'rgba(245,158,11,0.35)'; c.fillRect(px + 2, cy - hH / 2, ts - 4, hH);
            c.strokeStyle = '#f59e0b'; c.lineWidth = 1.8; c.strokeRect(px + 2, cy - hH / 2, ts - 4, hH);
            c.fillStyle = '#0f172a'; c.fillRect(cx - vW / 2 - 1, py + 2, vW + 2, ts - 4);
            c.strokeStyle = '#60a5fa'; c.lineWidth = 1.8; c.strokeRect(cx - vW / 2, py + 2, vW, ts - 4);
          } else if (t.type === 'cell') {
            rRect(px + 2, py + 2, ts - 4, ts - 4, 7);
            c.fillStyle = '#0f241f'; c.fill();
            c.strokeStyle = '#a3e635'; c.lineWidth = 1.8; c.stroke();
            c.fillStyle = 'rgba(163,230,53,0.22)';
            c.fillRect(px + 5, py + ts * 0.52, ts - 10, ts * 0.34);
            // Electrodes (- left, + right)
            c.fillStyle = '#94a3b8'; c.fillRect(px + 8, py + 7, 4, ts * 0.44);
            c.fillStyle = '#fb923c'; c.fillRect(px + ts - 12, py + 7, 4, ts * 0.44);
            c.fillStyle = '#ecfccb'; c.font = '800 9.5px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
            c.fillText('电槽', cx, cy + ts * 0.16);
            miniArrow(cx + DX[d] * ts * 0.36, cy + DY[d] * ts * 0.36, d, 4.5, '#38bdf8');
          } else if (t.type === 'solar') {
            c.drawImage(getBuildingSprite('solar'), px, py, ts, ts);
          } else if (t.type === 'terminal' || t.type === 'relay') {
            c.drawImage(getBuildingSprite(t.type), px, py, ts, ts);
            c.fillStyle = t.type === 'terminal' ? '#facc15' : '#38bdf8';
            c.font = '800 13px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
            c.fillText(t.type === 'terminal' ? '⚡' : '📡', cx, cy + 1);
          } else {
            // Generic authentic tile (assembler, splitter, merger, storage, compressor, regulator, gas_sep, electrolyzer, heat_exchanger, steam_trap, vent)
            const styles = {
              assembler: { bg: '#1e293b', bd: '#38bdf8', ch: '装', col: '#e0f2fe' },
              splitter: { bg: '#312e81', bd: '#818cf8', ch: '分', col: '#e0e7ff' },
              merger: { bg: '#312e81', bd: '#818cf8', ch: '合', col: '#e0e7ff' },
              storage: { bg: '#1e293b', bd: '#94a3b8', ch: '箱', col: '#e2e8f0' },
              compressor: { bg: '#292012', bd: '#f59e0b', ch: '压', col: '#fde68a' },
              regulator: { bg: '#0f2922', bd: '#34d399', ch: '减', col: '#a7f3d0' },
              gas_sep: { bg: '#2e1065', bd: '#a78bfa', ch: '离', col: '#e9d5ff' },
              electrolyzer: { bg: '#172554', bd: '#c084fc', ch: '电', col: '#f3e8ff' },
              heat_pipe: { bg: '#3b150c', bd: '#f97316', ch: '导', col: '#fdba74' },
            heat_exchanger: { bg: '#2c1810', bd: '#fb923c', ch: '热', col: '#fed7aa' },
              steam_trap: { bg: '#0f2937', bd: '#38bdf8', ch: '疏', col: '#bae6fd' },
              vent: { bg: '#1e293b', bd: '#94a3b8', ch: '排', col: '#cbd5e1' }
            };
            const st = styles[t.type] || { bg: '#1e293b', bd: '#64748b', ch: '?', col: '#e2e8f0' };
            rRect(px + 3, py + 3, ts - 6, ts - 6, 7);
            c.fillStyle = st.bg; c.fill(); c.strokeStyle = st.bd; c.lineWidth = 1.8; c.stroke();
            c.fillStyle = st.col; c.font = '800 10.5px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
            c.fillText(st.ch, cx, cy);
            if (typeof t.dir === 'number' && !['storage', 'heat_exchanger', 'vent'].includes(t.type)) {
              miniArrow(cx + DX[d] * ts * 0.34, cy + DY[d] * ts * 0.34, d, 4.5, '#fbbf24');
            }
          }

          // Selection highlight ring
          if (idx === selIdx) {
            rRect(px + 1, py + 1, ts - 2, ts - 2, 7);
            c.strokeStyle = '#38bdf8';
            c.lineWidth = 2.6;
            c.stroke();
          }
        });
        c.restore();
      }

      function bindGuideBlueprintCanvas(bp) {
        activeGuideBp = bp;
        activeGuideBpSel = -1;
        const box = document.getElementById('guideBpBox');
        const canvas = document.getElementById('guideBpCanvas');
        const inspect = document.getElementById('guideBpInspect');
        if (!box || !canvas || !bp) return;
        box.addEventListener('click', (e) => e.stopPropagation());
        requestAnimationFrame(() => drawMiniMapBlueprint(canvas, bp, -1));
        canvas.addEventListener('click', (e) => {
          e.stopPropagation();
          const lay = canvas._bpLayout;
          if (!lay) return;
          const rect = canvas.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const col = Math.floor((mx - lay.offX) / lay.ts);
          const row = Math.floor((my - lay.offY) / lay.ts);
          const idx = (bp.tiles || []).findIndex(t => t.c === col && t.r === row);
          if (idx < 0) return;
          activeGuideBpSel = idx;
          sfxRotate();
          drawMiniMapBlueprint(canvas, bp, idx);
          const tile = bp.tiles[idx];
          if (inspect) {
            inspect.innerHTML = `<span class="bp-inspect-name">${tile.name}</span>` +
              (tile.state ? `<span class="bp-inspect-state">${tile.state}</span>` : `<span style="color:#93a4c3;font-size:10.5px;">标准默认状态</span>`);
          }
        });
      }

      function getGuideBuildings() {
        const BP = {
          mine_deliver: {
            title: '采矿直运交付', cols: 5, rows: 1,
            terrains: [{ c: 0, r: 0, kind: 'iron_ore' }],
            tiles: [
              { c: 0, r: 0, type: 'miner', dir: 1, name: '⛏️ 采矿机', state: '置于矿脉上 · 出口→右' },
              { c: 1, r: 0, type: 'belt', dir: 1, name: '➡️ 传送带', itemColor: '#60a5fa', state: '方向→右 · 运送铁矿石' },
              { c: 2, r: 0, type: 'storage', name: '📦 缓存箱', state: '左入 / 右出（可选缓冲）' },
              { c: 3, r: 0, type: 'belt', dir: 1, name: '➡️ 传送带', itemColor: '#60a5fa', state: '方向→右' },
              { c: 4, r: 0, type: 'hub', name: '🏛️ 交易中心 (HUB)', state: '自动收购货物并完成订单' }
            ],
            caption: '采矿机放于矿脉并保持在无线输电端覆盖范围内，用传送带直接连入交易中心即可稳定赚取启动资金。'
          },
          furnace_steam: {
            title: '火炉高压蒸汽发电（朗肯循环）', cols: 5, rows: 2,
            terrains: [{ c: 0, r: 0, kind: 'coal' }, { c: 1, r: 1, kind: 'water' }],
            tiles: [
              { c: 0, r: 0, type: 'miner', dir: 1, name: '⛏️ 采矿机', state: '开采煤炭 · 出口→右' },
              { c: 1, r: 0, type: 'furnace', dir: 1, name: '🧱 火炉', state: '燃煤点火:开 · 背压:15bar · 下入水/左入煤' },
              { c: 2, r: 0, type: 'chamber_ext', modRole: 'insulate', gOut: 1, name: '🧩 扩展腔体模块', state: '保温增压区 · 流出→右（仅H₂O(g)）' },
              { c: 3, r: 0, type: 'turbine', dir: 1, name: '🌀 气轮发电机', state: '入口←左 · 15bar高压蒸汽发电' },
              { c: 4, r: 0, type: 'turbine', dir: 1, name: '🌀 气轮发电机', state: '串联二级膨胀 · 吃尽余热' },
              { c: 1, r: 1, type: 'pump', dir: 0, name: '💧 液体泵', state: '置于水域 · 出口↑上供水' }
            ],
            caption: '火炉无需通电即可燃煤烧水；拼接「保温增压」并将背压设为 15bar，可直接串联多台气轮发电机稳定发电。'
          },
          copper_ext: {
            title: '黄铜矿冶炼 + 扩腔分口', cols: 4, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'intake', dir: 1, name: '🌬️ 鼓风机', state: '鼓入空气 O₂ · 出口→右' },
              { c: 1, r: 0, type: 'smelter', sOut: 2, name: '🔥 电热反应腔', state: '温控 750°C · 固出↓下（仅铜锭）' },
              { c: 2, r: 0, type: 'chamber_ext', modRole: 'port', sOut: 2, gOut: 1, name: '🧩 扩展腔体模块', state: '接口扩容区 · 固出↓下（仅FeO）· 流出→右' },
              { c: 3, r: 0, type: 'vent', name: '💨 排气口', state: '排出反应废气 SO₂（或接储罐收集）' },
              { c: 1, r: 1, type: 'belt', dir: 2, itemColor: '#f59e0b', name: '➡️ 传送带', state: '运出 铜锭(Cu)' },
              { c: 2, r: 1, type: 'belt', dir: 2, itemColor: '#64748b', name: '➡️ 传送带', state: '运出 氧化亚铁(FeO) 去还原炼铁' }
            ],
            caption: '炼铜同时产出铜锭、FeO 与 SO₂，需拼 1 格扩展腔体提供第 2 个固出口，并按反应式产物分别筛选导出。'
          },
          iron_co: {
            title: '限氧制 CO + 还原炼铁', cols: 5, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'intake', dir: 1, name: '🌬️ 鼓风机', state: '鼓入空气 O₂' },
              { c: 1, r: 0, type: 'valve', dir: 1, fluidColor: '#22d3ee', name: '🎛️ 管道阀', state: '开启 · 开度 25%（限氧关键）' },
              { c: 2, r: 0, type: 'furnace', gOut: 1, name: '🧱 火炉（造气腔）', state: '燃煤+限氧 → 稳定制取 CO' },
              { c: 3, r: 0, type: 'smelter', sOut: 1, gOut: 2, name: '🔥 电热反应腔', state: '温控 750°C · 铁矿+CO→铁锭 · 固出→右 / 流出↓下' },
              { c: 4, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '运出 铁锭(Fe)' },
              { c: 3, r: 1, type: 'vent', name: '💨 排气口', state: '排掉废气 CO₂ 防憋压' }
            ],
            caption: '用管道阀调至 25% 限氧送入燃煤火炉稳定产出 CO，再通入装有铁矿石的反应腔还原出铁锭并排掉 CO₂。'
          },
          electro_h2: {
            title: '电解制氢 + 零碳绿氢炼铁', cols: 4, rows: 2,
            terrains: [{ c: 0, r: 0, kind: 'water' }],
            tiles: [
              { c: 0, r: 0, type: 'pump', dir: 1, name: '💧 液体泵', state: '置于水域 · 向右供水' },
              { c: 1, r: 0, type: 'electrolyzer', dir: 1, name: '⚗️ 电解槽', state: '氢出→右(2H₂) · 氧出↓下(O₂)' },
              { c: 2, r: 0, type: 'smelter', sOut: 1, name: '🔥 电热反应腔', state: '温控 750°C · 铁矿+H₂→铁锭' },
              { c: 3, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '运出 铁锭(Fe)' },
              { c: 1, r: 1, type: 'pipe', fluidColor: '#22d3ee', name: '🧪 低压管道', state: '引出副产纯净 O₂ 供给炼铜' }
            ],
            caption: '电解槽通水通电后分口输出纯净 H₂ 与 O₂：H₂ 送去还原铁矿，伴生 O₂ 可直接供给黄铜矿冶炼。'
          },
          gas_sep_loop: {
            title: '混合气提纯分流', cols: 4, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'furnace', gOut: 1, name: '🧱 火炉', state: '产出混合气（如 CO + H₂）' },
              { c: 1, r: 0, type: 'gas_sep', dir: 1, name: '🔬 气体分离阀', state: '目标纯气:CO · 纯气→右 / 余气↓下' },
              { c: 2, r: 0, type: 'pipe', fluidColor: '#a78bfa', name: '🧪 低压管道', state: '输送提纯后的 CO' },
              { c: 3, r: 0, type: 'tank', fluidColor: '#a78bfa', name: '🛢️ 普通储罐', state: '密闭储存纯气 CO' },
              { c: 1, r: 1, type: 'vent', name: '💨 排气口', state: '排出分离后的余气' }
            ],
            caption: '在气体分离阀详情页选定目标纯气，纯气出口送往产线或储罐，余气出口接排气口或下一级分离。'
          },
          assembler_line: {
            title: '双料合流自动组装', cols: 5, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '输入 铁锭' },
              { c: 0, r: 1, type: 'belt', dir: 1, itemColor: '#f59e0b', name: '➡️ 传送带', state: '输入 铜锭' },
              { c: 1, r: 0, type: 'merger', dir: 1, name: '🔗 合流器', state: '模式:交替合流 · 出口→右' },
              { c: 2, r: 0, type: 'belt', dir: 1, name: '➡️ 传送带', state: '双料送入组装机' },
              { c: 3, r: 0, type: 'assembler', dir: 1, name: '⚙️ 组装机', state: '配方:电路板 · 出口→右' },
              { c: 4, r: 0, type: 'hub', name: '🏛️ 交易中心 (HUB)', state: '交付高价成品' }
            ],
            caption: '组装机除输出口外其余三面均可直接进料，也可先经合流器整理双料，点击组装机可切换齿轮/电路板/核心。'
          },
          split_merge: {
            title: '分流器均分 + 缓存缓冲', cols: 4, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '主干供料带' },
              { c: 1, r: 0, type: 'splitter', dir: 1, name: '🔀 分流器', state: '前/左/右 3路自动均分' },
              { c: 2, r: 0, type: 'storage', name: '📦 缓存箱', state: '左入 / 右出 · 24格缓冲' },
              { c: 3, r: 0, type: 'assembler', dir: 1, name: '⚙️ 组装机', state: '支路 1 下游设备' },
              { c: 1, r: 1, type: 'smelter', sOut: 2, name: '🔥 电热反应腔', state: '支路 2 下游设备' }
            ],
            caption: '分流器、合流器和缓存箱均可直接覆盖现有传送带建造，轻松实现一拖多供料与峰值缓冲。'
          },
          bridge_cross: {
            title: '通用运输桥十字跨越', cols: 3, rows: 3,
            tiles: [
              { c: 1, r: 0, type: 'belt', dir: 2, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '南北轴：方向↓下' },
              { c: 0, r: 1, type: 'hp_pipe', fluidColor: '#f59e0b', name: '🟨 高压管道', state: '东西轴：高压介质' },
              { c: 1, r: 1, type: 'bridge', name: '🌉 通用运输桥', state: '南北:传送带 · 东西:高压管道（独立通行）' },
              { c: 2, r: 1, type: 'hp_pipe', fluidColor: '#f59e0b', name: '🟨 高压管道', state: '东西轴：同种高压管道自动直通' },
              { c: 1, r: 2, type: 'belt', dir: 2, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '南北轴：接收跨桥货物' }
            ],
            caption: '可直接覆盖在现有传送带或管道上建造！南北与东西双轴完全独立，只要每轴两端为同种传输方式即自动直通。'
          },
          tank_reactor: {
            title: '多相储罐反应 + 顶底分层排料', cols: 4, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'pipe', fluidColor: '#a78bfa', name: '🧪 低压管道', state: '通入高温 CO 气体' },
              { c: 1, r: 0, type: 'tank', fluidColor: '#a78bfa', topPortMask: 1, name: '🛢️ 普通储罐', state: '下底出铁锭 · 上顶排气 · 罐内还原 FeO+CO→Fe' },
              { c: 2, r: 0, type: 'tank_ext', modRole: 'stir', topPortMask: 2, name: '🧱 储罐扩展模块', state: '搅拌反应区(+35%速率) · 右顶进FeO' },
              { c: 3, r: 0, type: 'belt', dir: 3, itemColor: '#64748b', name: '➡️ 传送带', state: '方向←左 · 送入 氧化亚铁(FeO)' },
              { c: 1, r: 1, type: 'belt', dir: 2, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '方向↓下 · 底部口稳定输出铁锭' }
            ],
            caption: '固体进料口可设「顶」、出固体/重液口设「底」；点「➕ 扩展储罐」拼搅拌/扩容模块，点「🔬 观察」看实时分层。'
          },
          hp_liquefy: {
            title: '高压储罐压缩与冷却液化', cols: 5, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'pipe', fluidColor: '#94a3b8', name: '🧪 低压管道', state: '输入低压 CO₂ 气体' },
              { c: 1, r: 0, type: 'compressor', dir: 1, name: '🗜️ 压缩机', state: '30kW · 低压→高压升压' },
              { c: 2, r: 0, type: 'hp_pipe', fluidColor: '#94a3b8', name: '🟨 高压管道', state: '耐压 80bar · 经下方换热器降温' },
              { c: 3, r: 0, type: 'hp_tank', fluidColor: '#38bdf8', name: '🔋 高压储罐', state: '≤31°C 且 >64.3bar 时 CO₂ 自动液化' },
              { c: 4, r: 0, type: 'regulator', dir: 1, name: '🌀 减压阀', state: '高压→低压并回收膨胀电能' },
              { c: 2, r: 1, type: 'heat_exchanger', name: '🌡️ 换热器', state: '紧贴高压管自然散热降温' }
            ],
            caption: '压缩机将低压气送入高压管网，配合换热器冷却至 31°C 以下且压强超 64.3bar 时，CO₂ 在高压罐内自动液化储存。'
          },
          steam_trap_hx: {
            title: '换热器余热汽化 + 疏水阀防液封', cols: 4, rows: 2,
            terrains: [{ c: 0, r: 0, kind: 'water' }],
            tiles: [
              { c: 0, r: 0, type: 'pump', dir: 1, name: '💧 液体泵', state: '抽水送入受热管道' },
              { c: 1, r: 0, type: 'pipe', fluidColor: '#38bdf8', name: '🧪 低压管道', state: '受热达沸点触发管内自发汽化' },
              { c: 2, r: 0, type: 'pipe', fluidColor: '#e2e8f0', name: '🧪 低压管道', state: '输送蒸汽至下游' },
              { c: 3, r: 0, type: 'turbine', dir: 1, name: '🌀 气轮发电机', state: '蒸汽驱动发电' },
              { c: 0, r: 1, type: 'furnace', name: '🧱 高温火炉', state: '提供余热热源' },
              { c: 1, r: 1, type: 'heat_exchanger', name: '🌡️ 换热器', state: '将火炉热能传导给上方水管' },
              { c: 2, r: 1, type: 'steam_trap', dir: 2, name: '🚰 疏水阀', state: '自动排掉上方管道冷凝水，防液封' }
            ],
            caption: '换热器可把高温腔余热导给水管实现零燃料汽化；蒸汽管道旁贴一颗疏水阀可自动排掉冷凝水，防止管路液封。'
          },
          electrochem_cell: {
            title: '电化学槽多相供料与并网结构', cols: 5, rows: 3,
            tiles: [
              { c: 0, r: 0, type: 'tank', fluidColor: '#facc15', name: '🛢️ 普通储罐 (制酸)', state: '通入 SO₂+O₂+水合成硫酸(H₂SO₄)，底口供液' },
              { c: 1, r: 0, type: 'pipe', fluidColor: '#facc15', name: '🧪 低压管道 (电解液)', state: '输送硫酸(H₂SO₄)或纯水/甲醇至电化学槽' },
              { c: 2, r: 0, type: 'pipe', fluidColor: '#facc15', name: '🧪 低压管道 (电解液)', state: '从非输出面自动注入槽内电解液腔(上限20L)' },
              { c: 4, r: 0, type: 'terminal', name: '⚡ 无线输电端', state: '6.5格内自动并网供电；铅酸模式下自动双向调峰充放电' },
              { c: 0, r: 1, type: 'belt', dir: 1, itemColor: '#94a3b8', name: '➡️ 传送带 (电极供料)', state: '方向→右 · 送入负极(Pb/Fe)或电极载体' },
              { c: 1, r: 1, type: 'belt', dir: 1, itemColor: '#a78bfa', name: '➡️ 传送带 (电极合流)', state: '方向→右 · 送入正/负极固体（如 Pb+PbO₂ 或 Fe+Cu）' },
              { c: 2, r: 1, type: 'cell', dir: 1, fluidColor: '#a3e635', name: '🔋 电化学槽', state: '方向→右 · 按装填自动涌现铅酸/甲醇/氢氧/铁铜 4 种体系' },
              { c: 3, r: 1, type: 'pipe', fluidColor: '#38bdf8', name: '🧪 低压管道 (副产物)', state: '承接前向箭头面排出的副产物（纯水 / H₂ / CO₂）' },
              { c: 4, r: 1, type: 'vent', name: '💨 排气口', state: '排走多余尾气防憋压（如需回收 H₂/纯水可改接储罐）' },
              { c: 1, r: 2, type: 'intake', dir: 1, name: '🌬️ 鼓风机 (O₂)', state: '方向→右 · 为氢氧/直接甲醇燃料电池供应氧气(O₂)' },
              { c: 2, r: 2, type: 'pipe', fluidColor: '#22d3ee', name: '🧪 低压管道 (气体口)', state: '燃料电池模式下从下方通入 O₂ 或 H₂（上限1600SL）' }
            ],
            caption: '前向箭头面为副产物(水/H₂/CO₂)排出口，其余三面可自由接传送带与管道：装 Pb+PbO₂+硫酸涌现可逆铅酸蓄电池，通 CH₃OH/H₂+O₂+酸/水(+电极载体)涌现高功率燃料电池，配无线输电端即可并网。'
          },
          hydro_power: {
            title: '高压水力发电闭环', cols: 4, rows: 1,
            terrains: [{ c: 0, r: 0, kind: 'water' }, { c: 3, r: 0, kind: 'water' }],
            tiles: [
              { c: 0, r: 0, type: 'pump', dir: 1, name: '💧 液体泵', state: '置于水域 · 建立 2.8bar 水头' },
              { c: 1, r: 0, type: 'pipe', fluidColor: '#38bdf8', name: '🧪 低压管道', state: '输送高压水流' },
              { c: 2, r: 0, type: 'hydro_turbine', dir: 1, name: '🌊 水轮发电机', state: '利用压差 ΔP≥0.25bar 稳定发电' },
              { c: 3, r: 0, type: 'pipe', fluidColor: '#0284c7', name: '💧 低压回水/直排水域', state: '前方直排水域或接低压管回流' }
            ],
            caption: '水轮发电机后方接入高水压管道或满液储罐底口，前方直排水域或接低压管，利用水压差稳定输出电能。'
          },
          power_grid: {
            title: '无线电网骨干覆盖', cols: 5, rows: 1,
            wires: [{ x1: 0, y1: 0, x2: 2, y2: 0 }, { x1: 2, y1: 0, x2: 4, y2: 0 }],
            tiles: [
              { c: 0, r: 0, type: 'solar', name: '☀️ 太阳能发电机', state: '+25kW · 需在6.5~8格内联网' },
              { c: 2, r: 0, type: 'relay', name: '📡 无线中继器', state: '远距离桥接（半径 8 格）· 不直接供电' },
              { c: 4, r: 0, type: 'terminal', name: '⚡ 无线输电端', state: '向周边 3.5 格圆形范围机器无线供电' }
            ],
            caption: '发电设施先并入中继器或输电端，远距离用中继器（8格）接力，最后由无线输电端（3.5格范围）向机器供电。'
          }
        };

        return [
          { k: 'miner', cat: 'prod', catName: '生产', icon: '⛏️', name: '采矿机', pwr: `-${formatPower(POWER_DEMAND.miner)}`, spec: `${MINER_TIME}s/次 · 仅放矿脉`, desc: '放置于铁矿、铜矿、煤矿或方铅矿脉上，通电后持续开采原矿并向箭头方向输出。', tip: '可直接把输出箭头对准传送带、缓存箱或火炉/反应腔入口实现零距离供料。', bp: BP.mine_deliver },
          { k: 'pump', cat: 'prod', catName: '生产', icon: '💧', name: '液体泵', pwr: `-${formatPower(POWER_DEMAND.pump)}`, spec: `${PUMP_RATE_LS}L/s · 扬程 2.8bar`, desc: `仅可放置在水域上，抽取 ${FLUIDS.water.defaultTemp}°C 液态水并向低压管网或设备供水。`, tip: '一台水泵足以同时供给多座火炉或电解槽；串联压缩机可提供高压给水。', bp: BP.furnace_steam },
          { k: 'intake', cat: 'prod', catName: '生产', icon: '🌬️', name: '鼓风机', pwr: `-${formatPower(POWER_DEMAND.intake)}`, spec: `转速 ${INTAKE_MIN_RPM}~${INTAKE_MAX_RPM} RPM · 供氧/吹风`, desc: '支持无级调节目标转速（RPM）的工业鼓风机，吸入环境氧气（O₂）向管道/反应腔供氧，也可切换或自动向地面环境吹风加速局部对流散热。', tip: '调低转速或串接管道阀可精准限氧制 CO；对着热区或水边高转速吹风可形成强对流散热风道。', bp: BP.iron_co },
          { k: 'furnace', cat: 'craft', catName: '制造', icon: '🧱', name: '火炉', pwr: '0kW (燃煤)', spec: `燃煤 ${FURNACE_BURN_TIME}s/煤 · 最高 980°C · 无级背压`, desc: '零耗电燃煤热化学反应腔，加煤点火升温至 980°C，支持全部涌现反应、出气背压滑块无级调节与拼接扩展腔体。', tip: '不加水干烧可作高温过热器；加水 + 拼「保温增压」+ 调高背压至 15bar 即可作高压蒸汽锅炉。', bp: BP.furnace_steam },
          { k: 'smelter', cat: 'craft', catName: '制造', icon: '🔥', name: '电热反应腔', pwr: `-${formatPower(POWER_DEMAND.smelter)}`, spec: `无级温控(至1800°C/无上限) · 无级背压`, desc: '电控恒温热化学腔室，支持目标温度与背压滑块无级调节，依据实时腔温、腔压与腔内原料自动触发相变与化学反应（含高温冶金、方铅矿炼铅、高压合成气制甲醇与甲醇重整制氢）。', tip: '合成甲醇需 T≥240°C 且腔压 P≥5bar（调背压 8~15bar + 充足 CO/H₂）；多产物反应报接口不足时点「➕ 扩展腔体」即可。', bp: BP.copper_ext },
          { k: 'chamber_ext', cat: 'craft', catName: '制造', icon: '🧩', name: '扩展腔体模块', pwr: '0kW (无源)', spec: `+${CHAMBER_EXT_VOL_L}L/格 · 3种模式`, desc: '从火炉或电热腔详情页紧贴拼接，不额外耗电。可切换：接口扩容区、催化加速区（-80°C活化温/+35%速率）、保温增压区（散热减半/+5bar耐压）。', tip: '所有扩展格与主腔共享物料，外部面可自由配置固出/流出与按产物筛选。', bp: BP.copper_ext },
          { k: 'electrolyzer', cat: 'craft', catName: '制造', icon: '⚗️', name: '电解槽', pwr: `-${formatPower(POWER_DEMAND.electrolyzer)}`, spec: `${ELECTROLYZER_WATER_LS}L/s 水 → 2H₂ + O₂`, desc: '通电将液态水按 2:1 摩尔比电解为高纯氢气（H₂）与氧气（O₂），四向端口可自由指定氢出/氧出/入/关。', tip: '绿氢炼铁无需烧煤制 CO，且伴生氧气可直接拿去冶炼黄铜矿。', bp: BP.electro_h2 },
          { k: 'gas_sep', cat: 'craft', catName: '制造', icon: '🔬', name: '气体分离阀', pwr: `-${formatPower(POWER_DEMAND.gas_sep)}`, spec: `${GAS_SEP_RATE_SLS}SL/s · 端口按气种筛选`, desc: '物理膜分离设备，四向端口可自由配置输出方向并在「端口」页为各出口勾选目标纯气（CO/CO₂/O₂/H₂/蒸汽/SO₂），未勾选的气体自动从余气口排出。', tip: '支持在端口页为不同出口同时分选多种目标气，一机完成多气路拆分。', bp: BP.gas_sep_loop },
          { k: 'caster', cat: 'craft', catName: '制造', icon: '🏗️', name: '铸造机', pwr: `-${formatPower(POWER_DEMAND.caster)}`, spec: '统一物质成型 · 任意可液化材质', desc: '不限预设材质，可将任意单种或混合液态物质（2.0L/件）按模具冷却凝固成型（如铁、铜、铅、合金、水甚至液态 SO₂），产物熔点、强度、导电率等物理属性由实时成分动态计算。', tip: '高温金属经隔热管道送入铸造；低温易熔铸件（如冰或固态 SO₂ 齿轮）建议出料后立即接入「隧道传送带」防止常温融化。', bp: {
            title: '熔融金属/合金铸造齿轮', cols: 5, rows: 2,
            tiles: [
              { c: 0, r: 0, type: 'belt', dir: 1, itemColor: '#cbd5e1', name: '➡️ 传送带', state: '送入铁锭/铜锭（可混入多金属）' },
              { c: 1, r: 0, type: 'smelter', gOut: 1, name: '🔥 电热反应腔', state: '设 1750°C 或「🔥无上限」熔化金属' },
              { c: 2, r: 0, type: 'pipe', fluidColor: '#fb7185', name: '🧱 隔热管道', state: '保温输送高温液态铁/液态铜' },
              { c: 3, r: 0, type: 'assembler', dir: 1, name: '🏗️ 铸造机', state: '齿轮模具 · 2.0L 任意液态材质冷却成型' },
              { c: 4, r: 0, type: 'hub', name: '🏛️ 交易中心 (HUB)', state: '按熔点/强度/导电率等物理属性验收交付' }
            ],
            caption: '任意在实时温压下处于液态的物质（金属、合金、水、液态 SO₂ 等）均可送入铸造机凝固成型，并按实时物性指标验收；易熔成品请用隧道传送带隔热输送。'
          } },
          { k: 'assembler', cat: 'craft', catName: '制造', icon: '⚙️', name: '组装机', pwr: `-${formatPower(POWER_DEMAND.assembler)}`, spec: '电路板 / 智能核心', desc: '将固态金属锭与铸造齿轮等中间件合成为电路板或智能核心（齿轮已改为铸造工艺）。', tip: '除输出箭头一面外，其余三面都可直接接传送带同时送入不同原料。', bp: BP.assembler_line },
          { k: 'belt', cat: 'logi', catName: '物流', icon: '➡️', name: '传送带', pwr: '0kW', spec: `${BELT_SPEED} 格/秒 · 暴露换热`, desc: '运送各类固态矿石、金属锭与成品，暴露在空气中会与环境温度实时换热；低温铸件在常温下会吸热融化。', tip: '选中后单指滑动可连续铺设并自动拐弯；分流器、合流器、缓存箱、隧道传送带、运输桥均可直接原位覆盖。', bp: BP.mine_deliver },
          { k: 'insulated_belt', cat: 'logi', catName: '物流', icon: '🚇', name: '隧道传送带', pwr: '0kW', spec: `${BELT_SPEED} 格/秒 · 完全隔热`, desc: '加装陶瓷保温罩的封闭隧道传送带，彻底隔绝带上物品与环境空气及周边建筑的热交换，避免低温铸件融化或高温坯料失温。', tip: '可直接覆盖在普通传送带上升级（自动保留货物与材质），输送冰、固态 SO₂ 等低温物品穿行常温/热区时必备。', bp: BP.mine_deliver },
          { k: 'splitter', cat: 'logi', catName: '物流', icon: '🔀', name: '分流器', pwr: '0kW', spec: '前/左/右 3 路均衡分流', desc: '将输入的固体货物按轮询方式均匀分配至前、左、右三个方向的出口。', tip: '可直接覆盖在现有传送带上并自动继承方向。', bp: BP.split_merge },
          { k: 'merger', cat: 'logi', catName: '物流', icon: '🔗', name: '合流器', pwr: '0kW', spec: '6 种合流调度模式', desc: '将多路传送带合并为一路输出，支持轮流合流、同步、左/中/右优先及随机 6 种模式。', tip: '组装机双料入料或合并多台矿机产出时非常实用。', bp: BP.assembler_line },
          { k: 'storage', cat: 'logi', catName: '物流', icon: '📦', name: '缓存箱', pwr: '0kW', spec: `容量 ${STORAGE_CAP} 件 · 四向端口`, desc: '固态物料缓冲仓库，四向均可独立设为输入、输出或关闭，支持暂停输出与按项清理。', tip: '放在产线拐角可吸收原料波动，也可用作单口进、多口出的分发箱。', bp: BP.split_merge },
          { k: 'packer', cat: 'logi', catName: '物流', icon: '🎁', name: '打包机', pwr: '0kW', spec: `最多 ${PACKER_MAX_ITEMS} 件/包 · 定时/定量 · 可切换解包`, desc: '将最多 16 个固体物品压缩打包成 1 个货包上带运输，大幅提升单条传送带运力；支持「定量发包」与「定时发包」（满载堵塞等定时、无货不发包），并可一键切换为「解包模式」拆包还原。', tip: '货包可直接送入交易中心自动拆分结算，或配合灌装机将 16 个流体罐打包成 1 包高速运输。', bp: BP.split_merge },
          { k: 'bottler', cat: 'logi', catName: '物流', icon: '🧴', name: '灌装机', pwr: '0kW', spec: `10L液 / 100SL气 · 可切换卸罐`, desc: '将低压管道中的任意液体或气体（含混合流体）灌装成密封流体罐送上传送带运输；一键切换为「卸罐模式」即可将传送带送来的流体罐排回前方管道。', tip: '流体罐既可经传送带直交交易中心，也可进一步送入打包机 16 罐合 1 包长距离运送。', bp: BP.split_merge },
          { k: 'bridge', cat: 'logi', catName: '物流', icon: '🌉', name: '通用运输桥', pwr: '0kW', spec: '十字立交 · 固/低压/高压通用', desc: '南北与东西双轴完全独立跨越，同一轴两端只要属于同种传输方式（传送带、低压管或高压管）即自动直通。', tip: '支持直接覆盖在现有传送带、低压管或高压管上建造并自动退还差价，支持多桥连跨。', bp: BP.bridge_cross },
          { k: 'pipe', cat: 'logi', catName: '物流', icon: '🧪', name: '低压管道', pwr: '0kW', spec: `${PIPE_CAP_L}L · 耐压 ${LOW_MAX_BAR}bar`, desc: '输运低压液体或气体（单管内气液互斥），支持管内水↔水蒸气零质量损失渐进相变。', tip: '不可直接连接高压管道/高压储罐；高温熔融金属建议改用隔热管道。', bp: BP.steam_trap_hx },
          { k: 'insulated_pipe', cat: 'logi', catName: '物流', icon: '🧱', name: '隔热管道', pwr: '0kW', spec: `${PIPE_CAP_L}L · 散热降为 1/18`, desc: '陶瓷保温夹套管道，大幅降低输送过程中的热散失，可与普通低压管、电热腔、储罐与铸造机直接互通。', tip: '长距离输送 1538°C 液态铁、1085°C 液态铜或高温过热蒸汽时必备。', bp: BP.steam_trap_hx },
          { k: 'hp_pipe', cat: 'logi', catName: '物流', icon: '🟨', name: '高压管道', pwr: '0kW', spec: `${PIPE_CAP_L}L · 耐压 ${HIGH_MAX_BAR}bar`, desc: '高强度耐压管路，输运高达 80bar 的高压流体与压缩气体，适合高压给水与高压蒸汽传输。', tip: '需通过压缩机从低压管网升压进入，或由设了高背压的锅炉直接排出。', bp: BP.hp_liquefy },
          { k: 'valve', cat: 'logi', catName: '物流', icon: '🎛️', name: '管道阀', pwr: '0kW', spec: '开关 + 25%/50%/100% 节流', desc: '单向可控低压阀门，支持一键截断或按 25%/50%/100% 开度精准限流。', tip: '直接覆盖在低压管道上即可建造，是稳定控制限氧制 CO 的关键元件。', bp: BP.iron_co },
          { k: 'steam_trap', cat: 'logi', catName: '物流', icon: '🚰', name: '疏水阀', pwr: '0kW', spec: `${STEAM_TRAP_RATE_LS}L/s 自动疏水`, desc: '紧贴低压管道放置，自动抽取并排出管内冷凝形成的液态水，保持蒸汽管路畅通。', tip: '长距离蒸汽管道降温冷凝时必备，彻底杜绝液封堵塞。', bp: BP.steam_trap_hx },
          { k: 'tank', cat: 'logi', catName: '物流', icon: '🛢️', name: '普通储罐', pwr: '0kW', spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · ${LOW_MAX_BAR}bar`, desc: '多相缓冲与反应储罐：支持多种固/液/气共存、密度分层浮沉与常温多相反应（如通入 SO₂+O₂+水合成硫酸 H₂SO₄），带「泄压」与四向顶/底/关管口。', tip: '点详情页「🔬 观察」可看实时分层剖面动画；拼「搅拌加速」扩展模块可显著加快硫酸合成速率。', bp: BP.tank_reactor },
          { k: 'hp_tank', cat: 'logi', catName: '物流', icon: '🔋', name: '高压储罐', pwr: '0kW', spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · ${HIGH_MAX_BAR}bar`, desc: '高压多相储罐与高压釜，支持 CO₂（>64.3bar）与 SO₂（>3.9bar）常温液化储存、高压反应、泄压开盖与四向顶/底/关管口。', tip: '液化 SO₂（1.37 g/cm³）会沉在水底，液化 CO₂（0.77 g/cm³）会浮在水面之上，可用顶/底管口分层抽取。', bp: BP.hp_liquefy },
          { k: 'tank_ext', cat: 'logi', catName: '物流', icon: '🧱', name: '储罐扩展模块', pwr: '0kW (无源)', spec: '扩容 / 承压 / 搅拌 3 模式', desc: '从普通储罐或高压储罐详情页紧贴拼接，自动继承主罐低压/高压属性，可切换扩容增容(+2000L/+12固)、保温承压(+5/+20bar)或搅拌加速(+35%反应速率)。', tip: '所有外露面均可独立设置顶/底/关管口，点击「观察」页按总容积实时绘图。', bp: BP.tank_reactor },
          { k: 'compressor', cat: 'logi', catName: '物流', icon: '🗜️', name: '压缩机', pwr: `-${formatPower(POWER_DEMAND.compressor)}`, spec: '液40L/s · 气520SL/s', desc: '将低压管网流体加压送入高压管网；泵送不可压缩液态水高效快速，压缩气体遵循绝热升温且严格遵守能量守恒。', tip: '适合用作朗肯循环的高压给水泵，或将 CO₂ 压至 >64bar 送入高压罐液化。', bp: BP.hp_liquefy },
          { k: 'regulator', cat: 'logi', catName: '物流', icon: '🌀', name: '减压阀', pwr: `最高 +${formatPower(REGULATOR_MAX_KW)}`, spec: '高压→低压 · 膨胀回收发电', desc: '将高压管网流体平稳降压释放回低压管网，同时通过绝热膨胀降温并回收部分电能。', tip: '后接高压管、前接低压管；降压降温特性也可辅助气体冷却。', bp: BP.hp_liquefy },
          { k: 'heat_pipe', cat: 'logi', catName: '物流', icon: '🔥', name: '导热管', pwr: '0kW', spec: '高效导热 · 不可运料 · 随距热损', desc: '专用高效热传导管道，不运输任何固体或流体，不区分输入输出；连接到的机器接口固定为「导热」，热量始终从高温区向低温区高效传导，并随传导距离产生一定热量损失。', tip: '适合把火炉/电热腔的余热远距离引到锅炉、储罐或末端换热器散热；路径越短热损越低，支持跨运输桥铺设。', bp: BP.steam_trap_hx },
          { k: 'heat_exchanger', cat: 'logi', catName: '物流', icon: '🌡️', name: '换热器', pwr: '0kW', spec: '3态端口(导热通流/仅导热/关) · 气液换热', desc: '兼顾固体导热与低压气/液通流的双向换热核心，四面端口可独立切换「🔥导热·通流」「🔥仅导热」「✕已断开」，内部流体与外界空气及周边水域/风道高速双向换热。', tip: '让热蒸汽或高温流体直接穿流换热器即可强力散热冷凝；设某面为「仅导热」可在不串流的情况下给相邻腔体或管道传热。', bp: BP.steam_trap_hx },
          { k: 'vent', cat: 'logi', catName: '物流', icon: '💨', name: '排气口', pwr: '0kW', spec: `${VENT_RATE_SLS}SL/s 自动排气`, desc: '将相邻管道、反应腔气口或气分阀余气口的多余气体排入大气，防止憋压停机。', tip: '炼铁产生不需要的 CO₂ 或电解槽富余氧气时，末端接一个排气口即可防堵。', bp: BP.iron_co },
          { k: 'solar', cat: 'power', catName: '电力', icon: '☀️', name: '太阳能发电机', pwr: `+${formatPower(SOLAR_OUTPUT)}`, spec: '零消耗基础电源', desc: '无需任何燃料即可全天候稳定输出基础电力，适合前期启动采矿机与水泵。', tip: '需放在无线输电端（6.5格内）或无线中继器（8格内）连线范围内才能并网。', bp: BP.power_grid },
          { k: 'cell', cat: 'power', catName: '电力', icon: '🔋', name: '电化学槽', pwr: `最高 +${formatPower(CELL_MAX_KW)}`, spec: '自由装填电极 + 电解液/燃料', desc: '通用电池外壳，按内部装填自动涌现 4 种电化学体系：① 铅(Pb)+二氧化铅(PbO₂)+硫酸 → 可逆铅酸蓄电池(2.05V，+140/-120kW，支持自动调峰/强放/强充)；② 液态甲醇+O₂+硫酸/水 → 直接甲醇燃料电池(最高+185kW，排CO₂与水)；③ H₂+O₂+硫酸/水 → 氢氧燃料电池(最高+160kW)；④ 铁+铜+硫酸 → 铁-铜原电池(+95kW，副产H₂)。', tip: '前向箭头面为副产物(H₂/CO₂/水)排出口，其余三面自由接传送带与管道；铅酸模式下电网余电会自动把 PbSO₄ 与水反向充电还原为 Pb + PbO₂ + 硫酸。', bp: BP.electrochem_cell },
          { k: 'turbine', cat: 'power', catName: '电力', icon: '🌀', name: '气轮发电机', pwr: `最高 +${formatPower(TURBINE_MAX_KW)}`, spec: 'T≥110°C 或 P≥0.4bar', desc: '通入高温或高压气体膨胀做功发电，自带转子惯性防抖；支持多台串联梯级利用，纯蒸汽降温后自动冷凝回水。', tip: '配合设了「背压:15bar」的火炉锅炉 + 干烧过热器可轻松逼近满载。', bp: BP.furnace_steam },
          { k: 'hydro_turbine', cat: 'power', catName: '电力', icon: '🌊', name: '水轮发电机', pwr: `最高 +${formatPower(HYDRO_MAX_KW)}`, spec: '液态水 ΔP≥0.25bar', desc: '利用液态水流压强差驱动水轮发电，自带转子惯性，前方可直排水域或接低压管回流。', tip: '后接高压水管或满液储罐底口，前接水域或低压管道即可稳定输出。', bp: BP.hydro_power },
          { k: 'relay', cat: 'power', catName: '电力', icon: '📡', name: '无线中继器', pwr: '0kW', spec: `联网半径 ${RELAY_RANGE} 格`, desc: '远距离无线电力骨干节点，用于把偏远发电站与主厂区电网连通。', tip: '中继器只负责联网不直接向机器供电，末端仍需配合无线输电端覆盖机器。', bp: BP.power_grid },
          { k: 'terminal', cat: 'power', catName: '电力', icon: '⚡', name: '无线输电端', pwr: '0kW', spec: `供电半径 ${TERMINAL_SUPPLY_RADIUS} 格`, desc: '向周围 3.5 格圆形范围内的所有用电机器无线供电，并自动连接 6.5 格内的发电端与中继器。', tip: '点顶部 ⚡ 按钮可随时开关电网覆盖范围与连接线可视化。', bp: BP.power_grid }
        ];
      }

      function renderGuideTab() {
        const listEl = document.getElementById('dynamicGuideList');
        if (!listEl) return;
        const all = getGuideBuildings();
        const q = guideQuery.trim().toLowerCase();
        const filtered = all.filter(it => {
          if (guideFilter !== 'all' && it.cat !== guideFilter) return false;
          if (!q) return true;
          return `${it.name} ${it.catName} ${it.spec} ${it.desc} ${it.tip} ${it.bp?.title || ''} ${it.k}`.toLowerCase().includes(q);
        });

        if (filtered.length === 0) {
          listEl.innerHTML = `<div class="guide-block" style="text-align:center;color:#93a4c3;">未找到匹配的建筑指南</div>`;
          return;
        }

        let openItem = null;
        listEl.innerHTML = filtered.map(it => {
          const isOpen = expandedGuideId === it.k;
          if (isOpen) openItem = it;
          const cost = COSTS[it.k] ?? 0;
          const badgeColor = it.pwr.includes('+') ? '#34d399' : it.pwr.includes('-') ? '#fbbf24' : '#94a3b8';
          const detailHtml = isOpen ? `
            <div class="recipe-chain">
              <div class="wiki-props">
                <div class="wiki-prop"><span class="wiki-prop-k">建造成本</span><span class="wiki-prop-v" style="color:#fbbf24;">$${cost}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">电力属性</span><span class="wiki-prop-v">${it.pwr}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">所属分类</span><span class="wiki-prop-v" style="font-family:inherit;">${it.catName}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">核心规格</span><span class="wiki-prop-v" style="font-family:inherit;">${it.spec}</span></div>
              </div>
              <div class="chain-row"><span class="chain-label">功能说明:</span><span>${it.desc}</span></div>
              <div class="chain-row"><span class="chain-label">实用技巧:</span><span>${it.tip}</span></div>
              ${renderBlueprintContainer(it.bp)}
            </div>
          ` : '';
          return `
            <div class="recipe-card ${isOpen ? 'expanded' : ''}" data-gid="${it.k}">
              <div class="recipe-head">
                <div class="recipe-name">
                  <span style="font-size:11px;color:#93a4c3;font-weight:600;">[${it.catName}]</span>
                  <span>${it.icon} ${it.name}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <div class="recipe-val" style="color:${badgeColor};font-size:11px;white-space:nowrap;">$${cost} · ${it.pwr}</div>
                  <span class="recipe-chevron">▾</span>
                </div>
              </div>
              <div class="recipe-eq" style="color:#93a4c3;font-size:11px;">${it.spec}</div>
              ${detailHtml}
            </div>
          `;
        }).join('');

        listEl.querySelectorAll('.recipe-card').forEach(card => {
          card.addEventListener('click', () => {
            const id = card.dataset.gid;
            expandedGuideId = expandedGuideId === id ? null : id;
            renderGuideTab();
          });
        });

        if (openItem && openItem.bp) {
          bindGuideBlueprintCanvas(openItem.bp);
        }
      }

      document.getElementById('guideSearchInput')?.addEventListener('input', (e) => {
        guideQuery = e.target.value || '';
        renderGuideTab();
      });
      document.getElementById('guideFilters')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-pill');
        if (!btn) return;
        guideFilter = btn.dataset.gcat || 'all';
        document.querySelectorAll('#guideFilters .filter-pill').forEach(b => b.classList.toggle('active', b === btn));
        renderGuideTab();
      });

      let wikiFilter = 'all';
      let wikiQuery = '';
      let expandedWikiId = null;

      const WIKI_ELEMENTS = [
        { id: 'el_H', symbol: 'H', z: 1, name: '氢', mass: '1.008 u', color: '#f472b6', role: '清洁还原剂、合成燃料与燃料电池核心元素', compounds: 'H₂(氢气)、H₂O(水/水蒸气)、H₂SO₄(硫酸)、CH₃OH(甲醇)' },
        { id: 'el_C', symbol: 'C', z: 6, name: '碳', mass: '12.011 u', color: '#94a3b8', role: '基础燃料、还原剂与有机合成骨架元素', compounds: '煤炭(C)、CO(一氧化碳)、CO₂(二氧化碳)、CH₃OH(甲醇)' },
        { id: 'el_O', symbol: 'O', z: 8, name: '氧', mass: '15.999 u', color: '#22d3ee', role: '氧化剂与燃烧/焙烧/燃料电池核心介质', compounds: 'O₂(氧气)、H₂O、CO、CO₂、Fe₂O₃、PbO₂、H₂SO₄、CH₃OH' },
        { id: 'el_S', symbol: 'S', z: 16, name: '硫', mass: '32.06 u', color: '#facc15', role: '硫化矿伴生元素与接触法硫酸化工核心', compounds: 'CuFeS₂(黄铜矿)、PbS(方铅矿)、SO₂(二氧化硫)、H₂SO₄(硫酸)、PbSO₄(硫酸铅)' },
        { id: 'el_Fe', symbol: 'Fe', z: 26, name: '铁', mass: '55.845 u', color: '#cbd5e1', role: '结构金属、原电池负极与齿轮/电路核心材料', compounds: 'Fe₂O₃(赤铁矿)、FeO(氧化亚铁)、Fe(铁锭)、齿轮组、电路板' },
        { id: 'el_Cu', symbol: 'Cu', z: 29, name: '铜', mass: '63.546 u', color: '#fb923c', role: '高导电金属、原电池正极与电子核心材料', compounds: 'CuFeS₂(黄铜矿)、Cu(铜锭)、电路板、智能核心' },
        { id: 'el_Pb', symbol: 'Pb', z: 82, name: '铅', mass: '207.2 u', color: '#818cf8', role: '高密度低熔点重金属与可逆铅酸蓄电池电极核心', compounds: 'PbS(方铅矿)、Pb(铅锭/液态铅)、PbO₂(二氧化铅)、PbSO₄(硫酸铅)' }
      ];

      function fmtTempVal(v) {
        if (v === null || v === undefined || Number.isNaN(v)) return '—';
        return (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)) + '°C';
      }

      function renderPhaseCurveSvg(kind, key, def) {
        const pressures = [];
        for (let p = 0; p <= 80; p += 5) pressures.push(p);
        const meltPts = [];
        const boilPts = [];
        const allTemps = [];

        for (const p of pressures) {
          const pts = kind === 'fluid' ? getFluidPhasePoints(key, p) : getSubstancePhasePoints(key, p);
          if (typeof pts.meltC === 'number' && Number.isFinite(pts.meltC)) {
            meltPts.push({ p, t: pts.meltC });
            allTemps.push(pts.meltC);
          }
          if (typeof pts.boilC === 'number' && Number.isFinite(pts.boilC)) {
            // For CO2, boiling curve only exists between triple point (~4.17 bar gauge) and critical point (~72.8 bar gauge)
            if (key === 'co2') {
              const pAbs = P_ATM_BAR + p;
              if (pAbs >= 5.18 && pAbs <= 73.8) {
                boilPts.push({ p, t: pts.boilC });
                allTemps.push(pts.boilC);
              }
            } else {
              boilPts.push({ p, t: pts.boilC });
              allTemps.push(pts.boilC);
            }
          }
        }

        const hasSublime = def.sublimes && typeof def.sublimeC === 'number';
        const hasDecomp = typeof def.decompC === 'number';
        if (hasSublime) allTemps.push(def.sublimeC);
        if (hasDecomp) allTemps.push(def.decompC);
        if (typeof def.critTempC === 'number') allTemps.push(def.critTempC);

        if (allTemps.length === 0) return '';

        let tMin = Math.min(...allTemps);
        let tMax = Math.max(...allTemps);
        const span = Math.max(20, tMax - tMin);
        tMin -= span * 0.14;
        tMax += span * 0.14;

        const W = 340, H = 132;
        const padL = 44, padR = 14, padT = 10, padB = 24;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;
        const xOf = (p) => padL + (p / 80) * plotW;
        const yOf = (t) => padT + (1 - (t - tMin) / Math.max(1e-5, tMax - tMin)) * plotH;

        const pathFrom = (arr) => arr.map((pt, i) => `${i === 0 ? 'M' : 'L'}${xOf(pt.p).toFixed(1)},${yOf(pt.t).toFixed(1)}`).join(' ');

        const yTicks = [0, 0.5, 1].map(f => tMin + f * (tMax - tMin));
        const xTicks = [0, 10, 40, 80];

        let svgInner = '';
        // Gridlines & Y labels
        for (const tv of yTicks) {
          const yy = yOf(tv).toFixed(1);
          svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#1e293b" stroke-width="1" />`;
          svgInner += `<text x="${padL - 4}" y="${Number(yy) + 3}" text-anchor="end" fill="#64748b" font-size="9" font-family="ui-monospace,monospace">${Math.round(tv)}°</text>`;
        }
        // X labels
        for (const pv of xTicks) {
          const xx = xOf(pv).toFixed(1);
          svgInner += `<line x1="${xx}" y1="${padT}" x2="${xx}" y2="${H - padB}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${pv === 10 ? '2,2' : 'none'}" />`;
          svgInner += `<text x="${xx}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="9" font-family="ui-monospace,monospace">${pv}bar</text>`;
        }
        // Axes
        svgInner += `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#334155" stroke-width="1.2" />`;
        svgInner += `<line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#334155" stroke-width="1.2" />`;

        // Melt curve
        if (meltPts.length >= 2) {
          svgInner += `<path d="${pathFrom(meltPts)}" fill="none" stroke="#f59e0b" stroke-width="2" />`;
          for (const pv of xTicks) {
            const found = meltPts.find(pt => pt.p === pv);
            if (found) svgInner += `<circle cx="${xOf(found.p).toFixed(1)}" cy="${yOf(found.t).toFixed(1)}" r="2.6" fill="#fbbf24" />`;
          }
        }
        // Boil curve
        if (boilPts.length >= 2) {
          svgInner += `<path d="${pathFrom(boilPts)}" fill="none" stroke="#38bdf8" stroke-width="2" />`;
          for (const pv of [0, 10, 40, 70, 80]) {
            const found = boilPts.find(pt => pt.p === pv);
            if (found) svgInner += `<circle cx="${xOf(found.p).toFixed(1)}" cy="${yOf(found.t).toFixed(1)}" r="2.6" fill="#7dd3fc" />`;
          }
        }
        // Sublimation / Decomposition horizontal dashed line
        if (hasSublime) {
          const yy = yOf(def.sublimeC).toFixed(1);
          svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#c084fc" stroke-width="1.6" stroke-dasharray="4,3" />`;
        }
        if (hasDecomp) {
          const yy = yOf(def.decompC).toFixed(1);
          svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#f43f5e" stroke-width="1.4" stroke-dasharray="4,3" />`;
        }
        // Critical point dot
        if (typeof def.critTempC === 'number' && typeof def.critPressBar === 'number') {
          const cpGauge = Math.max(0, Math.min(80, def.critPressBar - P_ATM_BAR));
          const cx = xOf(cpGauge).toFixed(1);
          const cy = yOf(def.critTempC).toFixed(1);
          svgInner += `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#c084fc" stroke="#f5d0fe" stroke-width="1.2" />`;
        }

        // Exact pressure readout table (0 / 10 / 40 / 80 bar)
        const tableRows = xTicks.map(pv => {
          const pts = kind === 'fluid' ? getFluidPhasePoints(key, pv) : getSubstancePhasePoints(key, pv);
          let boilStr = fmtTempVal(pts.boilC);
          if (key === 'co2') {
            const pAbs = P_ATM_BAR + pv;
            if (pAbs < 5.18) boilStr = '-78.5°C(升华)';
            else if (pAbs > 73.8) boilStr = '超临界';
          }
          const meltStr = hasSublime ? '升华' : fmtTempVal(pts.meltC);
          return { p: pv, meltStr, boilStr };
        });

        const legendItems = [];
        if (meltPts.length >= 2) legendItems.push('<span style="color:#fbbf24;">━ 熔点 Tₘ</span>');
        if (boilPts.length >= 2) legendItems.push('<span style="color:#38bdf8;">━ 沸点 T_b</span>');
        if (hasSublime) legendItems.push('<span style="color:#c084fc;">╌ 升华</span>');
        if (hasDecomp) legendItems.push('<span style="color:#fb7185;">╌ 热分解</span>');
        if (typeof def.critTempC === 'number') legendItems.push('<span style="color:#c084fc;">● 临界点</span>');

        return `
          <div class="phase-chart-box">
            <div class="phase-chart-head">
              <span style="font-weight:700;color:#cbd5e1;">📈 压力-相变温度曲线 (0~80 bar 表压)</span>
              <div class="phase-legend">${legendItems.join('')}</div>
            </div>
            <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">${svgInner}</svg>
            <table class="phase-table">
              <thead>
                <tr><th>表压</th>${tableRows.map(r => `<th>${r.p} bar</th>`).join('')}</tr>
              </thead>
              <tbody>
                <tr><td style="color:#fbbf24;font-weight:700;">熔点</td>${tableRows.map(r => `<td>${r.meltStr}</td>`).join('')}</tr>
                <tr><td style="color:#38bdf8;font-weight:700;">沸点</td>${tableRows.map(r => `<td>${r.boilStr}</td>`).join('')}</tr>
              </tbody>
            </table>
          </div>
        `;
      }

      function getWikiEntries() {
        const list = [];
        // 1. Elements
        for (const el of WIKI_ELEMENTS) {
          list.push({
            id: el.id,
            category: 'element',
            tag: `⚛️ 元素 · 原子序数 ${el.z}`,
            title: `${el.name} (${el.symbol})`,
            badge: el.mass,
            badgeColor: el.color,
            sub: el.role,
            searchText: `${el.name} ${el.symbol} ${el.role} ${el.compounds} 元素`,
            renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">元素符号</span><span class="wiki-prop-v">${el.symbol}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">原子序数</span><span class="wiki-prop-v">${el.z}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">相对原子质量</span><span class="wiki-prop-v">${el.mass}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">主要定位</span><span class="wiki-prop-v" style="font-family:inherit;">${el.role.slice(0, 8)}</span></div>
                </div>
                <div class="chain-row"><span class="chain-label">相关物质:</span><span>${el.compounds}</span></div>
              </div>
            `
          });
        }

        // 2. Fluids & Gases
        for (const [k, def] of Object.entries(FLUIDS)) {
          const kindName = def.kind === 'liquid' ? '液态流体' : '气态介质';
          list.push({
            id: 'fl_' + k,
            category: 'fluid',
            tag: `🧪 ${kindName}`,
            title: `${def.name} (${def.formula})`,
            badge: `ρ ${def.density >= 0.01 ? def.density.toFixed(2) : def.density}`,
            badgeColor: def.color,
            sub: `cp ${def.cp} J/(g·K) · 熔 ${def.meltC}°C · 沸 ${def.boilC}°C`,
            searchText: `${def.name} ${def.formula} ${k} ${kindName} 流体 气体 沸点 熔点`,
            renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">化学式</span><span class="wiki-prop-v">${def.formula}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">默认温度</span><span class="wiki-prop-v">${def.defaultTemp}°C</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">标准密度 ρ</span><span class="wiki-prop-v">${def.density} g/cm³</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">比热容 cₚ</span><span class="wiki-prop-v">${def.cp} J/(g·K)</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">汽化焓 ΔH_vap</span><span class="wiki-prop-v">${def.dHvap} J/mol</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">绝热指数 γ</span><span class="wiki-prop-v">${def.gamma}</span></div>
                  ${typeof def.critTempC === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">临界温度</span><span class="wiki-prop-v">${def.critTempC}°C</span></div>` : ''}
                  ${typeof def.critPressBar === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">临界压力</span><span class="wiki-prop-v">${def.critPressBar} bar</span></div>` : ''}
                  ${typeof def.liqDensity === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">液态密度</span><span class="wiki-prop-v">${def.liqDensity} g/cm³</span></div>` : ''}
                </div>
                ${renderPhaseCurveSvg('fluid', k, def)}
              </div>
            `
          });
        }

        // 3. Solid Substances & Products
        for (const [k, def] of Object.entries(ITEMS)) {
          const vol = getItemVolumeCm3(k);
          list.push({
            id: 'it_' + k,
            category: 'solid',
            tag: '🪨 固态物质',
            title: def.formula ? `${def.name} (${def.formula})` : def.name,
            badge: `$${def.value} · ${formatMass(def.massG)}`,
            badgeColor: def.color,
            sub: `ρ ${def.density} g/cm³ · ${formatVolume(vol)} · cp ${def.cp} J/(g·K)`,
            searchText: `${def.name} ${def.formula || ''} ${k} 固体 矿石 金属 产物`,
            renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">单件质量</span><span class="wiki-prop-v">${formatMass(def.massG)}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">单件体积</span><span class="wiki-prop-v">${formatVolume(vol)}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">密度 ρ</span><span class="wiki-prop-v">${def.density} g/cm³</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">比热容 cₚ</span><span class="wiki-prop-v">${def.cp} J/(g·K)</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">交易单价</span><span class="wiki-prop-v" style="color:#fbbf24;">$${def.value}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">常压相变</span><span class="wiki-prop-v">${def.sublimes ? `升华 ${def.sublimeC}°C` : `熔 ${def.meltC}°C`}</span></div>
                  ${typeof def.decompC === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">热分解温度</span><span class="wiki-prop-v">~${def.decompC}°C</span></div>` : ''}
                  ${typeof def.boilC === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">常压沸点</span><span class="wiki-prop-v">${def.boilC}°C</span></div>` : ''}
                </div>
                ${renderPhaseCurveSvg('solid', k, def)}
              </div>
            `
          });
        }

        // 4. All Machines & Facilities
        const machineSpecs = [
          { k: 'miner', icon: '⛏️', name: '采矿机', cat: '生产', pwr: `-${formatPower(POWER_DEMAND.miner)}`, spec: `${MINER_TIME}s/次 · 仅放于矿脉`, desc: '自动开采铁矿、铜矿、煤炭或方铅矿并朝输出方向推送。' },
          { k: 'pump', icon: '💧', name: '液体泵', cat: '生产', pwr: `-${formatPower(POWER_DEMAND.pump)}`, spec: `${PUMP_RATE_LS}L/s · 扬程 2.8bar`, desc: `放置在水域上抽取 ${FLUIDS.water.defaultTemp}°C 液态水并建立低压管网水头压力。` },
          { k: 'intake', icon: '🌬️', name: '鼓风机', cat: '生产', pwr: `-${formatPower(POWER_DEMAND.intake)}`, spec: `${INTAKE_MIN_RPM}~${INTAKE_MAX_RPM} RPM · 供氧/吹风`, desc: `支持转速无级调节，泵入当前环境温度的氧气至管道/反应腔，或直接向环境吹风（前方 3 格风道）加速温度扩散与散热。` },
          { k: 'furnace', icon: '🧱', name: '火炉', cat: '制造', pwr: '0kW (燃煤升温)', spec: `燃煤 ${FURNACE_BURN_TIME}s/煤 · 最高 980°C · ${CHAMBER_BASE_VOL_L}L`, desc: '无需接电的燃煤热化学反应腔，投入煤炭点火即可升温至 980°C，支持全部涌现反应、同腔串联与扩展腔体拼接。' },
          { k: 'smelter', icon: '🔥', name: '电热反应腔', cat: '制造', pwr: `-${formatPower(POWER_DEMAND.smelter)}`, spec: `无级温控(至1800°C/无上限) · ${CHAMBER_BASE_VOL_L}L`, desc: '电加热热化学腔室，支持目标温度与背压滑块无级调节，依据实时腔温、腔压与腔内物质自动触发相变与化学反应，支持同腔串联与扩展腔体拼接。' },
          { k: 'chamber_ext', icon: '🧩', name: '扩展腔体模块', cat: '制造(附属)', pwr: '0kW (无源)', spec: `${CHAMBER_MOD_ROLES.length}种功能 · +${CHAMBER_EXT_VOL_L}L/格`, desc: '从反应腔详情页拼接，不额外耗电。可切换：接口扩容区(+4固/1200SL气)、催化加速区(-80°C活化温/+35%速率)、保温增压区(散热减半/+5bar耐压)。' },
          { k: 'electrolyzer', icon: '⚗️', name: '电解槽', cat: '制造', pwr: `-${formatPower(POWER_DEMAND.electrolyzer)}`, spec: `${ELECTROLYZER_WATER_LS}L/s 水 → 2:1 H₂/O₂`, desc: '通电电解液态水，按 2:1 摩尔比输出纯净氢气与氧气，支持四向端口独立配置。' },
          { k: 'gas_sep', icon: '🔬', name: '气体分离阀', cat: '制造', pwr: `-${formatPower(POWER_DEMAND.gas_sep)}`, spec: `${GAS_SEP_RATE_SLS}SL/s · 端口按气种筛选`, desc: '从混合气体中按各出口勾选的目标纯气(CO/CO₂/O₂/H₂/蒸汽/SO₂)精准分离出纯气与余气，不改变化学组成。' },
          { k: 'caster', icon: '🏗️', name: '铸造机', cat: '制造', pwr: `-${formatPower(POWER_DEMAND.caster)}`, spec: '2.0L 液态成型 · 实时物性计算', desc: '将任意单种或混合液态物质（金属、合金、水、液态 SO₂ 等）冷却凝固铸造成齿轮，实时计算熔点、强度与导电率。' },
          { k: 'assembler', icon: '⚙️', name: '组装机', cat: '制造', pwr: `-${formatPower(POWER_DEMAND.assembler)}`, spec: '电路板 / 智能核心 · 继承余温', desc: '将固态金属锭与铸造齿轮等中间件合成为电路板或智能核心，产物按质量加权继承入料温度。' },
          { k: 'belt', icon: '➡️', name: '传送带', cat: '物流', pwr: '0kW', spec: `${BELT_SPEED} 格/秒 · 暴露换热`, desc: '运送固态物品并与环境空气实时换热，支持滑动铺设与自动拐弯。' },
          { k: 'insulated_belt', icon: '🚇', name: '隧道传送带', cat: '物流', pwr: '0kW', spec: `${BELT_SPEED} 格/秒 · 完全隔热`, desc: '陶瓷保温隧道传送带，彻底隔绝带上物品与空气及周边建筑的热交换，保护低温铸件不融化、高温坯料不失温。' },
          { k: 'splitter', icon: '🔀', name: '分流器', cat: '物流', pwr: '0kW', spec: '3路轮流均分', desc: '将输入物品交替分配至前/左/右三个出口，可直接覆盖传送带。' },
          { k: 'merger', icon: '🔗', name: '合流器', cat: '物流', pwr: '0kW', spec: '6种调度模式', desc: '支持合流、同步、左/中/右优先与随机 6 种多路合流策略。' },
          { k: 'storage', icon: '📦', name: '缓存箱', cat: '物流', pwr: '0kW', spec: `容量 ${STORAGE_CAP} 件`, desc: '四向端口自由配置输入/输出，支持按项、自定义数量或一键清空。' },
          { k: 'packer', icon: '🎁', name: '打包机', cat: '物流', pwr: '0kW', spec: `最多 ${PACKER_MAX_ITEMS} 件/包 · 定时/定量 · 打包/解包切换`, desc: '将最多 16 个物品打包为 1 个货包，支持定时发包与定量发包；单机可随时切换解包模式。' },
          { k: 'bottler', icon: '🧴', name: '灌装机', cat: '物流', pwr: '0kW', spec: '10L液 / 100SL气 · 灌装/卸罐切换', desc: '将管道流体灌装为流体罐送上传送带，单机可随时切换卸罐模式将流体罐排回管道。' },
          { k: 'pipe', icon: '🧪', name: '低压管道', cat: '物流', pwr: '0kW', spec: `${PIPE_CAP_L}L · 耐压 ${LOW_MAX_BAR}bar`, desc: '输运低压液体或气体（气液互斥），支持管内水↔水蒸气零损渐进相变。' },
          { k: 'insulated_pipe', icon: '🧱', name: '隔热管道', cat: '物流', pwr: '0kW', spec: `${PIPE_CAP_L}L · 散热降为 1/18`, desc: '陶瓷保温夹套低压管道，大幅降低输送热损，适合长距离输运熔融金属与高温蒸汽。' },
          { k: 'hp_pipe', icon: '🟨', name: '高压管道', cat: '物流', pwr: '0kW', spec: `${PIPE_CAP_L}L · 耐压 ${HIGH_MAX_BAR}bar`, desc: '输运高压流体/气体（最高 80bar），不可直连低压管道。' },
          { k: 'valve', icon: '🎛️', name: '管道阀', cat: '物流', pwr: '0kW', spec: '开关 + 25%/50%/100% 节流', desc: '单向控流与节流阀门，可精准限制氧气流量以稳定触发限氧制 CO。' },
          { k: 'steam_trap', icon: '🚰', name: '疏水阀', cat: '物流', pwr: '0kW', spec: `${STEAM_TRAP_RATE_LS}L/s 自动疏水`, desc: '自动排出相邻管道中的冷凝液态水，彻底防止蒸汽管道液封堵塞。' },
          { k: 'bridge', icon: '🌉', name: '通用运输桥', cat: '物流', pwr: '0kW', spec: '十字立交 · 固/低压/高压通用', desc: '南北与东西双轴独立跨越，只要同一轴两端为同种传输方式（传送带、低压管或高压管）即自动直通，互不干扰。' },
          { k: 'tank', icon: '🛢️', name: '普通储罐', cat: '物流', pwr: '0kW', spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · 耐压 ${LOW_MAX_BAR}bar`, desc: '大容量多相缓冲与反应罐：支持多种固/液/气共存与罐内反应，可开启「泄压」仅放气至常压(0bar)而不漏液。' },
          { k: 'hp_tank', icon: '🔋', name: '高压储罐', cat: '物流', pwr: '0kW', spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · 耐压 ${HIGH_MAX_BAR}bar`, desc: '高压多相储罐与高压釜：支持多种固/液/气共存、高压反应与 CO₂/SO₂ 液化，可开启「泄压」仅放气至常压(0bar)。' },
          { k: 'tank_ext', icon: '🧱', name: '储罐扩展模块', cat: '物流(附属)', pwr: '0kW (无源)', spec: '扩容 / 承压 / 搅拌 3 模式', desc: '紧贴普通或高压储罐拼接，自动继承主罐压力等级，提供扩容(+2000L/+12固)、保温承压或搅拌加速(+35%反应速率)。' },
          { k: 'compressor', icon: '🗜️', name: '压缩机', cat: '物流', pwr: `-${formatPower(POWER_DEMAND.compressor)}`, spec: '低压→高压 · 绝热升温', desc: '将低压管网流体增压送入高压管网，压缩气体时遵循绝热压缩升温规律。' },
          { k: 'regulator', icon: '🌀', name: '减压阀', cat: '物流/电力', pwr: `最高 +${formatPower(REGULATOR_MAX_KW)}`, spec: '高压→低压 · 绝热降温', desc: '将高压流体降压送入低压管网，同时通过膨胀动能回收发电。' },
          { k: 'heat_pipe', icon: '🔥', name: '导热管', cat: '物流', pwr: '0kW', spec: '高效导热 · 不可运料 · 随距热损', desc: '专用高效导热管道，不运输固体或流体，不区分输入输出，所连机器接口固定为「导热」；热量始终由高温向低温传导，随距离有一定热量损失。' },
          { k: 'heat_exchanger', icon: '🌡️', name: '换热器', cat: '物流', pwr: '0kW', spec: '3态端口(导热通流/仅导热/关) · 气液换热', desc: '兼顾固体导热与低压气/液通流的双向换热核心，四面端口独立支持导热通流、仅导热或断开，内部流体与外界空气高速双向换热。' },
          { k: 'vent', icon: '💨', name: '排气口', cat: '物流', pwr: '0kW', spec: `${VENT_RATE_SLS}SL/s 排气`, desc: '将连通管道或反应腔气口的多余气体排入大气，防止系统憋压。' },
          { k: 'solar', icon: '☀️', name: '太阳能发电机', cat: '电力', pwr: `+${formatPower(SOLAR_OUTPUT)}`, spec: '持续稳定发电', desc: '零消耗基础电源，需经无线输电端或中继器并网。' },
          { k: 'cell', icon: '🔋', name: '电化学槽', cat: '电力', pwr: `最高 +${formatPower(CELL_MAX_KW)} / 充 -120kW`, spec: '4种涌现体系 · 电极12+12 · 液20L · 气1600SL', desc: '通用电化学反应外壳，按投入电极、电解液与气体自动涌现对应体系：Pb+PbO₂+H₂SO₄ 涌现可逆铅酸蓄电池(2.05V，+140/-120kW，自动调峰/强放/强充)；CH₃OH+O₂+酸/水(+载体) 涌现直接甲醇燃料电池(1.21V，+185kW)；H₂+O₂+酸/水(+载体) 涌现氢氧燃料电池(1.23V，+160kW)；Fe+Cu+H₂SO₄ 涌现铁-铜原电池(0.78V，+95kW并副产H₂)。前向箭头面排副产物，其余三面自由接传送带与管道。' },
          { k: 'turbine', icon: '🌀', name: '气轮发电机', cat: '电力', pwr: `最高 +${formatPower(TURBINE_MAX_KW)}`, spec: '气体 P≥0.4bar 或 T≥110°C', desc: '通入高压或高温气体，将气体压强动能与热焓转换为电能；纯水蒸气降温低于出口压力沸点时自动冷凝回水。' },
          { k: 'hydro_turbine', icon: '🌊', name: '水轮发电机', cat: '电力', pwr: `最高 +${formatPower(HYDRO_MAX_KW)}`, spec: '液态水 ΔP≥0.25bar', desc: '通入高压液态水，将水流压强动能转换为电能，前方可接低压管道回流或直排水域。' },
          { k: 'relay', icon: '📡', name: '无线中继器', cat: '电力', pwr: '0kW', spec: `联网半径 ${RELAY_RANGE} 格`, desc: '远距离桥接发电设施与无线输电端，不直接向生产机器供电。' },
          { k: 'terminal', icon: '⚡', name: '无线输电端', cat: '电力', pwr: '0kW', spec: `供电半径 ${TERMINAL_SUPPLY_RADIUS} 格`, desc: '圆形覆盖周边机器供电，并自动连接半径 6.5 格内的电力节点。' }
        ];

        for (const m of machineSpecs) {
          const cost = COSTS[m.k] ?? 0;
          list.push({
            id: 'mc_' + m.k,
            category: 'machine',
            tag: `🏭 ${m.cat}`,
            title: `${m.icon} ${m.name}`,
            badge: `$${cost} · ${m.pwr}`,
            badgeColor: m.pwr.includes('+') ? '#34d399' : m.pwr.includes('-') ? '#fbbf24' : '#94a3b8',
            sub: m.spec,
            searchText: `${m.name} ${m.cat} ${m.spec} ${m.desc} ${m.k} 机械 建筑`,
            renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">建造成本</span><span class="wiki-prop-v" style="color:#fbbf24;">$${cost}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">电力属性</span><span class="wiki-prop-v">${m.pwr}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">所属分类</span><span class="wiki-prop-v" style="font-family:inherit;">${m.cat}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">关键规格</span><span class="wiki-prop-v" style="font-family:inherit;">${m.spec}</span></div>
                </div>
                <div class="chain-row"><span class="chain-label">功能说明:</span><span>${m.desc}</span></div>
              </div>
            `
          });
        }
        return list;
      }

      function renderWikiTab() {
        const all = getWikiEntries();
        const q = wikiQuery.trim().toLowerCase();
        const filtered = all.filter(it => {
          if (wikiFilter !== 'all' && it.category !== wikiFilter) return false;
          if (!q) return true;
          return `${it.title} ${it.tag} ${it.sub} ${it.searchText}`.toLowerCase().includes(q);
        });

        const listEl = document.getElementById('dynamicWikiList');
        if (!listEl) return;
        if (filtered.length === 0) {
          listEl.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:18px 0;">未找到匹配的百科词条</div>`;
          return;
        }

        listEl.innerHTML = filtered.map(it => {
          const isExp = expandedWikiId === it.id;
          return `
            <div class="recipe-card ${isExp ? 'expanded' : ''}" data-wid="${it.id}">
              <div class="recipe-card-top">
                <div class="recipe-left">
                  <div class="recipe-meta-row">
                    <span class="machine-tag">${it.tag}</span>
                    <span>${isExp ? '▾ 收起' : '▸ 展开属性' + (it.category === 'fluid' || it.category === 'solid' ? '/曲线' : '')}</span>
                  </div>
                  <div class="recipe-formula" style="font-weight:800;">${it.title}</div>
                  <div style="font-size:11px;color:#93a4c3;margin-top:2px;">${it.sub}</div>
                </div>
                <div class="recipe-val" style="color:${it.badgeColor};font-size:11px;white-space:nowrap;">${it.badge}</div>
              </div>
              ${isExp ? it.renderDetail() : ''}
            </div>
          `;
        }).join('');

        listEl.querySelectorAll('.recipe-card').forEach(card => {
          card.addEventListener('click', () => {
            const id = card.dataset.wid;
            expandedWikiId = expandedWikiId === id ? null : id;
            renderWikiTab();
          });
        });
      }

      function switchGuideTab(tab) {
        activeGuideTab = tab;
        document.querySelectorAll('#guideTabs .guide-tab').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.tab === tab);
        });
        document.getElementById('panelGoals').classList.toggle('active', tab === 'goals');
        document.getElementById('panelRecipes').classList.toggle('active', tab === 'recipes');
        document.getElementById('panelWiki').classList.toggle('active', tab === 'wiki');
        document.getElementById('panelGuide').classList.toggle('active', tab === 'guide');
        if (tab === 'goals') renderGoalsTab();
        else if (tab === 'recipes') renderRecipesTab();
        else if (tab === 'wiki') renderWikiTab();
        else renderGuideTab();
      }

      function openGuideModal(tab = 'recipes') {
        recipesModal.classList.add('show');
        switchGuideTab(tab);
      }

      function openRecipeDetail(itemId) {
        recipeFilter = 'all';
        recipeQuery = '';
        document.getElementById('recipeSearch').value = '';
        document.querySelectorAll('#recipeFilters .filter-pill').forEach(p => {
          p.classList.toggle('active', p.dataset.filter === 'all');
        });
        expandedRecipeId = itemId;
        switchGuideTab('recipes');
      }

      document.getElementById('btnRecipes').addEventListener('click', () => {
        ensureAudio();
        openGuideModal('recipes');
      });
      document.getElementById('orderBar').addEventListener('click', () => {
        ensureAudio();
        openGuideModal('goals');
      });
      document.getElementById('btnRefreshContracts')?.addEventListener('click', () => { ensureAudio(); refreshFreeContracts(true); });
      document.getElementById('closeRecipes').addEventListener('click', () => {
        recipesModal.classList.remove('show');
      });
      recipesModal.addEventListener('click', (e) => {
        if (e.target === recipesModal) recipesModal.classList.remove('show');
      });
      document.querySelectorAll('#guideTabs .guide-tab').forEach(btn => {
        btn.addEventListener('click', () => switchGuideTab(btn.dataset.tab));
      });
      document.querySelectorAll('#recipeFilters .filter-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          recipeFilter = pill.dataset.filter;
          document.querySelectorAll('#recipeFilters .filter-pill').forEach(p => {
            p.classList.toggle('active', p.dataset.filter === recipeFilter);
          });
          renderRecipesTab();
        });
      });
      document.getElementById('recipeSearch').addEventListener('input', (e) => {
        recipeQuery = e.target.value;
        renderRecipesTab();
      });
      document.querySelectorAll('#wikiFilters .filter-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          wikiFilter = pill.dataset.filter;
          document.querySelectorAll('#wikiFilters .filter-pill').forEach(p => {
            p.classList.toggle('active', p.dataset.filter === wikiFilter);
          });
          renderWikiTab();
        });
      });
      document.getElementById('wikiSearch').addEventListener('input', (e) => {
        wikiQuery = e.target.value;
        renderWikiTab();
      });

      const seedModal = document.getElementById('seedModal');
      const seedInput = document.getElementById('seedInput');
      function openSeedModal() {
        document.getElementById('currentSeedLabel').textContent = mapSeed;
        document.getElementById('currentBiomeLabel').textContent = currentBiome.name;
        seedInput.value = mapSeed;
        seedModal.classList.add('show');
      }
      document.getElementById('btnSeed').addEventListener('click', () => {
        ensureAudio();
        openSeedModal();
      });
      document.getElementById('closeSeed').addEventListener('click', () => {
        seedModal.classList.remove('show');
      });
      document.getElementById('cancelSeed').addEventListener('click', () => {
        seedModal.classList.remove('show');
      });
      seedModal.addEventListener('click', (e) => {
        if (e.target === seedModal) seedModal.classList.remove('show');
      });
      document.getElementById('btnRollSeed').addEventListener('click', () => {
        ensureAudio();
        seedInput.value = randomSeedString();
        sfxRotate();
      });
      document.getElementById('btnCopySeed').addEventListener('click', () => {
        const text = mapSeed;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => showToast('已复制种子：' + text)).catch(() => {
            fallbackCopy(text);
          });
        } else {
          fallbackCopy(text);
        }
      });
      function fallbackCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); showToast('已复制种子：' + text); } catch (_) { showToast('种子：' + text); }
        document.body.removeChild(ta);
      }
      document.getElementById('btnApplySeed').addEventListener('click', () => {
        ensureAudio();
        const chosen = seedInput.value.trim() || randomSeedString();
        setupStarterFactory(chosen);
        centerCamera(1);
        saveGame();
        updateHUD();
        updateInspector();
        render();
        seedModal.classList.remove('show');
        sfxOrder();
        showToast(`🗺️ 已生成新地图（${mapSeed} · ${currentBiome.name}）`);
      });

      const saveModal = document.getElementById('saveModal');
      const exportBox = document.getElementById('exportBox');
      const importBox = document.getElementById('importBox');
      const exportMeta = document.getElementById('exportMeta');

      async function refreshExportCode() {
        exportMeta.textContent = '生成中...';
        const code = await encodeSaveString();
        exportBox.value = code;
        exportMeta.textContent = `${code.length} 字符 · v${GAME_VERSION}`;
      }

      document.getElementById('btnSave').addEventListener('click', () => {
        ensureAudio();
        importBox.value = '';
        saveModal.classList.add('show');
        refreshExportCode();
      });
      document.getElementById('closeSave').addEventListener('click', () => {
        saveModal.classList.remove('show');
      });
      document.getElementById('closeSaveFooter').addEventListener('click', () => {
        saveModal.classList.remove('show');
      });
      saveModal.addEventListener('click', (e) => {
        if (e.target === saveModal) saveModal.classList.remove('show');
      });
      document.getElementById('btnRefreshSave').addEventListener('click', () => {
        ensureAudio();
        refreshExportCode();
        sfxRotate();
      });
      exportBox.addEventListener('click', () => {
        exportBox.select();
      });
      document.getElementById('btnCopySave').addEventListener('click', () => {
        const text = exportBox.value;
        if (!text) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => showToast(`已复制存档码（${text.length} 字符）`)).catch(() => {
            fallbackCopy(text);
          });
        } else {
          fallbackCopy(text);
        }
      });
      document.getElementById('btnClearImport').addEventListener('click', () => {
        importBox.value = '';
        importBox.focus();
      });
      document.getElementById('btnImportSave').addEventListener('click', async () => {
        ensureAudio();
        const raw = importBox.value.trim();
        if (!raw) {
          showToast('请先粘贴存档字符串');
          return;
        }
        try {
          const info = await decodeAndApplySaveString(raw);
          saveModal.classList.remove('show');
          sfxOrder();
          showToast(`✅ 导入成功（v${info.version} · 种子 ${info.seed}）`);
        } catch (err) {
          sfxDemolish();
          showToast('❌ ' + (err && err.message ? err.message : '导入失败'));
        }
      });

      const resetModal = document.getElementById('resetModal');
      document.getElementById('btnReset').addEventListener('click', () => {
        saveModal.classList.remove('show');
        resetModal.classList.add('show');
      });
      document.getElementById('closeReset').addEventListener('click', () => {
        resetModal.classList.remove('show');
      });
      document.getElementById('cancelReset').addEventListener('click', () => {
        resetModal.classList.remove('show');
      });
      resetModal.addEventListener('click', (e) => {
        if (e.target === resetModal) resetModal.classList.remove('show');
      });
      document.getElementById('confirmReset').addEventListener('click', () => {
        setupStarterFactory(randomSeedString());
        centerCamera(1);
        saveGame();
        updateHUD();
        updateInspector();
        resetModal.classList.remove('show');
        showToast(`🗺️ 已开启新随机地图（${mapSeed} · ${currentBiome.name}）`);
      });

      // Helper: trigger Level 1 bottom dock category by index/name (matching exact left-to-right order)
      function openPrimaryMenuCat(cat) {
        ensureAudio();
        if (cat === 'pan') {
          selectTool('pan');
          sfxRotate();
          return;
        }
        if (cat === 'demolish') {
          selectTool('demolish');
          sfxRotate();
          return;
        }
        const items = MENU_CATEGORIES[cat];
        if (!items || items.length === 0) return;
        activeMenuCat = cat;
        if (!items.some(it => it.tool === activeTool)) {
          selectTool(items[0].tool);
        } else {
          syncMenuUI();
        }
        sfxRotate();
      }

      // Helper: PC right-click closes open inspector and/or cancels active tool back to 视角(pan)
      function handleRightClickCancel() {
        let acted = false;
        if (selectedCell || selectedTerrain) {
          selectedCell = null;
          selectedTerrain = null;
          updateInspector();
          acted = true;
        }
        if (boxSelection || boxSelecting) {
          clearBoxSelection();
          acted = true;
        }
        if (activeTool !== 'pan') {
          selectTool('pan');
          acted = true;
        }
        if (acted) {
          ensureAudio();
          sfxRotate();
          render();
        }
      }

      // Right-click hold-to-demolish state (pan mode only, supports continuous demolish while held)
      let rightButtonDown = false;
      let rightDemolishTimer = null;
      let rightDemolishTile = null;
      let rightDemolishStartTs = 0;
      let rightDemolishDuration = 380;
      let rightDemolishRingDelay = 100;
      let rightDemolishDone = false;

      function cancelRightDemolish() {
        if (rightDemolishTimer) {
          clearTimeout(rightDemolishTimer);
          rightDemolishTimer = null;
        }
        rightDemolishTile = null;
      }

      function startRightDemolishAt(tx, ty) {
        cancelRightDemolish();
        if (activeTool !== 'pan' || !inBounds(tx, ty) || isHub(tx, ty) || !grid[ty][tx]) return;
        ensureAudio();
        rightDemolishDuration = rightDemolishDone ? 180 : 380;
        rightDemolishRingDelay = rightDemolishDone ? 20 : 100;
        rightDemolishTile = { x: tx, y: ty };
        rightDemolishStartTs = performance.now();
        rightDemolishTimer = setTimeout(() => {
          if (!rightDemolishTile) return;
          const { x, y } = rightDemolishTile;
          cancelRightDemolish();
          if (rightButtonDown && activeTool === 'pan' && inBounds(x, y) && !isHub(x, y) && grid[y][x]) {
            demolishAt(x, y);
            updateInspector();
            render();
            rightDemolishDone = true;
          }
        }, rightDemolishDuration);
      }

      // Suppress browser default right-click context menu & bind PC right-click cancel/close or continuous hold-to-demolish
      document.addEventListener('contextmenu', (e) => {
        e.preventDefault();
      });
      window.addEventListener('pointerdown', (e) => {
        if (e.button !== 2) return;
        e.preventDefault();
        rightDemolishDone = false;
        cancelRightDemolish();

        // In 视角(pan) mode with no tool held, right-click holding on a building (or sweeping across buildings) demolishes them continuously
        if (activeTool === 'pan' && e.target === canvas) {
          rightButtonDown = true;
          const tile = getTileFromEvent(e);
          if (tile && inBounds(tile.x, tile.y) && !isHub(tile.x, tile.y) && grid[tile.y][tile.x]) {
            startRightDemolishAt(tile.x, tile.y);
            return;
          }
        }
        handleRightClickCancel();
      });
      window.addEventListener('pointermove', (e) => {
        if (!rightButtonDown || activeTool !== 'pan') return;
        const tile = getTileFromEvent(e);
        if (rightDemolishTile) {
          if (!tile || tile.x !== rightDemolishTile.x || tile.y !== rightDemolishTile.y) {
            cancelRightDemolish();
          }
        }
        if (!rightDemolishTile && tile && inBounds(tile.x, tile.y) && !isHub(tile.x, tile.y) && grid[tile.y][tile.x]) {
          startRightDemolishAt(tile.x, tile.y);
        }
      });
      window.addEventListener('pointerup', (e) => {
        if (e.button !== 2) return;
        const wasHolding = rightButtonDown;
        rightButtonDown = false;
        const wasCharging = !!rightDemolishTimer;
        cancelRightDemolish();
        if (wasHolding && wasCharging && !rightDemolishDone) {
          handleRightClickCancel();
        }
      });
      window.addEventListener('pointercancel', () => {
        rightButtonDown = false;
        cancelRightDemolish();
      });
      window.addEventListener('blur', () => {
        rightButtonDown = false;
        cancelRightDemolish();
      });

      // Keyboard shortcuts for PC: 1-6 match Level 1 dock menus (视角/生产/制造/物流/电力/拆除), E/R rotate
      window.addEventListener('keydown', (e) => {
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;

        if (e.key === 'p' || e.key === 'P') {
          showPowerOverlay = !showPowerOverlay;
          sfxRotate();
          updateHUD();
          render();
        } else if (e.key === 'e' || e.key === 'E' || e.key === 'r' || e.key === 'R') {
          placeDir = (placeDir + 1) % 4;
          sfxRotate();
          updateHUD();
          render();
        } else if (e.key === 'Escape') {
          handleRightClickCancel();
        } else if (e.key === ' ') {
          e.preventDefault();
          paused = !paused;
          updateHUD();
        } else if (e.key === '1' || e.key === 'v' || e.key === 'V') openPrimaryMenuCat('pan');
        else if (e.key === '2') openPrimaryMenuCat('prod');
        else if (e.key === '3') openPrimaryMenuCat('craft');
        else if (e.key === '4') openPrimaryMenuCat('logistics');
        else if (e.key === '5') openPrimaryMenuCat('power');
        else if (e.key === '6' || e.key === 'x' || e.key === 'X') openPrimaryMenuCat('demolish');
      });

