import type { ScenePalette, UploadedPhotoSeed } from '../flight/types';

export interface CropRect {
  sx: number;
  sy: number;
  sWidth: number;
  sHeight: number;
}

export const GENIE_MAX_IMAGE_BYTES = 44_000;

/**
 * Computes a centered 16:9 crop rectangle inside an arbitrary source image size.
 */
export function computeCenterCropRect(
  srcWidth: number,
  srcHeight: number,
  targetAspect = 16 / 9,
): CropRect {
  if (srcWidth <= 0 || srcHeight <= 0) {
    throw new Error('Source image dimensions must be positive');
  }
  const srcAspect = srcWidth / srcHeight;
  if (srcAspect > targetAspect) {
    const sWidth = Math.round(srcHeight * targetAspect);
    const sx = Math.round((srcWidth - sWidth) / 2);
    return { sx, sy: 0, sWidth, sHeight: srcHeight };
  }
  const sHeight = Math.round(srcWidth / targetAspect);
  const sy = Math.round((srcHeight - sHeight) / 2);
  return { sx: 0, sy, sWidth: srcWidth, sHeight };
}

export function estimateBase64ByteLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
  );
}

function sampleRegionAverage(
  data: Uint8ClampedArray,
  width: number,
  yStart: number,
  yEnd: number,
): { r: number; g: number; b: number } {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let y = yStart; y < yEnd; y += 4) {
    for (let x = 0; x < width; x += 6) {
      const idx = (y * width + x) * 4;
      r += data[idx];
      g += data[idx + 1];
      b += data[idx + 2];
      count += 1;
    }
  }
  if (count === 0) return { r: 24, g: 38, b: 64 };
  return { r: r / count, g: g / count, b: b / count };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for aerial preparation.'));
    img.src = src;
  });
}

/**
 * Crops any uploaded File or local image URL to 16:9, extracts a 3-band atmospheric
 * palette for the 3D simulator, and compresses JPEG base64 under GENIE_MAX_IMAGE_BYTES.
 */
export async function prepareSeedImage(
  source: File | string,
  fileNameOverride?: string,
): Promise<UploadedPhotoSeed> {
  const objectUrl = typeof source === 'string' ? source : URL.createObjectURL(source);
  const fileName =
    fileNameOverride ?? (typeof source === 'string' ? 'scene-reference.jpg' : source.name);

  try {
    const img = await loadImageElement(objectUrl);
    const crop = computeCenterCropRect(img.naturalWidth || img.width, img.naturalHeight || img.height);

    const targetW = 640;
    const targetH = 360;
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D canvas context unavailable for image compression.');
    }

    ctx.drawImage(
      img,
      crop.sx,
      crop.sy,
      crop.sWidth,
      crop.sHeight,
      0,
      0,
      targetW,
      targetH,
    );

    const pixels = ctx.getImageData(0, 0, targetW, targetH).data;
    const topAvg = sampleRegionAverage(pixels, targetW, 0, Math.floor(targetH * 0.35));
    const midAvg = sampleRegionAverage(pixels, targetW, Math.floor(targetH * 0.35), Math.floor(targetH * 0.65));
    const botAvg = sampleRegionAverage(pixels, targetW, Math.floor(targetH * 0.65), targetH);

    const palette: ScenePalette = {
      skyTop: rgbToHex(topAvg.r * 0.72, topAvg.g * 0.76, topAvg.b * 0.85),
      horizon: rgbToHex(midAvg.r, midAvg.g, midAvg.b),
      groundTint: rgbToHex(botAvg.r * 0.65, botAvg.g * 0.65, botAvg.b * 0.7),
      accentLight: '#f59e0b',
    };

    let quality = 0.82;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    let base64Jpeg = dataUrl.split(',')[1] ?? '';
    let byteLength = estimateBase64ByteLength(base64Jpeg);

    while (byteLength > GENIE_MAX_IMAGE_BYTES && quality > 0.25) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      base64Jpeg = dataUrl.split(',')[1] ?? '';
      byteLength = estimateBase64ByteLength(base64Jpeg);
    }

    // If still above limit, step down resolution cleanly to 480x270
    if (byteLength > GENIE_MAX_IMAGE_BYTES) {
      canvas.width = 480;
      canvas.height = 270;
      ctx.drawImage(
        img,
        crop.sx,
        crop.sy,
        crop.sWidth,
        crop.sHeight,
        0,
        0,
        480,
        270,
      );
      dataUrl = canvas.toDataURL('image/jpeg', 0.68);
      base64Jpeg = dataUrl.split(',')[1] ?? '';
      byteLength = estimateBase64ByteLength(base64Jpeg);
    }

    return {
      fileName,
      base64Jpeg,
      dataUrl,
      byteLength,
      width: canvas.width,
      height: canvas.height,
      palette,
    };
  } finally {
    if (typeof source !== 'string') {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
