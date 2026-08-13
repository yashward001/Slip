import { cp, mkdir, rm, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Publish the scan bundle into the backend's static directory.
 *
 * The backend serves this at /scan so both clients load the identical page —
 * the extension in an iframe, mobile in a WebView. Copying at build time keeps
 * the backend free of a bundler while still shipping one artifact.
 *
 * Also copies MediaPipe's WASM binaries out of node_modules. They are not
 * imported by the bundle (the FilesetResolver fetches them at runtime by path),
 * so nothing else would bring them along.
 */

const here = dirname(fileURLToPath(import.meta.url));
const scanRoot = resolve(here, '..');
const dist = resolve(scanRoot, 'dist');
const target = resolve(scanRoot, '../backend/public/scan');
const wasmSource = resolve(scanRoot, '../../node_modules/@mediapipe/tasks-vision/wasm');

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(dist, target, { recursive: true });

if (await exists(wasmSource)) {
  await cp(wasmSource, resolve(target, 'wasm'), { recursive: true });
  console.log('[scan] copied MediaPipe wasm runtime');
} else {
  console.warn(`[scan] MediaPipe wasm not found at ${wasmSource} — pose detection will not load`);
}

const modelPath = resolve(target, 'models/pose_landmarker_lite.task');
if (!(await exists(modelPath))) {
  console.warn(
    '[scan] pose_landmarker_lite.task is missing. Download it into ' +
      'packages/scan/public/models/ — see the README. The page will build and ' +
      'serve without it, but detection will fail at runtime.',
  );
}

console.log(`[scan] published to ${target}`);
