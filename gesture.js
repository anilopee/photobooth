const VISION_PATH = './vendor/mediapipe';
const PALM_SCORE = 0.52;
const SAMPLE_INTERVAL = 90;
const HOLD_TIME = 320;
const RELEASE_TIME = 290;
const MAX_SAMPLE_GAP = 650;

let recognizerPromise;

function loadRecognizer() {
  recognizerPromise ??= (async () => {
    const { FilesetResolver, GestureRecognizer } = await import(`${VISION_PATH}/vision_bundle.mjs`);
    const fileset = await FilesetResolver.forVisionTasks(`${VISION_PATH}/wasm`);
    return GestureRecognizer.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${VISION_PATH}/gesture_recognizer.task`, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numHands: 2,
    });
  })().catch(error => {
    recognizerPromise = undefined;
    throw error;
  });

  return recognizerPromise;
}

export async function preparePalmDetector() {
  const recognizer = await loadRecognizer();

  return function waitForPalm(video, { requireRelease, onPalm, onError }) {
    let scheduledFrame;
    let lastSample = -Infinity;
    let lastVideoTime = -1;
    let palmSince = null;
    let palmSamples = 0;
    let releaseSince = null;

    function observe(now) {
      if (video.readyState < 2 || video.currentTime === lastVideoTime || now - lastSample < SAMPLE_INTERVAL) {
        scheduledFrame = requestAnimationFrame(observe);
        return;
      }

      let gestures;
      try {
        ({ gestures } = recognizer.recognizeForVideo(video, now));
      } catch (error) {
        onError(error);
        return;
      }

      // Restart a hold if the camera/browser skipped a run of frames.
      if (now - lastSample > MAX_SAMPLE_GAP) {
        palmSince = null;
        palmSamples = 0;
        releaseSince = null;
      }
      lastSample = now;
      lastVideoTime = video.currentTime;

      const score = Math.max(0, ...gestures.flat()
        .filter(gesture => gesture.categoryName === 'Open_Palm')
        .map(gesture => gesture.score));

      if (requireRelease) {
        releaseSince = score < .4 ? (releaseSince ?? now) : null;
        if (releaseSince !== null && now - releaseSince >= RELEASE_TIME) requireRelease = false;
      } else {
        palmSince = score >= PALM_SCORE ? (palmSince ?? now) : null;
        palmSamples = palmSince !== null ? palmSamples + 1 : 0;
        if (palmSamples >= 3 && now - palmSince >= HOLD_TIME) {
          onPalm();
          return;
        }
      }

      scheduledFrame = requestAnimationFrame(observe);
    }

    scheduledFrame = requestAnimationFrame(observe);
    return () => cancelAnimationFrame(scheduledFrame);
  };
}
