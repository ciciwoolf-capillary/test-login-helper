/**
 * Service worker — routes messages between popup and content scripts.
 */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Forward login command from popup to the active tab's content script
  if (msg.type === "LOGIN_USER") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, msg, (response) => {
          sendResponse(response || { ok: false });
        });
      } else {
        sendResponse({ ok: false, error: "No active tab" });
      }
    });
    return true; // Keep channel open for async sendResponse
  }

  // Force logout: clear auth cookies for all known domains
  if (msg.type === "FORCE_LOGOUT") {
    (async () => {
      try {
        // Fixed auth domains — always cleared
        const authDomains = [
          'https://nonprod.identity.healthsafe-id.com',
          'https://stage.optumengage.com',
          'https://1126.rallyengage.com',
        ];

        // Auth cookie names to target on the current origin (e.g. localhost)
        // Only these are cleared — dev server cookies are left alone
        const authCookieNames = [
          'auth_token', 'hsid_token', 'JSESSIONID', 'session', 'connect.sid',
          'access_token', 'refresh_token', 'id_token',
        ];

        let removed = 0;

        // Clear all cookies on the fixed auth domains
        for (const domain of authDomains) {
          const cookies = await chrome.cookies.getAll({ url: domain });
          for (const cookie of cookies) {
            await chrome.cookies.remove({ url: domain + cookie.path, name: cookie.name });
            removed++;
          }
        }

        // On the current origin (e.g. localhost), only clear known auth cookies
        if (msg.origin) {
          const cookies = await chrome.cookies.getAll({ url: msg.origin });
          for (const cookie of cookies) {
            if (authCookieNames.some(name => cookie.name.toLowerCase().includes(name.toLowerCase()))) {
              await chrome.cookies.remove({ url: msg.origin + cookie.path, name: cookie.name });
              removed++;
            }
          }
        }

        // Clear stored login email
        await chrome.storage.local.remove('oe_login_email');

        sendResponse({ ok: true, removed });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();
    return true; // Keep channel open for async
  }

  // Forward settings update from popup to all matching content scripts
  if (msg.type === "SETTINGS_UPDATED") {
    chrome.tabs.query({}, (tabs) => {
      for (const tab of tabs) {
        if (isMatchingTab(tab.url)) {
          chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
        }
      }
    });
    sendResponse({ ok: true });
  }
});

/**
 * Check if a tab URL matches our target environments.
 */
function isMatchingTab(url) {
  if (!url) return false;
  return url.includes("nonprod.identity.healthsafe-id.com");
}
