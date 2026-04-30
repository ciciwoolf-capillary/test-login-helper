/**
 * Popup script — handles settings, favorites, and QR code generation.
 */
(async function () {
  // --- DOM refs ---
  const tabBtns = document.querySelectorAll('.tab');
  const tabContents = document.querySelectorAll('.tab-content');
  const dataSourceSelect = document.getElementById('data-source');
  const envSelect = document.getElementById('environment');
  const sanityFields = document.getElementById('sanity-fields');
  const databricksFields = document.getElementById('databricks-fields');
  const sanityKeyInput = document.getElementById('sanity-api-key');
  const databricksKeyInput = document.getElementById('databricks-api-key');
  const databricksUrlInput = document.getElementById('databricks-url');
  const saveBtn = document.getElementById('save-settings');
  const statusMsg = document.getElementById('settings-status');
  const favList = document.getElementById('favorites-list');
  const qrModal = document.getElementById('qr-modal');
  const qrCanvasWrap = document.getElementById('qr-canvas-wrap');
  const qrEmailEl = document.getElementById('qr-email');
  const qrCloseBtn = document.getElementById('qr-close');

  // --- Tab switching ---
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabBtns.forEach((b) => b.classList.remove('active'));
      tabContents.forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');

      if (btn.dataset.tab === 'favorites') renderFavorites();
    });
  });

  // --- Data source toggle ---
  dataSourceSelect.addEventListener('change', () => {
    const isDatabricks = dataSourceSelect.value === 'databricks';
    sanityFields.classList.toggle('hidden', isDatabricks);
    databricksFields.classList.toggle('hidden', !isDatabricks);
  });

  // --- Show/hide API key toggles ---
  document.getElementById('toggle-sanity-key').addEventListener('click', () => {
    sanityKeyInput.type = sanityKeyInput.type === 'password' ? 'text' : 'password';
  });
  document.getElementById('toggle-databricks-key').addEventListener('click', () => {
    databricksKeyInput.type = databricksKeyInput.type === 'password' ? 'text' : 'password';
  });

  // --- Load settings ---
  const settings = await Storage.getSettings();
  dataSourceSelect.value = settings.dataSource || 'sanity';
  envSelect.value = settings.environment || 'stg';
  sanityKeyInput.value = settings.sanityApiKey || '';
  databricksKeyInput.value = settings.databricksApiKey || '';
  databricksUrlInput.value = settings.databricksBaseUrl || '';
  dataSourceSelect.dispatchEvent(new Event('change'));

  // --- Save settings ---
  saveBtn.addEventListener('click', async () => {
    const newSettings = {
      dataSource: dataSourceSelect.value,
      environment: envSelect.value,
      sanityApiKey: sanityKeyInput.value.trim(),
      databricksApiKey: databricksKeyInput.value.trim(),
      databricksBaseUrl: databricksUrlInput.value.trim(),
    };
    await Storage.saveSettings(newSettings);

    // Notify content scripts of settings change
    chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED', settings: newSettings });

    showStatus('Settings saved!', 'success');
  });

  function showStatus(msg, type) {
    statusMsg.textContent = msg;
    statusMsg.className = `status-msg ${type}`;
    statusMsg.classList.remove('hidden');
    setTimeout(() => statusMsg.classList.add('hidden'), 2000);
  }

  // --- Favorites ---
  async function renderFavorites() {
    const favorites = await Storage.getFavorites();

    if (!favorites.length) {
      favList.innerHTML = '<p class="empty-state">No favorites saved yet.</p>';
      return;
    }

    // Group by environment
    const grouped = {};
    for (const fav of favorites) {
      const env = fav.env || 'unknown';
      if (!grouped[env]) grouped[env] = [];
      grouped[env].push(fav);
    }

    let html = '';
    for (const [env, users] of Object.entries(grouped).sort()) {
      html += `<div class="fav-group-label">${env.toUpperCase()}</div>`;
      for (const user of users) {
        html += `
          <div class="fav-item" data-id="${user.id}" data-env="${user.env}">
            <div class="fav-info">
              <div class="fav-name">${esc(user.firstName)} ${esc(user.lastName)}</div>
              <div class="fav-detail">${esc(user.email)} · ${esc(user.client)}</div>
            </div>
            <div class="fav-actions">
              <button class="btn-sm btn-qr" data-action="qr" data-email="${esc(user.email)}" title="Show QR">QR</button>
              <button class="btn-sm btn-login" data-action="login" title="Login as this user">Login</button>
              <button class="btn-remove" data-action="remove" title="Remove from favorites">&times;</button>
            </div>
          </div>`;
      }
    }
    favList.innerHTML = html;

    // Bind actions
    favList.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const item = e.target.closest('.fav-item');
        const id = item.dataset.id;
        const env = item.dataset.env;
        const action = e.target.dataset.action;

        if (action === 'remove') {
          handleRemoveFavorite(id, env);
        } else if (action === 'login') {
          handleLoginFromFavorite(id, env);
        } else if (action === 'qr') {
          showQR(e.target.dataset.email);
        }
      });
    });
  }

  async function handleRemoveFavorite(id, env) {
    await Storage.removeFavorite(id, env);
    renderFavorites();
  }

  async function handleLoginFromFavorite(id, env) {
    const favorites = await Storage.getFavorites();
    const user = favorites.find((f) => f.id === id && f.env === env);
    if (!user) return;

    // Send login command to the active tab's content script via background
    chrome.runtime.sendMessage({ type: 'LOGIN_USER', user });
  }

  // --- QR Code ---
  function showQR(email) {
    qrCanvasWrap.innerHTML = '';
    qrEmailEl.textContent = email;

    if (typeof QRCode !== 'undefined') {
      new QRCode(qrCanvasWrap, {
        text: email,
        width: 180,
        height: 180,
        colorDark: '#1a1a1a',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M,
      });
    } else {
      qrCanvasWrap.innerHTML = '<p style="color:#999">QR library not loaded</p>';
    }

    qrModal.classList.remove('hidden');
  }

  qrCloseBtn.addEventListener('click', () => {
    qrModal.classList.add('hidden');
  });

  qrModal.addEventListener('click', (e) => {
    if (e.target === qrModal) qrModal.classList.add('hidden');
  });

  // --- Helpers ---
  function esc(str) {
    const el = document.createElement('span');
    el.textContent = str || '';
    return el.innerHTML;
  }
})();
