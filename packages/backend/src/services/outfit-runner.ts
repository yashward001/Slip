import { planOutfit, type OutfitItem } from '@slip/shared';
import type { TryOnResult } from '@slip/shared';
import { createTryOnTask, uploadPersonImage } from './youcam.js';
import { resolver } from './tasks.js';
import { fetchableGarmentUrl, GarmentImageError } from './garment-image.js';
import { persistTryOnResult } from './storage.js';

/**
 * Wearing several garments at once, on an API that renders one at a time.
 *
 * YouCam takes a subject and a single garment. An outfit is therefore a chain:
 * the person photo takes the first garment, the *result* becomes the subject
 * for the second, and so on. Each link is a credit and a round trip, which
 * shapes everything below.
 *
 * ## Why a partial result is kept
 *
 * If the third garment fails, the first two were still rendered and paid for.
 * Discarding that image would charge someone for nothing and tell them only
 * that something went wrong. The run reports which garment failed and hands
 * back the last good image, so a shirt-and-trousers result survives a blazer
 * that would not render.
 *
 * ## Why this is in-memory
 *
 * Same as the single-garment path: runs live in this process and do not
 * survive a restart. A chain takes tens of seconds, so that window is real but
 * small, and durable job state is a much larger change than this feature
 * justifies.
 */

export interface OutfitStep {
  id: string;
  label: string;
  category: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed';
}

export interface OutfitRun {
  outfitId: string;
  userId: string;
  status: 'processing' | 'succeeded' | 'failed';
  steps: OutfitStep[];
  /** The last successfully rendered image, even when a later step failed. */
  result: TryOnResult | null;
  /** How many garments made it on. Lets the UI say "2 of 3". */
  completed: number;
  error: { code: string; message: string; userMessage: string; retryable: boolean } | null;
  createdAt: number;
}

const runs = new Map<string, OutfitRun>();

export function getOutfitRun(outfitId: string): OutfitRun | null {
  return runs.get(outfitId) ?? null;
}

/** Trim runs older than an hour, so a long-lived process does not accumulate. */
function evictStale(): void {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [id, run] of runs) if (run.createdAt < cutoff) runs.delete(id);
}

export interface StartOutfitInput {
  outfitId: string;
  userId: string;
  /** The subject to start from — the user's stored portrait. */
  personFileId: string;
  items: OutfitItem[];
}

/**
 * Download a rendered result so it can be re-uploaded as the next subject.
 *
 * The chain needs the *image*, not a URL: YouCam identifies a subject by
 * `file_id`, which only an upload produces.
 */
async function downloadResult(url: string): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not read the intermediate render (HTTP ${response.status}).`);
  }
  return {
    bytes: await response.arrayBuffer(),
    contentType: response.headers.get('content-type') ?? 'image/jpeg',
  };
}

/**
 * Run the chain. Returns immediately; progress lands on the run record.
 *
 * Deliberately not awaited by the route: a four-garment outfit takes longer
 * than any sensible request timeout, so the client polls instead.
 */
export function startOutfitRun(input: StartOutfitInput): OutfitRun {
  evictStale();

  const plan = planOutfit(input.items);
  if (!plan.ok) {
    // Should not reach here — the route validates first — but a run that
    // cannot be ordered must never reach the paid part of this function.
    const run: OutfitRun = {
      outfitId: input.outfitId,
      userId: input.userId,
      status: 'failed',
      steps: [],
      result: null,
      completed: 0,
      error: {
        code: 'invalid_parameter',
        message: plan.reason,
        userMessage: plan.reason,
        retryable: false,
      },
      createdAt: Date.now(),
    };
    runs.set(input.outfitId, run);
    return run;
  }

  const run: OutfitRun = {
    outfitId: input.outfitId,
    userId: input.userId,
    status: 'processing',
    steps: plan.ordered.map((item) => ({
      id: item.id,
      label: item.label ?? item.id,
      category: item.garmentCategory,
      status: 'pending',
    })),
    result: null,
    completed: 0,
    error: null,
    createdAt: Date.now(),
  };
  runs.set(input.outfitId, run);

  void execute(run, plan.ordered, input.personFileId);
  return run;
}

async function execute(
  run: OutfitRun,
  ordered: OutfitItem[],
  startingFileId: string,
): Promise<void> {
  let personFileId = startingFileId;
  let lastResultUrl: string | null = null;

  for (const [index, item] of ordered.entries()) {
    const step = run.steps[index]!;
    step.status = 'running';

    try {
      // Same reason as the single-garment path: retailers block third-party
      // fetches of their CDN, so YouCam gets a URL on our bucket instead.
      const garmentUrl = await fetchableGarmentUrl(
        item.garmentImageUrl,
        item.productUrl,
        item.alternateImageUrls ?? [],
      );

      const taskId = await createTryOnTask({
        personFileId,
        garmentImageUrl: garmentUrl,
        garmentCategory: item.garmentCategory,
      });

      const state = await resolver().await(taskId);

      if (state.status !== 'succeeded' || !state.resultUrl) {
        step.status = 'failed';
        run.status = 'failed';
        run.error = state.error?.toJSON() ?? {
          code: 'unknown',
          message: `Step ${index + 1} failed`,
          userMessage: `The ${step.label} didn't render. ${
            run.completed > 0 ? 'The image below has everything up to it.' : ''
          }`.trim(),
          retryable: true,
        };
        // Keep whatever was rendered before this — it was paid for.
        if (lastResultUrl) run.result = await persistTryOnResult(lastResultUrl, run.userId);
        return;
      }

      step.status = 'succeeded';
      run.completed += 1;
      lastResultUrl = state.resultUrl;

      /**
       * Re-upload this render as the subject for the next garment.
       *
       * Skipped on the final garment: nothing follows it, and an upload costs
       * a request and a stored file for no benefit.
       */
      if (index < ordered.length - 1) {
        const { bytes, contentType } = await downloadResult(state.resultUrl);
        const ref = await uploadPersonImage(bytes, contentType);
        personFileId = ref.fileId;
      }
    } catch (e) {
      step.status = 'failed';
      run.status = 'failed';

      // Say what actually happened. "Try again" is wrong when a retailer has
      // refused us outright, and that is the common case here.
      const isImage = e instanceof GarmentImageError;
      run.error = {
        code: isImage ? 'error_download_image' : 'unknown',
        message: (e as Error).message,
        userMessage: isImage
          ? `${step.label}: ${e.userMessage}`
          : (e as Error).message,
        retryable: isImage ? e.retryable : true,
      };

      if (lastResultUrl) run.result = await persistTryOnResult(lastResultUrl, run.userId);
      return;
    }
  }

  // Re-host the final image, exactly as the single-garment path does, so it is
  // durable enough to save to the cart.
  if (lastResultUrl) {
    run.result = await persistTryOnResult(lastResultUrl, run.userId);
  }
  run.status = 'succeeded';
}
