import { preparePalmDetector } from './gesture.js';
import { captureFrame, drawStrip, loadOutline, SLOT_HEIGHT, SLOT_TOPS, STRIP_HEIGHT } from './strip.js';

const booth = document.querySelector('.booth');
const screens = [...document.querySelectorAll('.screen')];
const startButton = document.querySelector('.start-button');
const retryButton = document.querySelector('.retry-button');
const confirmButton = document.querySelector('.confirm-button');
const doneButton = document.querySelector('.done-button');
const retakeButtons = [...document.querySelectorAll('.retake-button')];
const video = document.querySelector('video');
const hint = document.querySelector('.camera-hint');
const loading = document.querySelector('.camera-loading');
const errorPanel = document.querySelector('.camera-error');
const miniStrip = document.querySelector('.mini-strip');
const reviewStrip = document.querySelector('.review-strip');
const printStrip = document.querySelector('.print-strip');
const flash = document.querySelector('.flash');
const status = document.querySelector('[role="status"]');

const FLASH_LAMPS_DURATION = 160;
const FLASH_WHITE_DURATION = 300;
const PRINT_DURATION = 3000;
const DONE_DURATION = 10000;
const LAMP_COUNT = 5;
const topLights = createLights('.lights--top');
const bottomLights = createLights('.lights--bottom');
const photos = Array(SLOT_TOPS.length).fill(null);

let screen = 'start';
let cameraPhase;
let outline;
let waitForPalm;
let stopPalmDetection;
let stream;
let slot = 0;
let retaking = false;
let timer;
let cameraAttempt = 0;
let exportUrl;

retakeButtons.forEach((button, index) => {
  const center = (SLOT_TOPS[index] + SLOT_HEIGHT / 2) / STRIP_HEIGHT * 100;
  button.style.setProperty('--slot-center', `${center}%`);
  button.addEventListener('click', () => {
    if (screen !== 'review') return;
    releaseExport();
    slot = index;
    retaking = true;
    openCamera();
  });
});

startButton.addEventListener('click', () => { if (screen === 'start') openCamera(); });
retryButton.addEventListener('click', () => { if (cameraPhase === 'error') openCamera(); });
confirmButton.addEventListener('click', confirmPhotos);
doneButton.addEventListener('click', () => reset(true));
window.addEventListener('pagehide', () => reset(false));
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && screen !== 'start') reset(true);
});

function createLights(selector) {
  const row = document.querySelector(selector);
  return Array.from({ length: LAMP_COUNT }, () => {
    const lamp = document.createElement('span');
    lamp.className = 'lamp';
    lamp.dataset.lamp = 'off';
    lamp.append(document.createElement('i'));
    row.append(lamp);
    return lamp;
  });
}

function setLights(row, count, flashing = false) {
  row.forEach((lamp, index) => {
    lamp.dataset.lamp = flashing ? 'flash' : index < count ? 'lit' : 'off';
  });
}

function updateProgress() {
  const stages = { start: 0, camera: retaking || photos[0] ? 2 : 1, review: 3, printing: 4, done: 5 };
  setLights(topLights, stages[screen]);
}

function showScreen(next, message) {
  screen = next;
  booth.dataset.screen = next;
  screens.forEach(section => { section.hidden = section.id !== next; });
  setLights(bottomLights, 0);
  updateProgress();
  status.textContent = message;
}

function setCameraPhase(next, message) {
  cameraPhase = next;
  hint.hidden = next !== 'waiting';
  loading.hidden = next !== 'loading';
  errorPanel.hidden = next !== 'error';
  status.textContent = message;
}

function updateMiniStrip() {
  const visiblePhotos = photos.map((photo, index) => retaking && index === slot ? null : photo);
  drawStrip(miniStrip, outline, visiblePhotos);
  miniStrip.setAttribute('aria-label', `Полоска, заполнено ${visiblePhotos.filter(Boolean).length} из ${photos.length}`);
}

async function openCamera() {
  const attempt = ++cameraAttempt;
  showScreen('camera', 'Камера открывается');
  setCameraPhase('loading', 'Камера открывается');
  if (outline) updateMiniStrip();

  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('В этом окне камера недоступна');

    const camera = navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
    }).then(newStream => {
      if (attempt !== cameraAttempt) {
        newStream.getTracks().forEach(track => track.stop());
        return;
      }

      stream = newStream;
      newStream.getVideoTracks().forEach(track => {
        track.addEventListener('ended', () => cameraFailed(attempt, new Error('Камера отключилась')), { once: true });
      });
      video.srcObject = newStream;
      return video.play();
    });

    const [, , detector] = await Promise.all([
      camera,
      loadOutline().then(frame => {
        if (attempt !== cameraAttempt) return;
        outline = frame;
        updateMiniStrip();
      }),
      preparePalmDetector(),
    ]);

    if (attempt !== cameraAttempt) return;
    waitForPalm = detector;
    waitForNextGesture(retaking || photos.some(Boolean));
  } catch (error) {
    cameraFailed(attempt, error);
  }
}

function cameraFailed(attempt, error) {
  if (attempt !== cameraAttempt) return;

  clearTimeout(timer);
  closeCamera();
  flash.hidden = true;
  setLights(bottomLights, 0);
  updateProgress();
  setCameraPhase('error', 'Камера недоступна. Попробуйте ещё раз.');
  retryButton.focus({ preventScroll: true });
  console.warn('Фотобудка:', error.message);
}

function closeCamera() {
  cameraAttempt++;
  stopPalmDetection?.();
  stopPalmDetection = undefined;
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  video.srcObject = null;
}

function waitForNextGesture(requireRelease) {
  setCameraPhase('waiting', requireRelease ? 'Уберите ладонь, затем покажите её снова' : 'Покажите открытую ладонь');
  const attempt = cameraAttempt;
  stopPalmDetection = waitForPalm(video, {
    requireRelease,
    onPalm: beginCountdown,
    onError: error => cameraFailed(attempt, error),
  });
}

function beginCountdown() {
  setCameraPhase('countdown', 'Начался отсчёт');
  const start = performance.now();
  let tick = 0;

  function advance() {
    tick++;
    setLights(bottomLights, tick);
    if (tick === LAMP_COUNT) {
      takePhoto();
      return;
    }
    timer = setTimeout(advance, start + (tick + 1) * 1000 - performance.now());
  }

  timer = setTimeout(advance, 1000);
}

function takePhoto() {
  setLights(topLights, LAMP_COUNT, true);
  setLights(bottomLights, LAMP_COUNT, true);
  timer = setTimeout(flashAndCapture, FLASH_LAMPS_DURATION);
}

function flashAndCapture() {
  if (video.readyState < 2 || !video.videoWidth) {
    cameraFailed(cameraAttempt, new Error('Нет изображения с камеры'));
    return;
  }

  const photo = captureFrame(video);
  flash.hidden = false;

  timer = setTimeout(() => {
    const returnToReview = retaking || slot === photos.length - 1;
    photos[slot] = photo;
    retaking = false;
    updateMiniStrip();
    flash.hidden = true;
    if (returnToReview) {
      showReview();
      return;
    }

    slot++;
    updateProgress();
    setLights(bottomLights, 0);
    waitForNextGesture(true);
  }, FLASH_WHITE_DURATION);
}

function showReview() {
  closeCamera();
  showScreen('review', 'Три кадра готовы. Можно переснять любой кадр или скачать полоску.');
  drawStrip(reviewStrip, outline, photos);
  const review = cameraAttempt;
  reviewStrip.toBlob(blob => {
    if (screen !== 'review' || review !== cameraAttempt) return;

    exportUrl = blob ? URL.createObjectURL(blob) : reviewStrip.toDataURL('image/png');
    confirmButton.href = exportUrl;
    confirmButton.removeAttribute('aria-disabled');
    confirmButton.focus({ preventScroll: true });
  }, 'image/png');
}

function confirmPhotos(event) {
  if (screen !== 'review' || !exportUrl) {
    event.preventDefault();
    return;
  }

  showScreen('printing', 'Фотополоска скачивается');
  drawStrip(printStrip, outline, photos);

  timer = setTimeout(() => {
    showScreen('done', 'Готово');
    doneButton.focus({ preventScroll: true });
    timer = setTimeout(() => reset(true), DONE_DURATION);
  }, PRINT_DURATION);
}

function releaseExport() {
  if (exportUrl?.startsWith('blob:')) URL.revokeObjectURL(exportUrl);
  confirmButton.removeAttribute('href');
  confirmButton.setAttribute('aria-disabled', 'true');
  exportUrl = undefined;
}

function reset(focusStart) {
  clearTimeout(timer);
  closeCamera();
  releaseExport();
  photos.fill(null);
  [miniStrip, reviewStrip, printStrip].forEach(canvas => { canvas.width = canvas.width; });
  slot = 0;
  retaking = false;
  cameraPhase = undefined;
  flash.hidden = true;
  showScreen('start', 'Нажмите кнопку с камерой, чтобы начать');
  if (focusStart) startButton.focus({ preventScroll: true });
}
