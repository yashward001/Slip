import '@slip/shared/design/tokens.css';
import {
  LM,
  MAX_HEIGHT_CM,
  MIN_HEIGHT_CM,
  PoseQualityError,
  deriveMeasurements,
  type CreateBodyProfileResponse,
} from '@slip/shared';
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

type Step = 'account' | 'height' | 'full-body' | 'portrait' | 'manual' | 'photo' | 'done';

interface State {
  step: Step;
  heightCm: number | null;
  fullBodyPose: Awaited<ReturnType<typeof detectPose>> | null;
  portraitDataUrl: string | null;
  error: string | null;
  busy: boolean;
  /** Set when the camera prompt never appeared, which needs its own recovery. */
  cameraPromptBlocked: boolean;
  /** Session from sign-up, used to write the profile to the new account. */
  accessToken: string | null;
  email: string | null;
  /** The profile once saved, so the photo step knows what to attach to. */
  profileId: string | null;
}

const state: State = {
  /**
   * Typed measurements are the standard path.
   *
   * Not a fallback: the camera cannot be used in a side panel at all, since
   * Chrome will not draw a permission prompt over one. And for the three
   * circumferences that decide most size charts, a tape measure beats the
   * scan, which models them from landmark widths rather than measuring them.
   * The camera flow stays available for anyone who prefers it.
   *
   * The account comes first, though: everything after it is written to that
   * account, which is what lets the extension pick it all up on sign-in.
   */
  step: 'account',
  heightCm: null,
  fullBodyPose: null,
  portraitDataUrl: null,
  error: null,
  busy: false,
  cameraPromptBlocked: false,
  accessToken: null,
  email: null,
  profileId: null,
};

const app = document.getElementById('app')!;
let stream: MediaStream | null = null;

/** Seconds between pressing the shutter and the frame actually being taken. */
const COUNTDOWN_SECONDS = 5;

/**
 * The countdown in flight, if any.
 *
 * Module-level so `render()` can call it off: a rebuild detaches the elements
 * the countdown is writing to, and a timer left running against a dead node
 * would fire a capture against a video that is no longer on the page.
 */
let countdown: AbortController | null = null;

/** A sleep that can be called off. Rejects with AbortError when cancelled. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Countdown cancelled', 'AbortError'));
      },
      { once: true },
    );
  });
}

/**
 * The access token, when the side panel passed one.
 *
 * Cookies are not shared with the extension's origin, so the session has to be
 * handed over explicitly rather than assumed. Absent is the normal case: the
 * scan runs before any sign-in prompt.
 */
const ACCESS_TOKEN = new URLSearchParams(location.search).get('token');

/** The token to write with: the one from sign-up, or one the panel passed in. */
function authToken(): string | null {
  return state.accessToken ?? ACCESS_TOKEN;
}

/** Tell the embedding side panel that onboarding finished. */
function notifyHost(profileId: string): void {
  window.parent?.postMessage({ type: 'SLIP_SCAN_COMPLETE', profileId }, '*');
}

/**
 * How long to wait for the camera before assuming the prompt never appeared.
 *
 * `getUserMedia` has no timeout of its own: while a permission prompt is
 * pending it simply does not settle. If the prompt cannot be shown at all —
 * which is the case for a cross-origin iframe inside a Chrome side panel —
 * the promise hangs forever and the user watches a black rectangle with no
 * error, because there is no error. Anything past a few seconds is not a slow
 * camera, it is a prompt that is never coming.
 */
const CAMERA_PROMPT_TIMEOUT_MS = 8000;

async function startCamera(): Promise<MediaStream> {
  if (stream) return stream;

  const gum = navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });

  // Race, but keep the original promise alive: if the user grants late, the
  // stream still arrives and gets stored rather than leaking an open device.
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('CAMERA_PROMPT_TIMEOUT')), CAMERA_PROMPT_TIMEOUT_MS);
  });
  void gum.then((s) => {
    stream ??= s;
  });

  try {
    stream = await Promise.race([gum, timeout]);
    return stream;
  } finally {
    clearTimeout(timer!);
  }
}

function stopCamera(): void {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
}

/** Grab the current video frame as both a bitmap and a JPEG data URL. */
async function capture(video: HTMLVideoElement): Promise<{ bitmap: ImageBitmap; dataUrl: string }> {
  /**
   * A video with no frame yet reports 0x0, and a 0x0 canvas captures nothing.
   * Left unchecked that produced an empty bitmap, which failed later during
   * pose detection as "no person detected" — sending the user off to fix their
   * stance when the real problem was that no pixels had been read at all.
   */
  if (!video.videoWidth || !video.videoHeight) {
    throw new Error('The camera has not sent a frame yet. Give it a second, then capture again.');
  }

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
        ...(authToken() ? { Authorization: `Bearer ${authToken()!}` } : {}),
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

/**
 * Turn a quality failure into an instruction.
 *
 * "Some body landmarks are not clearly visible" does not tell anyone what to
 * change. Ankles are far and away the common failure — people stand too close
 * and crop their own feet — and that has a specific, easy fix worth saying out
 * loud instead of making them guess at the whole pose.
 */
function describePoseFailure(error: PoseQualityError): string {
  const missing = new Set(error.missingLandmarks);
  const cut = (a: number, b: number) => missing.has(a) || missing.has(b);

  if (cut(LM.LEFT_ANKLE, LM.RIGHT_ANKLE)) {
    return 'Your feet are out of frame. Step further back — the scan measures from head to ankle, so both feet need to be visible.';
  }
  if (cut(LM.LEFT_HIP, LM.RIGHT_HIP)) {
    return 'Your hips are hidden. Stand square to the camera with your arms slightly away from your sides.';
  }
  if (cut(LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER)) {
    return 'Your shoulders are not clearly visible. Face the camera straight on and make sure the light is in front of you, not behind.';
  }
  return error.message;
}

/**
 * Save a profile from typed measurements.
 *
 * Deliberately its own endpoint and its own submit: a manual profile has no
 * pose, and the two paths fail in completely different ways. Sharing one
 * function would mean one error surface for "your feet were cropped" and
 * "your waist has a typo in it".
 */
async function submitManual(values: Record<string, number | undefined>): Promise<void> {
  state.busy = true;
  state.error = null;
  render();

  try {
    const response = await fetch(`${API_BASE}/body-profile/manual`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken() ? { Authorization: `Bearer ${authToken()!}` } : {}),
      },
      body: JSON.stringify({
        ...values,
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
    state.profileId = result.profile.id;
    // The photo is the last step, not a separate errand later: someone who
    // just typed four measurements is still here and still willing.
    state.step = 'photo';
    state.error = null;
    notifyHost(result.profile.id);
  } catch (e) {
    state.error = (e as Error).message;
  } finally {
    state.busy = false;
    render();
  }
}

/** Create the account the rest of onboarding writes to. */
async function submitAccount(email: string, password: string, mode: 'sign-up' | 'sign-in') {
  state.busy = true;
  state.error = null;
  render();

  try {
    const response = await fetch(`${API_BASE}/auth/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    const body = (await response.json().catch(() => null)) as {
      accessToken?: string;
      email?: string;
      error?: { message?: string };
    } | null;

    if (!response.ok || !body?.accessToken) {
      throw new Error(body?.error?.message ?? `Server returned ${response.status}`);
    }

    state.accessToken = body.accessToken;
    state.email = body.email ?? email;
    state.step = 'manual';
    state.error = null;
  } catch (e) {
    state.error = (e as Error).message;
  } finally {
    state.busy = false;
    render();
  }
}

/** Attach the mannequin photo to the profile just created. */
async function submitPhoto(dataUrl: string) {
  if (!state.profileId) return;

  state.busy = true;
  state.error = null;
  render();

  try {
    const response = await fetch(`${API_BASE}/body-profile/${state.profileId}/portrait`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken() ? { Authorization: `Bearer ${authToken()!}` } : {}),
      },
      body: JSON.stringify({ tryOnPortraitDataUrl: dataUrl }),
    });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(body?.error?.message ?? `Server returned ${response.status}`);
    }

    state.step = 'done';
    state.error = null;
  } catch (e) {
    state.error = (e as Error).message;
  } finally {
    state.busy = false;
    render();
  }
}

/** Read a picked file as the data URL shape the server expects. */
function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('That image could not be read.'));
    reader.onerror = () => reject(new Error('That image could not be read.'));
    reader.readAsDataURL(file);
  });
}

function render(): void {
  /**
   * Any countdown in flight belongs to elements that are about to be thrown
   * away. Leaving it running would tick against detached nodes and then fire a
   * capture at a `<video>` that is no longer on the page.
   *
   * The capture path clears `countdown` before it re-renders, so this only
   * catches genuinely orphaned timers.
   */
  countdown?.abort();
  countdown = null;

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
      <button id="manual" class="link">Type my measurements instead</button>
    `;
    section.querySelector<HTMLButtonElement>('#manual')!.onclick = () => {
      state.step = 'manual';
      state.error = null;
      render();
    };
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
      <div class="shot">
        <video id="video" autoplay playsinline muted></video>
        <div id="countdown" class="countdown" hidden></div>
      </div>
      <button id="shutter" ${state.busy ? 'disabled' : ''}>
        ${state.busy ? 'Working…' : `Capture in ${COUNTDOWN_SECONDS}s`}
      </button>
      <p class="step-count">Step ${isFullBody ? 2 : 3} of 3</p>
    `;

    const video = section.querySelector<HTMLVideoElement>('#video')!;
    void startCamera()
      .then((s) => {
        video.srcObject = s;
      })
      .catch((e: Error) => {
        /**
         * A timeout here is not a broken camera — it is a permission prompt
         * that Chrome had nowhere to draw. Say that, and say what to do,
         * because "Camera unavailable: CAMERA_PROMPT_TIMEOUT" would send
         * someone hunting through their system settings for no reason.
         */
        const blocked = e.message === 'CAMERA_PROMPT_TIMEOUT';
        state.cameraPromptBlocked = blocked;
        state.error = blocked
          ? 'The camera permission prompt never appeared — Chrome cannot show one over a ' +
            'side panel. Allow the camera once in a normal tab and this panel will pick ' +
            'up the same permission.'
          : `Camera unavailable: ${e.message}`;
        render();
      });

    const shutter = section.querySelector<HTMLButtonElement>('#shutter')!;
    const counter = section.querySelector<HTMLDivElement>('#countdown')!;

    shutter.onclick = async () => {
      // A second press during the countdown calls it off rather than queueing
      // another one — the button relabels itself, so that is what it now means.
      if (countdown) {
        countdown.abort();
        return;
      }

      /**
       * Tick the countdown in place, never through `render()`.
       *
       * A re-render rebuilds the `<video>`, and the replacement takes a moment
       * to attach the stream — that is exactly the bug that made Capture
       * photograph a 0x0 frame. So the counter writes straight to its own
       * node and leaves the live video element untouched for the whole five
       * seconds.
       */
      const signal = (countdown = new AbortController()).signal;
      try {
        for (let n = COUNTDOWN_SECONDS; n > 0; n--) {
          counter.hidden = false;
          counter.textContent = String(n);
          shutter.textContent = 'Cancel';
          await wait(1000, signal);
        }
      } catch {
        counter.hidden = true;
        shutter.textContent = `Capture in ${COUNTDOWN_SECONDS}s`;
        countdown = null;
        return;
      }

      counter.hidden = true;
      countdown = null;

      /**
       * Grab the frame BEFORE anything re-renders.
       *
       * `render()` replaces the whole subtree, which destroys this `<video>`
       * and builds a fresh one whose stream has not attached yet. Setting
       * `busy` first — to disable the button and show "Working…" — therefore
       * meant capturing from an element with `videoWidth === 0`: a blank
       * frame, and a capture that could never succeed no matter how well the
       * user stood. The feedback has to come after the pixels are safely out.
       */
      let frame: { bitmap: ImageBitmap; dataUrl: string };
      try {
        frame = await capture(video);
      } catch (e) {
        state.error = (e as Error).message;
        render();
        return;
      }

      state.busy = true;
      state.error = null;
      render();

      try {
        const { bitmap, dataUrl } = frame;

        if (isFullBody) {
          const pose = await detectPose(bitmap);

          /**
           * Run the real quality gate here, not just pose detection.
           *
           * The comment that used to sit here said the camera step rejected a
           * bad capture, but `detectPose` only asks whether a person is in the
           * frame at all. The gate that actually matters — every required
           * landmark above the visibility threshold, ankles included — lived
           * only on the server, so a full-body shot with the feet cut off
           * sailed through, and the user learned about it *after* taking the
           * portrait, in a message telling them to fix their whole-body
           * framing while looking at the head-and-shoulders screen.
           *
           * Validating here costs one extra derivation and means the failure
           * arrives while they are still standing where they can fix it. The
           * server still validates; it remains the authority.
           */
          // Unreachable in the normal flow — the height step gates this one —
          // but the derivation cannot be scaled without it, so say so rather
          // than assert past it.
          if (state.heightCm == null) throw new Error('Enter your height before scanning.');
          deriveMeasurements(pose.worldLandmarks, state.heightCm);

          state.fullBodyPose = pose;
          state.step = 'portrait';
        } else {
          state.portraitDataUrl = dataUrl;
          await submit();
          return;
        }
      } catch (e) {
        state.error = e instanceof PoseQualityError ? describePoseFailure(e) : (e as Error).message;
      } finally {
        state.busy = false;
        render();
      }
    };
  }

  if (state.step === 'account') {
    /**
     * Step one of three.
     *
     * The account exists before the measurements so that everything after it
     * is written to a real user id. Onboarding signed-out would produce an
     * anonymous profile that then has to be replayed into the account on first
     * sign-in — a path that exists for the extension's sake but is pure
     * downside here, where an account is being created anyway.
     */
    section.innerHTML = `
      <h1>Create your account</h1>
      <p class="muted">Your measurements and photo are saved to this account, so the
      Slip extension picks them up wherever you sign in.</p>

      <label for="a-email">Email</label>
      <input id="a-email" type="email" autocomplete="email" placeholder="you@example.com" />

      <label for="a-password">Password</label>
      <input id="a-password" type="password" autocomplete="new-password"
             placeholder="At least 8 characters" />

      <button id="a-submit" ${state.busy ? 'disabled' : ''}>
        ${state.busy ? 'Working…' : 'Create account'}
      </button>
      <button id="a-signin" class="link">I already have an account</button>
      <button id="a-demo" class="link">Judging Slip? Use the demo account</button>
      <p class="step-count">Step 1 of 3</p>
    `;

    const emailEl = section.querySelector<HTMLInputElement>('#a-email')!;
    const passwordEl = section.querySelector<HTMLInputElement>('#a-password')!;

    const submit = (mode: 'sign-up' | 'sign-in') => {
      const email = emailEl.value.trim();
      const password = passwordEl.value;

      if (!email.includes('@')) {
        state.error = 'Enter a valid email address.';
        render();
        return;
      }
      if (password.length < 8) {
        state.error = 'Use a password of at least 8 characters.';
        render();
        return;
      }
      void submitAccount(email, password, mode);
    };

    section.querySelector<HTMLButtonElement>('#a-submit')!.onclick = () => submit('sign-up');
    // Resuming, not starting over: someone who abandoned onboarding halfway
    // should be able to come back and finish rather than be told the email is
    // taken and left there.
    section.querySelector<HTMLButtonElement>('#a-signin')!.onclick = () => submit('sign-in');

    // The seeded judge account, one click away. A judge should never have to
    // dig through a README to see the product work.
    section.querySelector<HTMLButtonElement>('#a-demo')!.onclick = () => {
      emailEl.value = 'judge@slip.demo';
      passwordEl.value = 'TryItOn2026!';
      submit('sign-in');
    };
  }

  if (state.step === 'photo') {
    /**
     * Step three: the mannequin.
     *
     * A file picker, not a camera. This page can be opened as a tab where the
     * camera would work, but the same page is embedded in the extension's side
     * panel, where Chrome will not draw a permission prompt at all. One control
     * that works in both places beats two that each work in one.
     */
    section.innerHTML = `
      <h1>Add your photo</h1>
      <p class="muted">This is the photo clothes get shown on. Chest up, shoulders and
      face clearly visible, plain background if you can — it works best when the
      subject fills most of the frame.</p>

      <input id="p-file" type="file" accept="image/*" />
      <img id="p-preview" class="preview" hidden alt="Your photo" />

      <button id="p-save" ${state.busy ? 'disabled' : ''} disabled>
        ${state.busy ? 'Saving…' : 'Finish'}
      </button>
      <button id="p-skip" class="link">Skip for now — I'll add it later</button>
      <p class="step-count">Step 3 of 3</p>
    `;

    const fileEl = section.querySelector<HTMLInputElement>('#p-file')!;
    const preview = section.querySelector<HTMLImageElement>('#p-preview')!;
    const save = section.querySelector<HTMLButtonElement>('#p-save')!;
    let picked: string | null = null;

    fileEl.onchange = () => {
      const file = fileEl.files?.[0];
      if (!file) return;

      void readFile(file)
        .then((dataUrl) => {
          picked = dataUrl;
          // Show it back before committing: a wrong or sideways photo is
          // obvious here and invisible once it is only a row in a table.
          preview.src = dataUrl;
          preview.hidden = false;
          save.disabled = state.busy;
        })
        .catch((e: Error) => {
          state.error = e.message;
          render();
        });
    };

    save.onclick = () => {
      if (picked) void submitPhoto(picked);
    };

    // Measurements are already saved by this point, so skipping costs nothing
    // and the extension can collect the photo later.
    section.querySelector<HTMLButtonElement>('#p-skip')!.onclick = () => {
      state.step = 'done';
      state.error = null;
      render();
    };
  }

  if (state.step === 'manual') {
    /**
     * The camera-free path.
     *
     * Chrome will not show a permission prompt over a side panel, so the scan
     * cannot run there at all. Four numbers from a tape measure need no
     * permission and work anywhere — and for chest, waist and hip they are
     * better input than the scan, which infers those from landmark widths.
     *
     * Only the three circumferences are required. Shoulder, arm and inseam are
     * offered because some size charts use them, but most people have not
     * measured them, and estimating those from height is a far smaller
     * compromise than turning someone away.
     */
    section.innerHTML = `
      <h1>Your measurements</h1>
      <p class="muted">Use a tape measure, snug but not tight. Chest, waist and hip are
      the three that decide most size charts — the rest are optional and get
      estimated from your height. You only do this once.</p>

      <label for="m-height">Height (cm)</label>
      <input id="m-height" type="number" inputmode="numeric" placeholder="e.g. 178" />

      <label for="m-chest">Chest (cm)</label>
      <input id="m-chest" type="number" inputmode="numeric" placeholder="fullest part" />

      <label for="m-waist">Waist (cm)</label>
      <input id="m-waist" type="number" inputmode="numeric" placeholder="natural waist, above the navel" />

      <label for="m-hip">Hip (cm)</label>
      <input id="m-hip" type="number" inputmode="numeric" placeholder="fullest part of the seat" />

      <details>
        <summary>Optional — improves sleeve and trouser fit</summary>
        <label for="m-inseam">Inseam (cm)</label>
        <input id="m-inseam" type="number" inputmode="numeric" placeholder="crotch to floor" />
        <label for="m-shoulder">Shoulder width (cm)</label>
        <input id="m-shoulder" type="number" inputmode="numeric" placeholder="shoulder point to shoulder point" />
        <label for="m-arm">Arm length (cm)</label>
        <input id="m-arm" type="number" inputmode="numeric" placeholder="shoulder to wrist" />
      </details>

      <button id="m-save" ${state.busy ? 'disabled' : ''}>
        ${state.busy ? 'Saving…' : 'Save measurements'}
      </button>
      <button id="m-back" class="link">Use the camera to measure me instead</button>
      <p class="step-count">Step 2 of 3</p>
    `;

    section.querySelector<HTMLButtonElement>('#m-back')!.onclick = () => {
      state.step = 'height';
      state.error = null;
      render();
    };

    section.querySelector<HTMLButtonElement>('#m-save')!.onclick = () => {
      const read = (id: string): number | undefined => {
        const raw = section.querySelector<HTMLInputElement>(id)!.value.trim();
        if (raw === '') return undefined;
        const value = Number(raw);
        return Number.isFinite(value) ? value : NaN;
      };

      const values = {
        heightCm: read('#m-height'),
        chestCm: read('#m-chest'),
        waistCm: read('#m-waist'),
        hipCm: read('#m-hip'),
        inseamCm: read('#m-inseam'),
        shoulderWidthCm: read('#m-shoulder'),
        armLengthCm: read('#m-arm'),
      };

      // Catch blanks and typos here — the server validates ranges, but it
      // cannot tell "left empty" from "typed nonsense" as clearly as this can.
      for (const [field, value] of Object.entries(values)) {
        if (value !== undefined && Number.isNaN(value)) {
          state.error = `${field.replace(/Cm$/, '')} must be a number.`;
          render();
          return;
        }
      }
      if (!values.heightCm || !values.chestCm || !values.waistCm || !values.hipCm) {
        state.error = 'Height, chest, waist and hip are all needed.';
        render();
        return;
      }

      void submitManual(values);
    };
  }

  if (state.step === 'done') {
    section.innerHTML = `
      <h1>You're set</h1>
      <p class="muted">Everything is saved to <strong>${state.email ?? 'your account'}</strong>.</p>
      <p class="muted">Open the Slip panel on any product page and sign in with that
      email — your measurements and photo come with you, and you can try things on
      straight away.</p>
      <p class="muted">You can close this tab.</p>
    `;
  }

  app.appendChild(section);

  /**
   * Errors go to the TOP, not the bottom.
   *
   * The camera step renders a 3:4 video at full width, which in a ~310px panel
   * is over 400px tall — the Capture button is already near the fold and
   * anything appended after it lands off-screen. An error the user has to
   * scroll to find is, from where they are sitting, no error at all: the button
   * appears to do nothing. `prepend` puts it where they are already looking.
   */
  /**
   * Progress goes to the top for the same reason as errors.
   *
   * The shutter button relabels itself "Working…", but it sits below a
   * 400px-tall video and is usually off-screen, so a slow first capture looks
   * exactly like a dead button. The pose model is several megabytes and only
   * downloads on the first Capture, which is precisely when a new user is
   * deciding whether this thing is broken.
   */
  if (state.busy) {
    const status = document.createElement('p');
    status.className = 'muted';
    status.textContent = 'Working… the pose model downloads on the first capture.';
    app.prepend(status);
  }

  if (state.error) {
    const error = document.createElement('p');
    error.className = 'error';
    error.textContent = state.error;
    app.prepend(error);
    error.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Recovery for the blocked-prompt case.
   *
   * Chrome cannot draw a permission prompt over a side panel, so inside the
   * panel's iframe `getUserMedia` never settles. The grant is per-origin, and
   * this page is served from our own origin, so the way out is to open the
   * same URL as a top-level tab, grant there once, and come back — the iframe
   * then inherits the grant and needs no prompt at all.
   *
   * `window.open` is used rather than a chrome API because this page is not an
   * extension page; it has no access to `chrome.tabs`. A user gesture is
   * required, which a click satisfies.
   */
  if (state.cameraPromptBlocked) {
    const actions = document.createElement('div');
    actions.className = 'step';

    const openTab = document.createElement('button');
    openTab.textContent = 'Open in a tab to allow the camera';
    openTab.onclick = () => window.open(location.href, '_blank', 'noopener');

    const retry = document.createElement('button');
    retry.textContent = 'I allowed it — try again';
    retry.onclick = () => {
      state.error = null;
      state.cameraPromptBlocked = false;
      render();
    };

    actions.append(openTab, retry);
    app.appendChild(actions);
  }
}

render();
