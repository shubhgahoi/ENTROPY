const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export function compressImageFileToDataUrl(
  file: File,
  maxDimension = 1280,
  quality = 0.85
): Promise<string> {
  return new Promise((resolve, reject) => {
    const fileType = (file.type || '').toLowerCase();
    if (fileType && !ALLOWED_IMAGE_MIMES.has(fileType)) {
      reject(new Error('Photo must be PNG, JPEG, or WebP.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected photo.'));
    reader.onload = () => {
      const rawResult = reader.result;
      if (typeof rawResult !== 'string') {
        reject(new Error('Invalid photo encoding.'));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error('Unable to decode selected photo.'));
      img.onload = () => {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) {
          resolve(rawResult);
          return;
        }

        const needsResize =
          width > maxDimension || height > maxDimension || file.size > 1.5 * 1024 * 1024;
        if (!needsResize && ['image/jpeg', 'image/png', 'image/webp'].includes(fileType)) {
          resolve(rawResult);
          return;
        }

        const scale = Math.min(1, maxDimension / Math.max(width, height));
        const targetW = Math.max(1, Math.round(width * scale));
        const targetH = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawResult);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const outDataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(outDataUrl);
      };
      img.src = rawResult;
    };
    reader.readAsDataURL(file);
  });
}

export function captureVideoFrameToDataUrl(
  video: HTMLVideoElement,
  maxDimension = 1280,
  quality = 0.86
): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const scale = Math.min(1, maxDimension / Math.max(vw, vh));
  const targetW = Math.max(1, Math.round(vw * scale));
  const targetH = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, targetW, targetH);
  return canvas.toDataURL('image/jpeg', quality);
}
