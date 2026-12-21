      // ===== Main Loop =====
      let rafId = null;
      let lastFrame = 0;
      const FIXED_SIM_DT = 1 / 30;
      let simAccum = 0;

      function loop(ts) {
        try {
          if (!lastFrame) lastFrame = ts;
          const rawDt = Math.min(0.1, Math.max(0, (ts - lastFrame) / 1000));
          lastFrame = ts;

          if (!paused) {
            simAccum = Math.min(simAccum + rawDt * speedMult, FIXED_SIM_DT * 6 * Math.max(1, speedMult));
            let steps = 0;
            const maxSteps = 6 * Math.max(1, speedMult);
            while (simAccum >= FIXED_SIM_DT && steps < maxSteps) {
              stepSimulation(FIXED_SIM_DT);
              simAccum -= FIXED_SIM_DT;
              steps++;
            }
          } else {
            simAccum = 0;
          }
          stepParticles(Math.min(0.05, rawDt));
          render();
          renderTankObserveView(Math.min(0.05, rawDt));
        } catch (err) {
          console.error('[loop]', err);
        } finally {
          rafId = requestAnimationFrame(loop);
        }
      }

      window.addEventListener('resize', resizeCanvas);
      let stageResizeObserver = null;

      window.onload = () => {
        if (!loadGame()) {
          setupStarterFactory(randomSeedString());
          saveGame();
        }
        selectTool('pan');
        updateHUD();
        resizeCanvas();
        if (typeof ResizeObserver !== 'undefined' && !stageResizeObserver) {
          stageResizeObserver = new ResizeObserver(() => resizeCanvas());
          stageResizeObserver.observe(stageWrap);
        }
        if (rafId) cancelAnimationFrame(rafId);
        lastFrame = 0;
        simAccum = 0;
        rafId = requestAnimationFrame(loop);
      };
    })();
