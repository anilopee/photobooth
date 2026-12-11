import { preparePalmDetector } from './gesture.js';
import { captureFrame, drawFinalStrip, drawMiniStrip, loadFinalArtwork, REVIEW_SLOT_CENTERS } from './strip.js';

const booth = document.querySelector('.booth');
const screens = [...document.querySelectorAll('.screen')];
const startButton = document.querySelector('.start-button');
const retryButton = document.querySelector('.retry-button');
const confirmButton = document.querySelector('.confirm-button');
const doneButton = document.querySelector('.done-button');
const retakeButtons = [...document.querySelectorAll('.retake-button')];
const video = document.querySelector('video');
const cameraFrame = video.parentElement;
const hint = document.querySelector('.camera-hint');
const handConfirmation = document.querySelector('.hand-confirmation');
const loading = document.querySelector('.camera-loading');
const errorPanel = document.querySelector('.camera-error');
const miniStrip = document.querySelector('.mini-strip');
const reviewStrip = document.querySelector('.review-strip');
const printStrip = document.querySelector('.print-strip');
const downloadStrip = document.createElement('canvas');
const progress = document.querySelector('.session-progress');
const progressTrack = progress.querySelector('.session-progress-track');
const progressFill = progress.querySelector('.session-progress-fill');
const progressArtwork = [...progressFill.querySelectorAll('[data-progress]')];
const flash = document.querySelector('.flash');
const status = document.querySelector('[role="status"]');

const HAND_CONFIRMATION_DURATION = 650;
const HINT_INK_INTERVAL = 250;
const HINT_SAMPLE_SIZE = 12;
const COUNTDOWN_INTERVAL = 750;
const FLASH_LAMPS_DURATION = 160;
const FLASH_WHITE_DURATION = 300;
const PRINT_DURATION = 3000;
const DONE_DURATION = 10000;
const LAMP_COUNT = 5;
const PROGRESS_BY_SCREEN = { start: 0, camera: 25, review: 50, printing: 75, done: 100 };
const PROGRESS_INK_EDGE = { 0: 0, 25: 318, 50: 625, 75: 931, 100: 1233 };
const countdownLights = createLights(document.querySelector('.lights--top'));
const photos = Array(REVIEW_SLOT_CENTERS.length).fill(null);

let screen = 'start';
let cameraPhase;
let reviewArtwork;
let printArtwork;
let waitForPalm;
let stopPalmDetection;
let stream;
let slot = 0;
let retaking = false;
let timer;
let hintInkTimer;
let hintSample;
let cameraAttempt = 0;
let exportUrl;
let progressAnimation;
let displayedProgress = 0;

retakeButtons.forEach((button, index) => {
  button.style.setProperty('--slot-center', `${REVIEW_SLOT_CENTERS[index]}%`);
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

function createLights(row) {
  return Array.from({ length: LAMP_COUNT }, () => {
    const lamp = document.createElement('span');
    lamp.className = 'lamp';
    lamp.dataset.lamp = 'lit';
    row.append(lamp);
    return lamp;
  });
}

function setCountdownLights(count, flashing = false) {
  countdownLights.forEach((lamp, index) => {
    lamp.dataset.lamp = flashing ? 'flash' : index < count ? 'lit' : 'off';
  });
}

function displayProgressArtwork(completion) {
  displayedProgress = completion;
  progressFill.hidden = completion === 0;
  progressArtwork.forEach(image => { image.hidden = Number(image.dataset.progress) !== completion; });
}

function progressClip(completion) {
  // Reveal the ink inside the SVG frame. The viewBox is 1242 × 52.
  const edge = PROGRESS_INK_EDGE[completion];
  return `inset(${9 / 52 * 100}% ${(1242 - edge) / 1242 * 100}% ${9 / 52 * 100}% ${9 / 1242 * 100}%)`;
}

function updateProgress(completion) {
  const previous = Number(progress.getAttribute('aria-valuenow'));
  if (completion === previous) return;

  const visibleClip = getComputedStyle(progressFill).clipPath;
  const from = progressAnimation && visibleClip !== 'none' ? visibleClip : progressClip(previous);
  progressAnimation?.cancel();
  progressAnimation = undefined;
  progress.setAttribute('aria-valuenow', completion);

  function settle() {
    displayProgressArtwork(completion);
    progressTrack.hidden = completion > 0;
  }

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    settle();
    return;
  }

  // The Figma drawings are cumulative, so the larger variant also contains the ink needed for a rollback.
  displayProgressArtwork(Math.max(previous, completion, displayedProgress));
  progressTrack.hidden = false;
  const animation = progressFill.animate([{ clipPath: from }, { clipPath: progressClip(completion) }],
    { duration: 480, easing: 'ease-in-out', fill: 'forwards' });
  progressAnimation = animation;
  animation.addEventListener('finish', () => {
    if (progressAnimation !== animation) return;
    settle();
    animation.cancel();
    progressAnimation = undefined;
  }, { once: true });
}

function showScreen(next, message) {
  screen = next;
  booth.dataset.screen = next;
  screens.forEach(section => { section.hidden = section.id !== next; });
  setCountdownLights(next === 'camera' ? 0 : LAMP_COUNT);
  updateProgress(PROGRESS_BY_SCREEN[next]);
  status.textContent = message;
}

function setCameraPhase(next, message) {
  cameraPhase = next;
  hint.hidden = next !== 'waiting';
  handConfirmation.hidden = next !== 'recognized';
  loading.hidden = next !== 'loading';
  errorPanel.hidden = next !== 'error';
  status.textContent = message;

  clearInterval(hintInkTimer);
  if (next === 'waiting' || next === 'recognized') {
    const activeHint = next === 'waiting' ? hint : handConfirmation;
    updateHintInk(activeHint);
    hintInkTimer = setInterval(() => updateHintInk(activeHint), HINT_INK_INTERVAL);
  }
}

function updateHintInk(activeHint) {
  if (video.readyState < 2 || !activeHint.clientWidth) return;

  if (!hintSample) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = HINT_SAMPLE_SIZE;
    hintSample = canvas.getContext('2d', { willReadFrequently: true });
    if (!hintSample) return;
  }

  // Sample the part of the frame directly behind the centered hint.
  const scale = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const size = activeHint.clientWidth / scale;
  hintSample.drawImage(video, (video.videoWidth - size) / 2, (video.videoHeight - size) / 2,
    size, size, 0, 0, HINT_SAMPLE_SIZE, HINT_SAMPLE_SIZE);

  const pixels = hintSample.getImageData(0, 0, HINT_SAMPLE_SIZE, HINT_SAMPLE_SIZE).data;
  let luminance = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    luminance += .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
  }

  const average = luminance / (pixels.length / 4);
  // A small gap between thresholds prevents flicker on borderline frames.
  const threshold = cameraFrame.dataset.hintInk === 'white' ? 138 : 118;
  const ink = average < threshold ? 'white' : 'black';
  if (cameraFrame.dataset.hintInk !== ink) cameraFrame.dataset.hintInk = ink;
}

function updateMiniStrip() {
  const visiblePhotos = photos.map((photo, index) => retaking && index === slot ? null : photo);
  drawMiniStrip(miniStrip, visiblePhotos);
  miniStrip.setAttribute('aria-label', `Полоска, заполнено ${visiblePhotos.filter(Boolean).length} из ${photos.length}`);
}

async function openCamera() {
  const attempt = ++cameraAttempt;
  showScreen('camera', 'Камера открывается');
  setCameraPhase('loading', 'Камера открывается');
  updateMiniStrip();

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

    const [, detector, artwork] = await Promise.all([
      camera,
      preparePalmDetector(),
      loadFinalArtwork(),
    ]);

    if (attempt !== cameraAttempt) return;
    [reviewArtwork, printArtwork] = artwork;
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
  setCountdownLights(LAMP_COUNT);
  setCameraPhase('error', 'Камера недоступна. Попробуйте ещё раз.');
  retryButton.focus({ preventScroll: true });
  console.warn('Фотобудка:', error.message);
}

function closeCamera() {
  cameraAttempt++;
  clearInterval(hintInkTimer);
  delete cameraFrame.dataset.hintInk;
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
    onPalm: confirmPalm,
    onError: error => cameraFailed(attempt, error),
  });
}

function confirmPalm() {
  setCameraPhase('recognized', 'Ладонь распознана');
  timer = setTimeout(beginCountdown, HAND_CONFIRMATION_DURATION);
}

function beginCountdown() {
  setCameraPhase('countdown', 'Начался отсчёт');
  const start = performance.now();
  let tick = 0;

  function advance() {
    tick++;
    setCountdownLights(tick);
    if (tick === LAMP_COUNT) {
      takePhoto();
      return;
    }
    timer = setTimeout(advance, start + (tick + 1) * COUNTDOWN_INTERVAL - performance.now());
  }

  timer = setTimeout(advance, COUNTDOWN_INTERVAL);
}

function takePhoto() {
  setCountdownLights(LAMP_COUNT, true);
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
    setCountdownLights(0);
    waitForNextGesture(true);
  }, FLASH_WHITE_DURATION);
}

function showReview() {
  closeCamera();
  showScreen('review', 'Три кадра готовы. Можно переснять любой кадр или скачать полоску.');
  drawFinalStrip(reviewStrip, reviewArtwork, photos);
  drawFinalStrip(downloadStrip, printArtwork, photos);
  const review = cameraAttempt;
  downloadStrip.toBlob(blob => {
    if (screen !== 'review' || review !== cameraAttempt) return;

    exportUrl = blob ? URL.createObjectURL(blob) : downloadStrip.toDataURL('image/png');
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

  printStrip.width = reviewStrip.width;
  printStrip.height = reviewStrip.height;
  printStrip.getContext('2d', { alpha: false }).drawImage(reviewStrip, 0, 0);
  showScreen('printing', 'Фотополоска скачивается');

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
  [miniStrip, reviewStrip, printStrip, downloadStrip].forEach(canvas => { canvas.width = canvas.width; });
  slot = 0;
  retaking = false;
  cameraPhase = undefined;
  flash.hidden = true;
  showScreen('start', 'Нажмите кнопку с камерой, чтобы начать');
  if (focusStart) startButton.focus({ preventScroll: true });
}
