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

  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },

  content_scripts: [
    {
      matches: hostMatches,
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
    },
  ],

  permissions: [
    'sidePanel',
    // Persists the body profile and the last-seen product between sessions.
    'storage',
    // Lets the background worker know which tab the side panel belongs to.
    'tabs',
    // Fires when a retailer SPA navigates without a full page load.
    'webNavigation',
  ],

  host_permissions: hostMatches,
});
