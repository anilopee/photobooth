const MINI_STRIP_WIDTH = 104;
const MINI_STRIP_HEIGHT = 254;
const MINI_SLOT_TOPS = [12, 84, 156];
const MINI_SLOT_LEFT = 14;
const MINI_SLOT_WIDTH = 76;
const MINI_SLOT_HEIGHT = 57;
const MINI_STROKE = 4;
// Keep the existing capture size for printing.
const SLOT_WIDTH = 142.6104;
const SLOT_HEIGHT = 112.728;
const EXPORT_SCALE = 4;

const FINAL_WIDTH = 779;
const FINAL_HEIGHT = 2084;
const REVIEW_INSET = 5;
const REVIEW_ARTWORK_EDGE = 10;
const FINAL_SLOT_TOPS = [72, 672, 1272];
const FINAL_SLOT_LEFT = 83;
const FINAL_SLOT_WIDTH = 613;
const FINAL_SLOT_HEIGHT = 487;
export const REVIEW_SLOT_CENTERS = FINAL_SLOT_TOPS.map(top =>
  (top + REVIEW_INSET + FINAL_SLOT_HEIGHT / 2) / (FINAL_HEIGHT + 2 * REVIEW_INSET) * 100);

let artworkPromise;
let inkTexture;

export function loadFinalArtwork() {
  artworkPromise ??= Promise.all(['review', 'print'].map(async file => {
    const image = new Image();
    image.src = new URL(`./макеты/${file}.png`, import.meta.url).href;
    await image.decode();
    return image;
  })).catch(error => {
    artworkPromise = undefined;
    throw error;
  });

  return artworkPromise;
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

function drawPhoto(context, photo, left, top, width, height) {
  const ratio = width / height;
  const cropWidth = Math.min(photo.width, photo.height * ratio);
  const cropHeight = Math.min(photo.height, photo.width / ratio);
  context.drawImage(photo, (photo.width - cropWidth) / 2, (photo.height - cropHeight) / 2,
    cropWidth, cropHeight, left, top, width, height);
}

function createInkTexture() {
  const texture = document.createElement('canvas');
  const size = 48;
  texture.width = size;
  texture.height = size;
  const context = texture.getContext('2d');
  const grains = context.createImageData(size, size);
  let seed = 1308;

  for (let index = 0; index < grains.data.length; index += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const fleck = seed >>> 28;
    const shade = 14 + (seed >>> 22 & 15) + (fleck > 12 ? 15 : 0);
    grains.data[index] = shade + 2;
    grains.data[index + 1] = shade;
    grains.data[index + 2] = shade - 2;
    grains.data[index + 3] = 255;
  }

  context.putImageData(grains, 0, 0);
  return texture;
}

function miniContour(left, top, width, height) {
  const right = left + width;
  const bottom = top + height;
  const middleX = left + width / 2;
  const middleY = top + height / 2;
  const radius = 4;
  const contour = new Path2D();
  contour.moveTo(left + radius, top);
  contour.quadraticCurveTo(middleX, top + .8, right - radius, top);
  contour.quadraticCurveTo(right, top, right, top + radius);
  contour.quadraticCurveTo(right - .65, middleY, right, bottom - radius);
  contour.quadraticCurveTo(right, bottom, right - radius, bottom);
  contour.quadraticCurveTo(middleX, bottom - .85, left + radius, bottom);
  contour.quadraticCurveTo(left, bottom, left, bottom - radius);
  contour.quadraticCurveTo(left + .6, middleY, left, top + radius);
  contour.quadraticCurveTo(left, top, left + radius, top);
  contour.closePath();
  return contour;
}

export function drawMiniStrip(canvas, photos) {
  canvas.width = MINI_STRIP_WIDTH * EXPORT_SCALE;
  canvas.height = MINI_STRIP_HEIGHT * EXPORT_SCALE;
  const context = canvas.getContext('2d', { alpha: false });
  context.scale(EXPORT_SCALE, EXPORT_SCALE);
  const style = getComputedStyle(canvas);
  context.fillStyle = style.getPropertyValue('--paper').trim();
  context.fillRect(0, 0, MINI_STRIP_WIDTH, MINI_STRIP_HEIGHT);
  inkTexture ??= createInkTexture();
  const pattern = context.createPattern(inkTexture, 'repeat');
  pattern.setTransform(new DOMMatrix().scale(.7));
  context.strokeStyle = pattern;
  context.lineWidth = MINI_STROKE;

  const halfStroke = MINI_STROKE / 2;
  context.stroke(miniContour(halfStroke, halfStroke, MINI_STRIP_WIDTH - MINI_STROKE,
    MINI_STRIP_HEIGHT - MINI_STROKE));

  photos.forEach((photo, index) => {
    const top = MINI_SLOT_TOPS[index];
    const contour = miniContour(MINI_SLOT_LEFT, top, MINI_SLOT_WIDTH, MINI_SLOT_HEIGHT);
    if (photo) {
      context.save();
      context.clip(contour);
      drawPhoto(context, photo, MINI_SLOT_LEFT, top, MINI_SLOT_WIDTH, MINI_SLOT_HEIGHT);
      context.restore();
    }
    context.stroke(contour);
  });
}

export function drawFinalStrip(canvas, artwork, photos) {
  canvas.width = artwork.naturalWidth;
  canvas.height = artwork.naturalHeight;
  const context = canvas.getContext('2d', { alpha: false });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';

  const left = FINAL_SLOT_LEFT + (canvas.width - FINAL_WIDTH) / 2;
  const topInset = (canvas.height - FINAL_HEIGHT) / 2;
  photos.forEach((photo, index) => {
    if (!photo) return;

    drawPhoto(context, photo, left, FINAL_SLOT_TOPS[index] + topInset, FINAL_SLOT_WIDTH, FINAL_SLOT_HEIGHT);
  });

  if (topInset === REVIEW_INSET) {
    // CSS uses this outer slice as the border for the review and the animated print.
    const edge = REVIEW_ARTWORK_EDGE;
    const width = canvas.width - 2 * edge;
    const height = canvas.height - 2 * edge;
    context.drawImage(artwork, edge, edge, width, height, edge, edge, width, height);
  } else {
    context.drawImage(artwork, 0, 0);
  }
}
