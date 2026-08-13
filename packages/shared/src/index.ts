/**
 * @slip/shared — the one brain.
 *
 * Consumed by the extension, the mobile app, the scan page, and the backend.
 * Everything here must be environment-agnostic: no `chrome.*`, no
 * `process.env`, no `fetch` at module scope, no secrets.
 */

export * from './types/index.js';
export * from './fit/index.js';
export * from './adapters/index.js';
export * from './vto/index.js';
export * from './extract/index.js';
export * from './cart/index.js';
