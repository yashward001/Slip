import { MAX_HEIGHT_CM, MIN_HEIGHT_CM, type CreateBodyProfileResponse } from '@slip/shared';
import { detectPose } from './pose.js';

/**
 * The scan flow.
 *
 * ## Why two photos
 *
 * The two things this page produces have incompatible framing requirements,
 * and no single photo satisfies both:
 *
 *   1. **Full body** — pose landmarks. `deriveMeasurements` scales everything
 *      by the crown-to-ankle span, so the whole body must be in frame.
 *   2. **Upper body** — the YouCam try-on portrait. The vendor spec is
 *      explicit: chest upwards, shoulders visible, face fully visible,
 *      subject filling ≥80% of the frame. A full-body shot fails this and
 *      returns `error_invalid_src`.
 *
 * So the flow asks for both. It is one extra shutter press in a once-per-user
 * onboarding, and it is the only arrangement in which both features work.
 *
 * The full-body photo is never uploaded anywhere — only its 33 landmarks are
 * sent. The portrait is uploaded once and exchanged for a `file_id` reusable
 * for 30 days.
 *
 * Loaded in an iframe by the extension's side panel. It no longer needs to work
 * in a React Native WebView — mobile is out of scope for this submission — so
 * there is exactly one host to support.
 */

const API_BASE = new URL('..', location.href).href.replace(/\/$/, '');

type Step = 'height' | 'full-body' | 'portrait' | 'done';

interface State {
  step: Step;
  heightCm: number | null;
  fullBodyPose: Awaited<ReturnType<typeof detectPose>> | null;
  portraitDataUrl: string | null;
  error: string | null;
  busy: boolean;
}

const state: State = {
  step: 'height',
  heightCm: null,
  fullBodyPose: null,
  portraitDataUrl: null,
  error: null,
  busy: false,
};

const app = document.getElementById('app')!;
let stream: MediaStream | null = null;

/**
 * The access token, when the side panel passed one.
 *
 * Cookies are not shared with the extension's origin, so the session has to be
 * handed over explicitly rather than assumed. Absent is the normal case: the
 * scan runs before any sign-in prompt.
 */
const ACCESS_TOKEN = new URLSearchParams(location.search).get('token');

/** Tell the embedding side panel that onboarding finished. */
function notifyHost(profileId: string): void {
  window.parent?.postMessage({ type: 'SLIP_SCAN_COMPLETE', profileId }, '*');
}

async function startCamera(): Promise<MediaStream> {
  stream ??= await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
  return stream;
}

function stopCamera(): void {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
}

/** Grab the current video frame as both a bitmap and a JPEG data URL. */
async function capture(video: HTMLVideoElement): Promise<{ bitmap: ImageBitmap; dataUrl: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not read the camera frame.');
  ctx.drawImage(video, 0, 0);

  return {
    bitmap: await createImageBitmap(canvas),
    // jpg only — the vendor accepts jpg and png, and jpg keeps us under 10MB.
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
  };
}

async function submit(): Promise<void> {
  if (!state.heightCm || !state.fullBodyPose) return;

  state.busy = true;
  render();

  try {
    const response = await fetch(`${API_BASE}/body-profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ACCESS_TOKEN ? { Authorization: `Bearer ${ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        heightCm: state.heightCm,
        poseLandmarks: state.fullBodyPose.landmarks,
        poseWorldLandmarks: state.fullBodyPose.worldLandmarks,
        ...(state.portraitDataUrl ? { tryOnPortraitDataUrl: state.portraitDataUrl } : {}),
      }),
    });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(body?.error?.message ?? `Server returned ${response.status}`);
    }

    const result = (await response.json()) as CreateBodyProfileResponse;
    state.step = 'done';
    state.error = null;
    stopCamera();
    notifyHost(result.profile.id);
  } catch (e) {
    state.error = (e as Error).message;
  } finally {
    state.busy = false;
    render();
  }
}

function render(): void {
  app.innerHTML = '';

  const section = document.createElement('section');
  section.className = 'step';

  if (state.step === 'height') {
    section.innerHTML = `
      <h1>How tall are you?</h1>
      <p class="muted">This is the one real measurement Slip needs. Everything else is
      scaled from it, so it's worth getting right.</p>
      <input id="height" type="number" inputmode="numeric" placeholder="Height in cm"
             min="${MIN_HEIGHT_CM}" max="${MAX_HEIGHT_CM}" />
      <button id="next">Continue</button>
    `;
    section.querySelector<HTMLButtonElement>('#next')!.onclick = () => {
      const input = section.querySelector<HTMLInputElement>('#height')!;
      const value = Number(input.value);
      if (!Number.isFinite(value) || value < MIN_HEIGHT_CM || value > MAX_HEIGHT_CM) {
        state.error = `Enter a height between ${MIN_HEIGHT_CM} and ${MAX_HEIGHT_CM} cm.`;
        render();
        return;
      }
      state.heightCm = value;
      state.step = 'full-body';
      state.error = null;
      render();
    };
  }

  if (state.step === 'full-body' || state.step === 'portrait') {
    const isFullBody = state.step === 'full-body';

    section.innerHTML = `
      <h1>${isFullBody ? 'Full body photo' : 'One more — head and shoulders'}</h1>
      <p class="muted">${
        isFullBody
          ? 'Stand back so your whole body — head to feet — is in frame, square to the camera, arms slightly away from your sides. This one never leaves your device.'
          : "Now come close, so you're framed from the chest up with your shoulders and face clearly visible. This is the photo the try-on uses."
      }</p>
      <video id="video" autoplay playsinline muted></video>
      <button id="shutter" ${state.busy ? 'disabled' : ''}>
        ${state.busy ? 'Working…' : 'Capture'}
      </button>
      <p class="step-count">Step ${isFullBody ? 2 : 3} of 3</p>
    `;

    const video = section.querySelector<HTMLVideoElement>('#video')!;
    void startCamera()
      .then((s) => {
        video.srcObject = s;
      })
      .catch((e: Error) => {
        state.error = `Camera unavailable: ${e.message}`;
        render();
      });

    section.querySelector<HTMLButtonElement>('#shutter')!.onclick = async () => {
      state.busy = true;
      state.error = null;
      render();

      try {
        const liveVideo = document.querySelector<HTMLVideoElement>('#video')!;
        const { bitmap, dataUrl } = await capture(liveVideo);

        if (isFullBody) {
          // Reject a bad capture here rather than deriving a confidently wrong
          // measurement from it — the server validates again, but failing at
          // the camera is where the user can actually do something about it.
          state.fullBodyPose = await detectPose(bitmap);
          state.step = 'portrait';
        } else {
          state.portraitDataUrl = dataUrl;
          await submit();
          return;
        }
      } catch (e) {
        state.error = (e as Error).message;
      } finally {
        state.busy = false;
        render();
      }
    };
  }

  if (state.step === 'done') {
    section.innerHTML = `
      <h1>You're set</h1>
      <p class="muted">Your measurements are saved. You can close this and start trying things on.</p>
    `;
  }

  app.appendChild(section);

  if (state.error) {
    const error = document.createElement('p');
    error.className = 'error';
    error.textContent = state.error;
    app.appendChild(error);
  }
}

render();
