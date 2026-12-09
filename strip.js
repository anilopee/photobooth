// Coordinates are the inner paths of Group 75-1.svg in its original viewBox.
export const SLOT_TOPS = [23.7876, 166.575, 309.364];
export const STRIP_HEIGHT = 506;
const STRIP_WIDTH = 196;
const SLOT_LEFT = 26.3906;
const SLOT_WIDTH = 142.6104;
export const SLOT_HEIGHT = 112.728;
const EXPORT_SCALE = 4;

let outlinePromise;

export function loadOutline() {
  outlinePromise ??= (async () => {
    const response = await fetch('иконки/картинки с интерфейса/Group 75-1.svg');
    if (!response.ok) throw new Error('Не удалось загрузить рамку фотополоски');

    const svg = (await response.text()).replaceAll(' fill="black"', '');
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const outline = new Image();
      outline.src = url;
      await outline.decode();
      return outline;
    } finally {
      URL.revokeObjectURL(url);
    }
  })().catch(error => {
    outlinePromise = undefined;
    throw error;
  });

  return outlinePromise;
}

export function captureFrame(video) {
  const photo = document.createElement('canvas');
  photo.width = Math.round(SLOT_WIDTH * EXPORT_SCALE);
  photo.height = Math.round(SLOT_HEIGHT * EXPORT_SCALE);
  const context = photo.getContext('2d', { alpha: false });

  const ratio = photo.width / photo.height;
  const width = Math.min(video.videoWidth, video.videoHeight * ratio);
  const height = Math.min(video.videoHeight, video.videoWidth / ratio);
  const left = (video.videoWidth - width) / 2;
  const top = (video.videoHeight - height) / 2;

  context.translate(photo.width, 0);
  context.scale(-1, 1);
  context.drawImage(video, left, top, width, height, 0, 0, photo.width, photo.height);
  return photo;
}

export function drawStrip(canvas, outline, photos) {
  canvas.width = STRIP_WIDTH * EXPORT_SCALE;
  canvas.height = STRIP_HEIGHT * EXPORT_SCALE;
  const context = canvas.getContext('2d', { alpha: false });
  context.scale(EXPORT_SCALE, EXPORT_SCALE);
  context.fillStyle = getComputedStyle(canvas).getPropertyValue('--paper').trim() || '#fff';
  context.fillRect(0, 0, STRIP_WIDTH, STRIP_HEIGHT);

  photos.forEach((photo, index) => {
    if (!photo) return;

    const top = SLOT_TOPS[index];
    context.save();
    context.beginPath();
    context.roundRect(SLOT_LEFT, top, SLOT_WIDTH, SLOT_HEIGHT, 8);
    context.clip();
    context.drawImage(photo, SLOT_LEFT, top, SLOT_WIDTH, SLOT_HEIGHT);
    context.restore();
  });

  context.drawImage(outline, 0, 0, STRIP_WIDTH, STRIP_HEIGHT);
}
