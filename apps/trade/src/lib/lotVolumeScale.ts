export const LOT_VOLUME_MIN = 0.01;
export const LOT_VOLUME_MAX = 100;
export const LOT_VOLUME_DEFAULT = 0.1;
export const LOT_VOLUME_SLIDER_MAX = 1_000;

export interface LotVolumeMarker {
  volume: number;
  position: number;
  label: string;
}

interface LotVolumeAnchor {
  volume: number;
  position: number;
}

function assertBounds(min: number, max: number): void {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) {
    throw new RangeError("Lot volume limits must be finite, positive, and ordered.");
  }
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) throw new RangeError("Slider values must be finite numbers.");
  return Math.min(max, Math.max(min, value));
}

function anchorsFor(min: number, max: number): LotVolumeAnchor[] {
  assertBounds(min, max);
  const volumes = [...new Set([min, 0.1, 9, 10, max].filter((volume) => volume >= min && volume <= max))];
  if (volumes[0] !== min) volumes.unshift(min);
  if (volumes.at(-1) !== max) volumes.push(max);
  return volumes.map((volume, index) => ({
    volume,
    position: volumes.length === 1 ? 0 : (index / (volumes.length - 1)) * LOT_VOLUME_SLIDER_MAX,
  }));
}

export function lotVolumeSliderMarkers(
  min = LOT_VOLUME_MIN,
  max = LOT_VOLUME_MAX,
): LotVolumeMarker[] {
  return anchorsFor(min, max).map(({ volume, position }) => ({
    volume,
    position,
    label: String(volume),
  }));
}

export const LOT_VOLUME_SLIDER_MARKERS = lotVolumeSliderMarkers();

export function lotVolumeToSliderPosition(
  volume: number,
  min = LOT_VOLUME_MIN,
  max = LOT_VOLUME_MAX,
): number {
  const boundedVolume = clamp(volume, min, max);
  const anchors = anchorsFor(min, max);
  for (let index = 1; index < anchors.length; index += 1) {
    const lower = anchors[index - 1]!;
    const upper = anchors[index]!;
    if (boundedVolume > upper.volume) continue;
    const ratio = (boundedVolume - lower.volume) / (upper.volume - lower.volume);
    return Math.round(lower.position + ratio * (upper.position - lower.position));
  }
  return LOT_VOLUME_SLIDER_MAX;
}

export function lotVolumeFromSliderPosition(
  position: number,
  min = LOT_VOLUME_MIN,
  max = LOT_VOLUME_MAX,
): number {
  const boundedPosition = clamp(position, 0, LOT_VOLUME_SLIDER_MAX);
  const anchors = anchorsFor(min, max);
  for (let index = 1; index < anchors.length; index += 1) {
    const lower = anchors[index - 1]!;
    const upper = anchors[index]!;
    if (boundedPosition > upper.position) continue;
    const ratio = (boundedPosition - lower.position) / (upper.position - lower.position);
    const rawVolume = lower.volume + ratio * (upper.volume - lower.volume);
    const step = upper.volume <= 0.1 ? 0.01 : upper.volume <= 10 ? 0.1 : 1;
    const steps = Math.round((rawVolume - lower.volume) / step);
    return Number(clamp(lower.volume + steps * step, min, max).toFixed(4));
  }
  return max;
}

export function nextLotVolume(
  volume: number,
  direction: -1 | 1,
  min = LOT_VOLUME_MIN,
  max = LOT_VOLUME_MAX,
): number {
  assertBounds(min, max);
  const boundedVolume = clamp(volume, min, max);
  const step = direction > 0
    ? boundedVolume < 0.1 ? 0.01 : boundedVolume < 10 ? 0.1 : 1
    : boundedVolume <= 0.1 ? 0.01 : boundedVolume <= 10 ? 0.1 : 1;
  const next = clamp(boundedVolume + direction * step, min, max);
  return Number(next.toFixed(4));
}
