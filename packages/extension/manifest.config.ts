import { defineManifest } from '@crxjs/vite-plugin';
import { supportedHostnames } from '@slip/shared';

/**
 * MV3 manifest.
 *
 * Host permissions and content-script matches are derived from the adapter
 * registry rather than hand-maintained, so adding a retailer to
 * `@slip/shared/adapters` is the only edit needed to support it.
 */
const hostMatches = supportedHostnames().flatMap((h) => [`*://*.${h}/*`, `*://${h}/*`]);

export default defineManifest({
  manifest_version: 3,
  name: 'Slip — try it on anywhere',
  version: '0.1.0',
  description: 'Virtual try-on and fit estimation on any supported clothing site.',

  // Side Panel API, not a popup: the panel must stay open while the user
  // browses and changes size selections on the page underneath.
  side_panel: {
    default_path: 'src/sidepanel/index.html',
  },

  action: {
    default_title: 'Open Slip',
  },

  /**
   * Entry-point basenames must be unique across the whole extension.
   *
   * These were both `index.ts`. Rollup names output chunks after the entry's
   * basename, so the two collided and crxjs wired the *content script* into
   * the service-worker loader — the background code was emitted to an orphan
   * chunk nothing imported. Clicking the toolbar icon then did nothing at all,
   * because setPanelBehavior never ran.
   *
   * `pnpm verify:extension` now asserts the two resolve to different files.
   */
  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },

  content_scripts: [
    {
      matches: hostMatches,
      js: ['src/content/content-script.ts'],
      run_at: 'document_idle',
    },
    {
      /**
       * Runs in the PAGE's context, not our isolated one.
       *
       * Content scripts share the DOM but not the JS context, so page globals
       * like `window.zara` are invisible to the script above. This one can see
       * them and relays the two ids we need over postMessage. It touches no
       * extension API and holds no credential — see the file header.
       */
      matches: hostMatches,
      js: ['src/content/page-bridge.ts'],
      run_at: 'document_idle',
      world: 'MAIN',
    },
  ],

  permissions: [
    'sidePanel',
    // Persists the body profile and the last-seen product between sessions.
    'storage',
    // The side panel asks which tab it belongs to, to request a rescan.
    'tabs',
    /**
     * Sign-in. `launchWebAuthFlow` opens the provider's flow in a managed
     * window and hands back the callback URL, which is what makes OAuth
     * workable in an extension without hosting a token hand-off page.
     */
    'identity',
  ],

  host_permissions: hostMatches,

  /**
   * Tier 1 is retailer-agnostic — it works on any site publishing a
   * schema.org ProductGroup, which is most of e-commerce. But a content
   * script cannot run where we hold no host permission.
   *
   * Requesting `<all_urls>` up front would make that work everywhere at the
   * cost of a "read all your data on every website" install prompt and a much
   * harder Web Store review. So the broad grant is *optional* instead: the
   * user opts a site in when they want Slip there, and tier 1 handles it from
   * that point with no adapter required.
   *
   * TODO(extension): surface the opt-in — chrome.permissions.request() from
   * the side panel when the user is on an unclaimed host.
   */
  optional_host_permissions: ['*://*/*'],
});
