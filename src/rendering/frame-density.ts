// Count actual animation frames, independent of factory time and game speed.
// A single expensive frame (e.g. baking a new zoom band) must not drop quality.
export class FrameDensity {
  private full = 1
  private previous = 0
  private elapsed = 0
  private frames = 0
  private streak = 0
  private reduced = false
  private recoverySeconds = 8

  sample(now: number, full: number, paused: boolean) {
    const dt = now - this.previous
    this.previous = now
    if (paused || full < 1.3 || full !== this.full) {
      this.full = full
      this.elapsed = this.frames = this.streak = 0
      this.reduced = false
      this.recoverySeconds = 8
      return full
    }
    if (dt <= 0 || dt > 250) {
      // Ignore gaps from background tabs or a suspended device.
      this.elapsed = this.frames = this.streak = 0
    } else {
      this.elapsed += dt
      this.frames++
      if (this.elapsed >= 1000) {
        const fps = (this.frames * 1000) / this.elapsed
        const change = this.reduced ? fps >= 55 : fps < 36
        this.streak = change ? this.streak + 1 : 0
        this.elapsed = this.frames = 0
        if (this.streak >= (this.reduced ? this.recoverySeconds : 2)) {
          this.reduced = !this.reduced
          this.streak = 0
          // If only the lower density can sustain smooth frames, space out
          // subsequent attempts to restore the full backing store.
          if (!this.reduced) this.recoverySeconds = Math.min(64, this.recoverySeconds * 2)
        }
      }
    }
    return this.reduced ? Math.min(2, Math.max(1, full * 0.75)) : full
  }
}
