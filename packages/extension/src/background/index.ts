import { resolveAdapterForUrl } from '@slip/shared';

/**
 * MV3 service worker.
 *
 * Owns side-panel lifecycle and nothing else. It is not a proxy for API calls —
 * the side panel talks to our backend directly — and it holds no long-lived
 * state, because MV3 terminates the worker aggressively when idle.
 */

// Clicking the toolbar icon opens the side panel for that tab.
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
});

/** Enable the panel only on retailers we have an adapter for. */
async function syncPanelForTab(tabId: number, url: string | undefined): Promise<void> {
  const supported = Boolean(url && resolveAdapterForUrl(url));

  await chrome.sidePanel.setOptions({
    tabId,
    path: 'src/sidepanel/index.html',
    enabled: supported,
  });
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' || changeInfo.url) {
    void syncPanelForTab(tabId, changeInfo.url ?? tab.url);
  }
});

// Retailer SPAs change route without a tab update event.
chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId !== 0) return;
  void syncPanelForTab(details.tabId, details.url);
});

// TODO(background): forward PRODUCT_DETECTED to the side panel if it turns out
// the panel misses messages sent while it was closed. Currently the panel
// requests a rescan on mount instead, which avoids caching state in a worker
// that MV3 may kill at any moment.
