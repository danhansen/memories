import type Hls from 'hls.js';

/** Limit accelerated Auto playback to renditions the connection can sustain. */
export function playbackRateAwareHls(HlsClass: typeof Hls): typeof Hls {
  return class extends HlsClass {
    private get acceleratedAuto() {
      return Math.abs(this.media?.playbackRate ?? 1) > 1 && this.autoLevelEnabled;
    }

    override get maxAutoLevel(): number {
      const max = super.maxAutoLevel;
      if (max <= 0 || !this.acceleratedAuto) return max;

      // Keep the estimator in network bits/s. The ladder is in bits/s of media.
      const budget = this.bandwidthEstimate / Math.abs(this.media!.playbackRate);
      if (!Number.isFinite(budget) || budget <= 0) return max;

      const current = this.loadLevel;
      const floor = Math.min(max, this.minAutoLevel);
      const { abrBandWidthFactor, abrBandWidthUpFactor } = this.config;
      for (let index = max; index > floor; index--) {
        const headroom = current >= 0 && index > current ? abrBandWidthUpFactor : abrBandWidthFactor;
        if ((this.levels[index]?.maxBitrate ?? Infinity) <= budget * headroom) return index;
      }
      return floor;
    }

    // A forced or cached Auto choice can predate a playback speed change.
    private limitRate(level: number) {
      if (!this.acceleratedAuto || level < 0) return level;
      const max = this.maxAutoLevel;
      return max < 0 ? level : Math.min(level, max);
    }

    override get firstAutoLevel(): number {
      return this.limitRate(super.firstAutoLevel);
    }

    override get nextAutoLevel(): number {
      return this.limitRate(super.nextAutoLevel);
    }

    override set nextAutoLevel(level: number) {
      super.nextAutoLevel = level;
    }
  };
}
