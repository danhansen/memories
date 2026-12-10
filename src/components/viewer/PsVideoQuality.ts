import type Hls from 'hls.js';
import { config, setConfig } from '@services/user-config';
import type { QualityOption, VideoController } from '@typings';

/** Internal quality hooks stored directly on the video element. */
interface QualityHooks extends HTMLVideoElement {
  _qualitySelected: string;
  _qualityHls?: Hls;
  _qualityHlsOnManifestParsed?: () => void;
  _qualityHlsOnLevelSwitched?: () => void;
}

/** The direct rendition uses the source resolution and normally stream-copies. */
export function originalHlsLevel(hls: Hls) {
  return hls.levels.findIndex((level) => /(?:^|\/)direct\.m3u8(?:\?|$)/.test(level.uri));
}

function buildHlsQualityList(hls: Hls) {
  const original = originalHlsLevel(hls);
  return hls.levels
    .map((level, index) => ({
      id: index === original ? 'original' : `${level.height}:${level.bitrate}`,
      size: level.height,
      bitrate: level.bitrate,
      index,
    }))
    .filter((option) => option.size > 0)
    .sort((a, b) => b.size - a.size || b.bitrate - a.bitrate);
}

function syncHlsQualitySelection(video: HTMLVideoElement) {
  const hooks = video as QualityHooks;
  const hls = hooks._qualityHls;
  if (!hls) return;

  let selected = 'auto';
  if (!hls.autoLevelEnabled) {
    const list = buildHlsQualityList(hls);
    const selOpt = list.find((o) => o.index === hls.currentLevel);
    selected = selOpt?.id ?? 'auto';
  }

  if (selected !== hooks._qualitySelected) {
    hooks._qualitySelected = selected;
    video.dispatchEvent(new CustomEvent('quality-selected'));
  }
}

function selectHlsQuality(video: HTMLVideoElement, id: string) {
  const hooks = video as QualityHooks;
  const hls = hooks._qualityHls;
  if (!hls) return;

  if (id === 'auto') {
    setConfig('video_quality_pixels', 0);
    if (!hls.autoLevelEnabled) {
      hls.currentLevel = -1;
    }
    hooks._qualitySelected = 'auto';
    return;
  }

  const option = buildHlsQualityList(hls).find((o) => o.id === id);
  if (!option) return;

  const level = hls.levels[option.index];
  setConfig('video_quality_pixels', id === 'original' ? -1 : level.width * level.height);

  if (hls.currentLevel === option.index) {
    // If the selected level is already playing, just pin it
    // without flushing the current playing buffer.
    hls.nextLevel = option.index;
  } else {
    hls.currentLevel = option.index;
  }
  hooks._qualitySelected = id;
}

/** Level index closest in pixel count to the user's last pinned quality, or -1. */
export function preferredHlsLevel(hls: Hls) {
  const target = config.video_quality_pixels;
  if (target === -1) return originalHlsLevel(hls);
  if (target <= 0) return -1;
  const original = originalHlsLevel(hls);
  const diff = (i: number) => Math.abs(hls.levels[i].width * hls.levels[i].height - target);
  return hls.levels.reduce((best, _, i) => (i !== original && (best === -1 || diff(i) < diff(best)) ? i : best), -1);
}

export function attachVideoQualityHlsJs(video: HTMLVideoElement | null, hls: Hls) {
  if (!video) {
    console.error('PsVideoQuality: video element not found for quality setup');
    return;
  }

  detachVideoQuality(video);

  const hooks = video as QualityHooks;
  hooks._qualityHls = hls;
  hooks._qualitySelected = 'auto';
  hooks._qualityHlsOnManifestParsed = () => {
    syncHlsQualitySelection(video);
    video.dispatchEvent(new CustomEvent('quality-list'));
  };
  hooks._qualityHlsOnLevelSwitched = () => {
    syncHlsQualitySelection(video);
    video.dispatchEvent(new CustomEvent('quality-list'));
  };

  const { Events } = hls.constructor as typeof Hls;
  hls.on(Events.MANIFEST_PARSED, hooks._qualityHlsOnManifestParsed);
  hls.on(Events.LEVEL_SWITCHED, hooks._qualityHlsOnLevelSwitched);

  Object.defineProperty(video, 'currentQuality', {
    configurable: true,
    get: () => hooks._qualitySelected ?? 'auto',
    set: (id: string) => selectHlsQuality(video, id),
  });

  Object.defineProperty(video, 'qualityList', {
    configurable: true,
    get: (): QualityOption[] => {
      if (!hooks._qualityHls) return [];
      const hls = hooks._qualityHls;
      const levels = buildHlsQualityList(hls);
      const current = levels.find((level) => level.index === hls.currentLevel);
      return [{ id: 'auto', size: current?.size ?? -1 }, ...levels];
    },
  });

  syncHlsQualitySelection(video);
  video.dispatchEvent(new CustomEvent('quality-list'));
}

export function detachVideoQuality(video: VideoController | null | undefined) {
  if (!video) return;
  const hooks = video as QualityHooks;

  if (hooks._qualityHls) {
    try {
      const { Events } = hooks._qualityHls.constructor as typeof Hls;
      if (hooks._qualityHlsOnManifestParsed) {
        hooks._qualityHls.off(Events.MANIFEST_PARSED, hooks._qualityHlsOnManifestParsed);
      }
      if (hooks._qualityHlsOnLevelSwitched) {
        hooks._qualityHls.off(Events.LEVEL_SWITCHED, hooks._qualityHlsOnLevelSwitched);
      }
    } catch {
      // hls instance may already be destroyed
    }
  }

  delete hooks._qualityHls;
  delete hooks._qualityHlsOnManifestParsed;
  delete hooks._qualityHlsOnLevelSwitched;
  const fields = video as unknown as Record<string, unknown>;
  delete fields._qualitySelected;
  delete fields.currentQuality;
  delete fields.qualityList;
  video.dispatchEvent(new CustomEvent('quality-list'));
}
