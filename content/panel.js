/**
 * Content script — single-panel UI with tabs: Users, Favorites, Settings.
 * Injected on matching Optum Engage / HealthSafeID pages.
 */
(async function () {
  const isLoginPage = window.location.href.startsWith('https://nonprod.identity.healthsafe-id.com/');

  // --- State ---
  let settings = await Storage.getSettings();
  let users = [];
  let selectedClient = '';
  let selectedAffiliation = '';
  let isCollapsed = false;
  let favoritesSet = new Set();
  let activeFilter = null; // { employers: Set<string>, affiliationsByEmployer: Map<string, Set<string>> }

  await DataProvider.init();

  // ===== App-origin stale-localStorage cleanup =====
  // When the user clicks Login on the HSID login page, handleLogin writes
  // oe_pending_login to chrome.storage.local (cross-origin). Here on the app
  // origin (e.g. stage.optumengage.com), read that flag and wipe the previous
  // user's per-session localStorage so User Details doesn't flash stale EFID /
  // tokens / client while onboarding a fresh user. oe_login_email is preserved.
  if (!isLoginPage) {
    try {
      const { oe_pending_login } = await chrome.storage.local.get('oe_pending_login');
      if (oe_pending_login) {
        ['externalFacingId', 'auth_token', 'hsidToken', 'employerId',
         'affiliationId', 'orgId', 'employerName'].forEach((k) => {
          try { localStorage.removeItem(k); } catch (_) {}
        });
        await chrome.storage.local.remove('oe_pending_login');
      }
    } catch (_) {}
  }

  // ===== Login Helper — only on HealthSafe-ID login page =====
  if (isLoginPage && !document.getElementById('oe-login-helper')) {
  await refreshFavoritesSet();

  // --- Build Panel ---
  const panel = document.createElement('div');
  panel.id = 'oe-login-helper';
  panel.innerHTML = `
    <div class="oe-panel-header" id="oe-header">
      <h2>Login Helper</h2>
      <button class="oe-collapse-btn" id="oe-collapse">&#x25BC;</button>
    </div>
    <div class="oe-panel-body" id="oe-body">

      <!-- Tabs -->
      <nav class="oe-tabs">
        <button class="oe-tab active" data-tab="users">Users</button>
        <button class="oe-tab" data-tab="favorites">Favorites</button>
        <button class="oe-tab" data-tab="settings">Settings</button>
      </nav>

      <!-- Users Tab -->
      <div class="oe-tab-content active" id="oe-tab-users">
        <div class="oe-field">
          <label>Environment</label>
          <select id="oe-env">
            <option value="stage-optum"${settings.environment === 'stage-optum' ? ' selected' : ''}>stage (stage.optumengage.com)</option>
            <option value="stage-2026"${settings.environment === 'stage-2026' ? ' selected' : ''}>1126 (1126.rallyengage.com)</option>
          </select>
        </div>

        <!-- Filter by Feature (collapsible) -->
        <div class="oe-filter-section" id="oe-filter-section">
          <div class="oe-filter-toggle" id="oe-filter-toggle">&#x25B6; Filter by Feature</div>
          <div class="oe-filter-body oe-hidden" id="oe-filter-body">
            <div class="oe-field">
              <label>Activity Type</label>
              <select id="oe-activity-type">
                <option value="">Select type...</option>
                <option value="rewardableActivity">Activity</option>
                <option value="rewardableXofYActivity">X of Y Activity</option>
                <option value="rewardableXofAnyMission">Mission (Any)</option>
                <option value="rewardableXofYMission">Mission (X of Y)</option>
                <option value="rewardableXofYChallenge">Challenge</option>
                <option value="rewardableQuiz">Quiz</option>
                <option value="rewardableXofYQuiz">X of Y Quiz</option>
                <option value="rewardableBiometricTarget">Biometric Target</option>
                <option value="rewardableXofYBiometric">X of Y Biometric</option>
                <option value="rewardableArticle">Article</option>
                <option value="rewardableVideo">Video</option>
                <option value="rewardableAttestationActivity">Attestation</option>
                <option value="rewardableHealthSurvey">Health Survey</option>
                <option value="rewardableStride">Stride</option>
                <option value="rewardableGymCheckin">Gym Check-in</option>
                <option value="affiliation">Affiliation (features)</option>
              </select>
            </div>
            <div class="oe-field">
              <label>Keyword (optional)</label>
              <input type="text" id="oe-activity-keyword" placeholder="e.g. Walk 10 miles">
            </div>
            <button class="oe-btn oe-btn-filter" id="oe-apply-filter">&#x1F50D; Apply Filter</button>
          </div>
          <!-- Status and clear remain visible when filter is collapsed -->
          <button class="oe-btn oe-btn-clear-filter oe-hidden" id="oe-clear-filter">&#x2715; Clear Filter</button>
          <div id="oe-filter-status" class="oe-filter-status oe-hidden"></div>
        </div>

        <div class="oe-field">
          <label>Client</label>
          <select id="oe-client"><option value="">Loading...</option></select>
        </div>
        <div class="oe-field">
          <label>Affiliation</label>
          <select id="oe-affiliation"><option value="">Select client first</option></select>
        </div>
        <div class="oe-field">
          <label>Search</label>
          <div class="oe-search-wrap">
            <span class="oe-search-icon">&#x1F50D;</span>
            <input type="text" id="oe-search" placeholder="EFID, name, or email...">
          </div>
        </div>
        <div id="oe-user-status" class="oe-filter-status oe-hidden"></div>
        <div class="oe-field oe-hidden" id="oe-user-select-wrap">
          <label>User <span id="oe-user-count" class="oe-user-count-inline"></span></label>
          <select id="oe-user-select"><option value="">Select a user...</option></select>
        </div>
        <div id="oe-user-detail-card" class="oe-user-detail-card oe-hidden"></div>

        <div class="oe-divider"><span>AND</span></div>

        <div class="oe-field">
          <label>Enter Username Directly</label>
          <input type="text" id="oe-username-direct" placeholder="Enter username/email...">
        </div>
        <div id="oe-username-actions" class="oe-username-actions oe-hidden">
          <div class="oe-username-hint">Clicking the button below will apply the default test user password and login through the full OTP flow.</div>
          <div class="oe-username-action-row">
            <button class="oe-btn oe-btn-login-username" id="oe-login-username">&#x1F512; Login with Username</button>
            <button class="oe-btn-star" id="oe-username-star" title="Save to favorites">&#x2606;</button>
          </div>
          <button class="oe-btn oe-btn-reset" id="oe-reset-selections">Reset Selections</button>
        </div>

        <div class="oe-divider"><span>SESSION</span></div>

        <button class="oe-btn oe-btn-force-logout" id="oe-force-logout">&#x1F6AB; Force Logout / Clear Session</button>
        <div id="oe-logout-status" class="oe-filter-status oe-hidden"></div>
      </div>

      <!-- Favorites Tab -->
      <div class="oe-tab-content" id="oe-tab-favorites">
        <div id="oe-fav-list" class="oe-fav-list">
          <div class="oe-empty">No favorites saved yet.</div>
        </div>
      </div>

      <!-- Settings Tab -->
      <div class="oe-tab-content" id="oe-tab-settings">

        <div id="oe-active-sources" class="oe-active-sources"></div>

        <div class="oe-source-section">
          <div class="oe-source-header">CSV Files <span class="oe-env-badge">new stage only</span></div>
          <div class="oe-field">
            <label>Loaded Files</label>
            <div id="oe-csv-sources" class="oe-csv-sources"></div>
          </div>
          <div class="oe-csv-add-section">
            <div class="oe-field">
              <label>Add CSV file(s)</label>
              <input type="file" id="oe-csv-upload" accept=".csv,.tsv,.txt" multiple>
            </div>
          </div>
          <button class="oe-btn oe-btn-clear-csv" id="oe-clear-csv">Clear All Data</button>
          <div id="oe-csv-status" class="oe-csv-status oe-hidden"></div>
        </div>

        <div class="oe-source-section">
          <div class="oe-source-header">Sanity CMS</div>
          <div class="oe-field">
            <label>API Key</label>
            <div class="oe-input-group">
              <input type="password" id="oe-sanity-key" placeholder="Enter Sanity API token" value="${esc(settings.sanityApiKey || '')}">
              <button class="oe-btn-icon" id="oe-toggle-sanity-key">Show</button>
            </div>
          </div>
          <button class="oe-btn oe-btn-save" id="oe-save-settings">Save Settings</button>
          <div id="oe-settings-status" class="oe-status oe-hidden"></div>
        </div>

      </div>

    </div>
  `;
  document.body.appendChild(panel);

  // --- DOM refs ---
  const envSelect = panel.querySelector('#oe-env');
  const clientSelect = panel.querySelector('#oe-client');
  const affilSelect = panel.querySelector('#oe-affiliation');
  const searchInput = panel.querySelector('#oe-search');
  const userStatusEl = panel.querySelector('#oe-user-status');
  const userSelectWrap = panel.querySelector('#oe-user-select-wrap');
  const userSelectEl = panel.querySelector('#oe-user-select');
  const userCountEl = panel.querySelector('#oe-user-count');
  const userDetailCard = panel.querySelector('#oe-user-detail-card');
  const favListEl = panel.querySelector('#oe-fav-list');
  const collapseBtn = panel.querySelector('#oe-collapse');
  const csvSourcesEl = panel.querySelector('#oe-csv-sources');
  const activeSourcesEl = panel.querySelector('#oe-active-sources');
  const filterToggle = panel.querySelector('#oe-filter-toggle');
  const filterBody = panel.querySelector('#oe-filter-body');
  const activityTypeSelect = panel.querySelector('#oe-activity-type');
  const activityKeywordInput = panel.querySelector('#oe-activity-keyword');
  const applyFilterBtn = panel.querySelector('#oe-apply-filter');
  const clearFilterBtn = panel.querySelector('#oe-clear-filter');
  const filterStatusEl = panel.querySelector('#oe-filter-status');
  const forceLogoutBtn = panel.querySelector('#oe-force-logout');
  const logoutStatusEl = panel.querySelector('#oe-logout-status');
  const usernameDirectInput = panel.querySelector('#oe-username-direct');
  const usernameActionsEl = panel.querySelector('#oe-username-actions');
  const loginUsernameBtn = panel.querySelector('#oe-login-username');
  const usernameStarBtn = panel.querySelector('#oe-username-star');
  const resetBtn = panel.querySelector('#oe-reset-selections');
  const sanityKeyInput = panel.querySelector('#oe-sanity-key');
  const csvUploadInput = panel.querySelector('#oe-csv-upload');
  const clearCsvBtn = panel.querySelector('#oe-clear-csv');
  const csvStatusEl = panel.querySelector('#oe-csv-status');
  const saveBtn = panel.querySelector('#oe-save-settings');
  const settingsStatus = panel.querySelector('#oe-settings-status');

  // ===== Tab Switching =====
  const tabBtns = panel.querySelectorAll('.oe-tab');
  const tabContents = panel.querySelectorAll('.oe-tab-content');

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabBtns.forEach((b) => b.classList.remove('active'));
      tabContents.forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      panel.querySelector(`#oe-tab-${btn.dataset.tab}`).classList.add('active');

      if (btn.dataset.tab === 'favorites') renderFavorites();
    });
  });

  // ===== Collapse toggle =====
  panel.querySelector('#oe-header').addEventListener('click', () => {
    isCollapsed = !isCollapsed;
    panel.classList.toggle('collapsed', isCollapsed);
    collapseBtn.innerHTML = isCollapsed ? '&#x25B2;' : '&#x25BC;';
  });

  // ===== Users Tab =====
  envSelect.addEventListener('change', () => {
    // Clear any active filter when env changes
    activeFilter = null;
    activityTypeSelect.value = '';
    activityKeywordInput.value = '';
    filterStatusEl.classList.add('oe-hidden');
    clearFilterBtn.classList.add('oe-hidden');
    loadClients();
  });
  clientSelect.addEventListener('change', () => {
    selectedClient = clientSelect.value;
    loadAffiliations();
  });
  affilSelect.addEventListener('change', () => {
    selectedAffiliation = affilSelect.value;
    loadUsers();
  });

  userSelectEl.addEventListener('change', () => {
    const id = userSelectEl.value;
    if (!id) {
      userDetailCard.classList.add('oe-hidden');
      return;
    }
    const user = users.find((u) => u.id === id);
    if (user) renderUserDetail(user);
  });

  let searchTimeout;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      const q = searchInput.value.trim();
      if (q.length >= 2) {
        searchUsers(q);
      } else if (q.length === 0) {
        loadUsers();
      }
    }, 300);
  });

  // ===== Filter by Feature =====
  filterToggle.addEventListener('click', () => {
    const isOpen = !filterBody.classList.contains('oe-hidden');
    filterBody.classList.toggle('oe-hidden');
    filterToggle.innerHTML = isOpen ? '&#x25B6; Filter by Feature' : '&#x25BC; Filter by Feature';
  });

  applyFilterBtn.addEventListener('click', async () => {
    const activityType = activityTypeSelect.value;
    if (!activityType) {
      filterStatusEl.textContent = 'Please select an activity type.';
      filterStatusEl.classList.remove('oe-hidden');
      return;
    }

    const keyword = activityKeywordInput.value.trim();
    applyFilterBtn.disabled = true;
    applyFilterBtn.textContent = 'Searching...';
    filterStatusEl.classList.add('oe-hidden');

    try {
      const pairs = await DataProvider.searchByAttribute(envSelect.value, activityType, keyword);

      if (!pairs.length) {
        filterStatusEl.textContent = 'No matching employers found.';
        filterStatusEl.classList.remove('oe-hidden');
        applyFilterBtn.disabled = false;
        applyFilterBtn.innerHTML = '&#x1F50D; Apply Filter';
        return;
      }

      // Build filter sets
      const employers = new Set();
      const affiliationsByEmployer = new Map();
      for (const p of pairs) {
        if (p.employerName) {
          employers.add(p.employerName);
          if (!affiliationsByEmployer.has(p.employerName)) {
            affiliationsByEmployer.set(p.employerName, new Set());
          }
          if (p.affiliationName) {
            affiliationsByEmployer.get(p.employerName).add(p.affiliationName);
          }
        }
      }

      activeFilter = { employers, affiliationsByEmployer };

      const typeName = activityTypeSelect.options[activityTypeSelect.selectedIndex].text;
      const desc = keyword ? `${typeName} matching "${keyword}"` : typeName;
      filterStatusEl.textContent = `Found ${employers.size} employer(s) with ${desc}`;
      filterStatusEl.classList.remove('oe-hidden');
      clearFilterBtn.classList.remove('oe-hidden');

      // Reload clients with filter applied, then collapse the filter section
      await loadClients();
      filterBody.classList.add('oe-hidden');
      filterToggle.innerHTML = '&#x25B6; Filter by Feature';
    } catch (err) {
      console.error('Filter error:', err);
      filterStatusEl.textContent = `Error: ${err.message}`;
      filterStatusEl.classList.remove('oe-hidden');
    }

    applyFilterBtn.disabled = false;
    applyFilterBtn.innerHTML = '&#x1F50D; Apply Filter';
  });

  clearFilterBtn.addEventListener('click', () => {
    activeFilter = null;
    activityTypeSelect.value = '';
    activityKeywordInput.value = '';
    filterStatusEl.classList.add('oe-hidden');
    clearFilterBtn.classList.add('oe-hidden');
    userSelectWrap.classList.add('oe-hidden');
    userDetailCard.classList.add('oe-hidden');
    userStatusEl.classList.add('oe-hidden');
    loadClients();
  });

  // ===== Username Direct Entry (mirrors login page input) =====
  usernameDirectInput.placeholder = 'Paste or type email...';

  // Also show actions when user types directly into the extension field
  usernameDirectInput.addEventListener('input', () => {
    const val = usernameDirectInput.value.trim();
    if (val.length > 0) {
      usernameActionsEl.classList.remove('oe-hidden');
      const isFav = favoritesSet.has(`${val}:${envSelect.value}`);
      usernameStarBtn.textContent = isFav ? '★' : '☆';
      usernameStarBtn.classList.toggle('favorited', isFav);
      usernameStarBtn.title = isFav ? 'Remove from favorites' : 'Save to favorites';
    } else {
      usernameActionsEl.classList.add('oe-hidden');
    }
  });

  function syncLoginFormUsername() {
    const loginEmail = document.querySelector('input[id="username"]');
    if (!loginEmail) return;

    const loginVal = loginEmail.value.trim();
    // Only sync from login form if it has a value — don't overwrite manual input
    if (loginVal.length > 0) {
      usernameDirectInput.value = loginVal;
      usernameActionsEl.classList.remove('oe-hidden');
      const isFav = favoritesSet.has(`${loginVal}:${envSelect.value}`);
      usernameStarBtn.textContent = isFav ? '★' : '☆';
      usernameStarBtn.classList.toggle('favorited', isFav);
      usernameStarBtn.title = isFav ? 'Remove from favorites' : 'Save to favorites';
    }
  }

  // Poll continuously — the login field may load async
  setInterval(syncLoginFormUsername, 500);

  loginUsernameBtn.addEventListener('click', () => {
    const email = usernameDirectInput.value.trim();
    if (!email) return;
    // Same pending-login signal as handleLogin — see that function's comment.
    try {
      chrome.storage.local.set({
        oe_login_email: email,
        oe_pending_login: Date.now(),
      });
    } catch (_) {}
    FormFiller.fillAndSubmit({ email });
  });

  usernameStarBtn.addEventListener('click', async () => {
    const email = usernameDirectInput.value.trim();
    if (!email) return;
    const env = envSelect.value;
    const key = `${email}:${env}`;
    const isFav = favoritesSet.has(key);

    if (isFav) {
      await Storage.removeFavorite(email, env);
      favoritesSet.delete(key);
      usernameStarBtn.textContent = '☆';
      usernameStarBtn.classList.remove('favorited');
      usernameStarBtn.title = 'Save to favorites';
    } else {
      const manualUser = {
        id: email,
        email,
        firstName: email.split('@')[0],
        lastName: '(manual)',
        client: '',
        affiliation: '',
        efid: '',
        env,
        source: 'manual',
        password: 'Password12345',
      };
      await Storage.addFavorite(manualUser);
      favoritesSet.add(key);
      usernameStarBtn.textContent = '★';
      usernameStarBtn.classList.add('favorited');
      usernameStarBtn.title = 'Remove from favorites';
    }
  });

  resetBtn.addEventListener('click', () => {
    usernameDirectInput.value = '';
    usernameActionsEl.classList.add('oe-hidden');
    clientSelect.value = '';
    affilSelect.innerHTML = '<option value="">Select client first</option>';
    userSelectWrap.classList.add('oe-hidden');
    userDetailCard.classList.add('oe-hidden');
    userStatusEl.classList.add('oe-hidden');
    searchInput.value = '';
    selectedClient = '';
    selectedAffiliation = '';
    loadClients();
  });

  // ===== Force Logout / Clear Session =====
  forceLogoutBtn.addEventListener('click', async () => {
    forceLogoutBtn.disabled = true;
    forceLogoutBtn.textContent = 'Clearing...';
    logoutStatusEl.classList.add('oe-hidden');

    try {
      // 1. Send message to background to clear cookies (chrome.cookies only works there)
      const response = await chrome.runtime.sendMessage({
        type: 'FORCE_LOGOUT',
        origin: window.location.origin,
      });

      if (!response.ok) {
        throw new Error(response.error || 'Failed to clear cookies');
      }

      // 2. Clear localStorage on the current page
      localStorage.clear();

      logoutStatusEl.textContent = `Session cleared (${response.removed} cookies removed). Reloading...`;
      logoutStatusEl.classList.remove('oe-hidden');

      // 3. Reload after a brief delay so user sees the message
      setTimeout(() => window.location.reload(), 1000);
    } catch (err) {
      console.error('[OE Extension] Force logout error:', err);
      logoutStatusEl.textContent = `Error: ${err.message}`;
      logoutStatusEl.classList.remove('oe-hidden');
      forceLogoutBtn.disabled = false;
      forceLogoutBtn.innerHTML = '&#x1F6AB; Force Logout / Clear Session';
    }
  });

  async function loadClients() {
    const env = envSelect.value;
    clientSelect.innerHTML = '<option value="">Loading...</option>';
    affilSelect.innerHTML = '<option value="">--</option>';
    userSelectWrap.classList.add('oe-hidden');
    userDetailCard.classList.add('oe-hidden');
    userStatusEl.classList.add('oe-hidden');
    selectedClient = '';
    selectedAffiliation = '';

    try {
      let clients = await DataProvider.getClients(env);

      // Apply attribute filter if active
      if (activeFilter) {
        // Use case-insensitive, normalized matching to handle naming differences
        const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
        const normalizedEmployers = new Map();
        for (const emp of activeFilter.employers) {
          normalizedEmployers.set(normalize(emp), emp);
        }

        const filtered = clients.filter(c => normalizedEmployers.has(normalize(c)));

        // If no exact matches found, show all clients but with a warning
        if (filtered.length === 0 && activeFilter.employers.size > 0) {
          filterStatusEl.textContent += ' (Warning: no matching test users found — showing all clients.)';
          filterStatusEl.classList.remove('oe-hidden');
        } else {
          clients = filtered;
        }
      }

      clientSelect.innerHTML = '<option value="">Select client...</option>';
      for (const c of clients) {
        clientSelect.innerHTML += `<option value="${esc(c)}">${esc(c)}</option>`;
      }
    } catch (err) {
      clientSelect.innerHTML = '<option value="">Error loading clients</option>';
      console.error('[LoginHelper]', err);
    }
  }

  async function loadAffiliations() {
    affilSelect.innerHTML = '<option value="">Loading...</option>';
    userSelectWrap.classList.add('oe-hidden');
    userDetailCard.classList.add('oe-hidden');
    userStatusEl.classList.add('oe-hidden');
    selectedAffiliation = '';

    if (!selectedClient) {
      affilSelect.innerHTML = '<option value="">Select client first</option>';
      return;
    }

    try {
      let affiliations = await DataProvider.getAffiliations(envSelect.value, selectedClient);

      // Apply attribute filter if active (use normalized matching)
      if (activeFilter) {
        const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
        // Find the CMS employer key that matches this client
        let allowed = null;
        for (const [emp, affils] of activeFilter.affiliationsByEmployer) {
          if (normalize(emp) === normalize(selectedClient)) {
            allowed = affils;
            break;
          }
        }
        if (allowed && allowed.size > 0) {
          const normalizedAllowed = new Set([...allowed].map(normalize));
          const filtered = affiliations.filter(a => normalizedAllowed.has(normalize(a)));
          if (filtered.length > 0) {
            affiliations = filtered;
          }
          // If no matches, show all affiliations for that client
        }
      }

      affilSelect.innerHTML = '<option value="">Select affiliation...</option>';
      for (const a of affiliations) {
        affilSelect.innerHTML += `<option value="${esc(a)}">${esc(a)}</option>`;
      }
    } catch (err) {
      affilSelect.innerHTML = '<option value="">Error loading</option>';
      console.error('[LoginHelper]', err);
    }
  }

  async function loadUsers() {
    if (!selectedClient || !selectedAffiliation) {
      userSelectWrap.classList.add('oe-hidden');
      userDetailCard.classList.add('oe-hidden');
      userStatusEl.classList.add('oe-hidden');
      return;
    }

    userSelectWrap.classList.add('oe-hidden');
    userDetailCard.classList.add('oe-hidden');
    userStatusEl.textContent = 'Loading users...';
    userStatusEl.classList.remove('oe-hidden');

    try {
      users = await DataProvider.getUsers(envSelect.value, selectedClient, selectedAffiliation);
      renderUsers(users);
    } catch (err) {
      userStatusEl.textContent = 'Error loading users';
      console.error('[LoginHelper]', err);
    }
  }

  async function searchUsers(query) {
    userSelectWrap.classList.add('oe-hidden');
    userDetailCard.classList.add('oe-hidden');
    userStatusEl.textContent = 'Searching...';
    userStatusEl.classList.remove('oe-hidden');

    try {
      users = await DataProvider.searchUsers(envSelect.value, query);
      renderUsers(users);
    } catch (err) {
      userStatusEl.textContent = 'Search failed';
      console.error('[LoginHelper]', err);
    }
  }

  function renderUsers(userList) {
    userStatusEl.classList.add('oe-hidden');
    userDetailCard.classList.add('oe-hidden');

    if (!userList.length) {
      userSelectWrap.classList.add('oe-hidden');
      userStatusEl.textContent = 'No users found';
      userStatusEl.classList.remove('oe-hidden');
      return;
    }

    userCountEl.textContent = `${userList.length} user${userList.length !== 1 ? 's' : ''}`;
    userSelectEl.innerHTML = '<option value="">Select a user...</option>';
    for (const u of userList) {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `${u.firstName} ${u.lastName} — ${u.email}`;
      userSelectEl.appendChild(opt);
    }
    userSelectWrap.classList.remove('oe-hidden');
  }

  function renderUserDetail(user) {
    if (!user) {
      userDetailCard.classList.add('oe-hidden');
      return;
    }
    const env = envSelect.value;
    const isFav = favoritesSet.has(`${user.id}:${env}`);
    userDetailCard.innerHTML = `
      <div class="oe-user-detail-info">
        <div class="oe-user-name">${esc(user.firstName)} ${esc(user.lastName)}</div>
        <div class="oe-user-email">${esc(user.email)}</div>
        ${user.efid ? `<div class="oe-user-efid">EFID: ${esc(user.efid)}</div>` : ''}
      </div>
      <div class="oe-user-actions">
        <button class="oe-btn-star ${isFav ? 'favorited' : ''}" id="oe-detail-fav" title="${isFav ? 'Remove from favorites' : 'Add to favorites'}">${isFav ? '★' : '☆'}</button>
        <button class="oe-btn oe-btn-copy" id="oe-detail-copy" data-email="${esc(user.email)}" title="Copy details">Copy</button>
        <button class="oe-btn oe-btn-qr" id="oe-detail-qr" data-email="${esc(user.email)}" data-name="${esc(user.firstName)} ${esc(user.lastName)}" title="Show QR code">QR</button>
        <button class="oe-btn oe-btn-login" id="oe-detail-login" title="Auto-fill and submit login">Login</button>
      </div>
    `;
    userDetailCard.classList.remove('oe-hidden');
    userDetailCard.querySelector('#oe-detail-login').addEventListener('click', () => handleLogin(user));
    userDetailCard.querySelector('#oe-detail-copy').addEventListener('click', (e) => handleCopyUser(user, e.target));
    userDetailCard.querySelector('#oe-detail-qr').addEventListener('click', (e) => handleShowQR(e.target));
    userDetailCard.querySelector('#oe-detail-fav').addEventListener('click', async (e) => {
      await handleToggleFavorite(user, e.target);
    });
  }

  function bindUserActions(container, userList) {
    container.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = e.target.closest('.oe-user-item, .oe-fav-item');
        const userId = item.dataset.userId;
        const user = userList.find((u) => u.id === userId);
        // Note edit / save / cancel don't always need `user` (save looks up from storage),
        // but we still need `item` for the row context, so handle them before the guard.
        const action = e.target.dataset.action;
        if (action === 'edit-note') {
          beginEditNote(item);
          return;
        }
        if (action === 'save-note') {
          saveNote(item);
          return;
        }
        if (action === 'cancel-note') {
          renderFavorites();
          return;
        }
        if (!user) return;

        if (action === 'login') {
          handleLogin(user);
        } else if (action === 'copy') {
          handleCopyUser(user, e.target);
        } else if (action === 'qr') {
          handleShowQR(e.target);
        } else if (action === 'fav') {
          handleToggleFavorite(user, e.target);
        } else if (action === 'remove-fav') {
          handleRemoveFavorite(user);
        }
      });
    });
  }

  function handleCopyUser(user, btn) {
    navigator.clipboard.writeText(user.email).then(() => {
      const orig = btn.textContent;
      btn.textContent = 'Copied!';
      btn.classList.add('oe-btn-copied');
      setTimeout(() => {
        btn.textContent = orig;
        btn.classList.remove('oe-btn-copied');
      }, 1500);
    });
  }

  // ===== QR Code Modal =====
  function createQRModal() {
    if (document.getElementById('oe-qr-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'oe-qr-modal';
    modal.className = 'oe-qr-overlay oe-hidden';
    modal.innerHTML = `
      <div class="oe-qr-modal">
        <div class="oe-qr-header">
          <h3 id="oe-qr-title">QR Code</h3>
          <button class="oe-qr-close" id="oe-qr-close">&times;</button>
        </div>
        <div class="oe-qr-body">
          <div id="oe-qr-canvas"></div>
          <div class="oe-qr-email" id="oe-qr-email"></div>
          <div class="oe-qr-hint">Scan with your phone camera to copy the email, then paste into TestFlight or mobile browser.</div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeQRModal();
    });
    modal.querySelector('#oe-qr-close').addEventListener('click', closeQRModal);
  }

  function closeQRModal() {
    const modal = document.getElementById('oe-qr-modal');
    if (modal) modal.classList.add('oe-hidden');
  }

  function handleShowQR(btn) {
    const email = btn.dataset.email;
    const name = btn.dataset.name || '';

    createQRModal();
    const modal = document.getElementById('oe-qr-modal');
    const canvas = modal.querySelector('#oe-qr-canvas');
    const titleEl = modal.querySelector('#oe-qr-title');
    const emailEl = modal.querySelector('#oe-qr-email');

    titleEl.textContent = name ? `QR — ${name}` : 'QR Code';
    emailEl.textContent = email;
    canvas.innerHTML = '';

    // Use the bundled QRCode library
    if (typeof QRCode !== 'undefined') {
      new QRCode(canvas, {
        text: email,
        width: 180,
        height: 180,
        colorDark: '#1a1a1a',
        colorLight: '#ffffff',
      });
    } else {
      canvas.innerHTML = '<div class="oe-empty">QR library not loaded</div>';
    }

    modal.classList.remove('oe-hidden');
  }

  function handleLogin(user) {
    // Store the login email (cross-origin via chrome.storage.local, so User Details
    // on the app origin can still read it) and a "pending login" timestamp. The app
    // origin (stage.optumengage.com) reads oe_pending_login at content-script load
    // and wipes stale per-user localStorage there — we can't do it from here because
    // localStorage is origin-scoped to healthsafe-id.com on this page.
    try {
      chrome.storage.local.set({
        oe_login_email: user.email,
        oe_pending_login: Date.now(),
      });
    } catch (_) {}

    const success = FormFiller.fillAndSubmit(user);
    if (!success) {
      alert('Could not find login form fields on this page.');
    }
  }

  async function handleToggleFavorite(user, btn) {
    const env = envSelect.value;
    const key = `${user.id}:${env}`;
    const isFav = favoritesSet.has(key);

    if (isFav) {
      await Storage.removeFavorite(user.id, env);
      favoritesSet.delete(key);
      btn.classList.remove('favorited');
      btn.textContent = '☆';
      btn.title = 'Add to favorites';
    } else {
      await Storage.addFavorite({ ...user, env, source: DataProvider.getSourceName() });
      favoritesSet.add(key);
      btn.classList.add('favorited');
      btn.textContent = '★';
      btn.title = 'Remove from favorites';
    }
  }

  async function handleRemoveFavorite(user) {
    await Storage.removeFavorite(user.id, user.env);
    favoritesSet.delete(`${user.id}:${user.env}`);
    renderFavorites();
  }

  async function refreshFavoritesSet() {
    const favs = await Storage.getFavorites();
    favoritesSet = new Set(favs.map((f) => `${f.id}:${f.env}`));
  }

  // ===== Favorites Tab =====
  async function renderFavorites() {
    const favorites = await Storage.getFavorites();
    await refreshFavoritesSet();

    if (!favorites.length) {
      favListEl.innerHTML = '<div class="oe-empty">No favorites saved yet. Star a user in the Users tab to add them here.</div>';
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
    const allFavUsers = [];
    for (const [env, envUsers] of Object.entries(grouped).sort()) {
      html += `<div class="oe-fav-group">${env.toUpperCase()}</div>`;
      for (const u of envUsers) {
        allFavUsers.push(u);
        const note = u.note || '';
        const noteDisplay = note
          ? `<span class="oe-fav-note-text" title="${esc(note)}">${esc(note)}</span><button class="oe-btn-note-edit" data-action="edit-note" title="Edit note">&#x270E;</button>`
          : `<button class="oe-btn-add-note" data-action="edit-note">+ Add note</button>`;
        html += `
          <div class="oe-fav-item" data-user-id="${esc(u.id)}">
            <div class="oe-fav-item-main">
              <div class="oe-user-info">
                <div class="oe-user-name">${esc(u.firstName)} ${esc(u.lastName)}</div>
                <div class="oe-user-email">${esc(u.email)}</div>
                <div class="oe-user-efid">${esc(u.client)} &middot; ${esc(u.affiliation)}</div>
              </div>
              <div class="oe-user-actions">
                <button class="oe-btn oe-btn-copy" data-action="copy" data-email="${esc(u.email)}" title="Copy details">Copy</button>
                <button class="oe-btn oe-btn-qr" data-action="qr" data-email="${esc(u.email)}" data-name="${esc(u.firstName)} ${esc(u.lastName)}" title="Show QR code">QR</button>
                <button class="oe-btn oe-btn-login" data-action="login" title="Auto-fill and submit login">Login</button>
                <button class="oe-btn-remove" data-action="remove-fav" title="Remove from favorites">&times;</button>
              </div>
            </div>
            <div class="oe-fav-note">
              <div class="oe-fav-note-display">${noteDisplay}</div>
              <div class="oe-fav-note-edit-row oe-hidden">
                <input type="text" class="oe-fav-note-input" maxlength="120" placeholder="Short note (max 120 chars)" value="${esc(note)}">
                <button class="oe-btn oe-btn-save-note" data-action="save-note">Save</button>
                <button class="oe-btn oe-btn-cancel-note" data-action="cancel-note">Cancel</button>
              </div>
            </div>
          </div>`;
      }
    }
    favListEl.innerHTML = html;
    bindUserActions(favListEl, allFavUsers);
  }

  // Swap a favorite row into edit mode (input visible, display hidden).
  function beginEditNote(item) {
    const display = item.querySelector('.oe-fav-note-display');
    const editRow = item.querySelector('.oe-fav-note-edit-row');
    if (!editRow) return;
    if (display) display.classList.add('oe-hidden');
    editRow.classList.remove('oe-hidden');
    const input = editRow.querySelector('.oe-fav-note-input');
    input.focus();
    input.select();
    // Enter = save, Escape = cancel. Attach once per edit to avoid stacking.
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveNote(item);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        renderFavorites();
      }
    };
  }

  async function saveNote(item) {
    const userId = item.dataset.userId;
    // We need env too; pull it from the group header that precedes this row.
    // Simpler: look it up from storage by id (env may differ across groups).
    const input = item.querySelector('.oe-fav-note-input');
    const newNote = input.value.trim();
    const favorites = await Storage.getFavorites();
    const f = favorites.find((x) => x.id === userId);
    if (!f) return;
    await Storage.updateFavoriteNote(f.id, f.env, newNote);
    renderFavorites();
  }

  // ===== Settings Tab =====
  panel.querySelector('#oe-toggle-sanity-key').addEventListener('click', () => {
    sanityKeyInput.type = sanityKeyInput.type === 'password' ? 'text' : 'password';
  });

  // --- Active sources status ---
  function renderActiveSources() {
    const sources = DataProvider.getActiveSources();
    if (sources.length === 0) {
      activeSourcesEl.innerHTML = '<div class="oe-source-badge oe-source-none">No data sources active — load CSVs or add Sanity API key</div>';
    } else {
      let html = '<div class="oe-source-badges">';
      if (sources.includes('csv')) {
        html += `<span class="oe-source-badge oe-source-on">CSV (${CsvClient.getLoadedCount()} users)</span>`;
      }
      if (sources.includes('sanity')) {
        html += '<span class="oe-source-badge oe-source-on">Sanity CMS</span>';
      }
      html += '</div>';
      activeSourcesEl.innerHTML = html;
    }
  }

  // --- CSV: Render loaded sources list ---
  function renderCsvSources() {
    const sources = CsvClient.getSources();
    const total = CsvClient.getLoadedCount();

    if (!sources.length) {
      csvSourcesEl.innerHTML = '<div class="oe-csv-empty">No files loaded. Add a CSV file below.</div>';
      return;
    }

    let html = `<div class="oe-csv-total">${total} total users from ${sources.length} file${sources.length !== 1 ? 's' : ''}</div>`;
    sources.forEach((s, i) => {
      html += `
        <div class="oe-csv-source-item">
          <div class="oe-csv-source-info">
            <span class="oe-csv-source-name">${esc(s.name)}</span>
            <span class="oe-csv-source-count">${s.count} users</span>
          </div>
          <button class="oe-btn-remove" data-csv-remove="${i}" title="Remove this file">&times;</button>
        </div>`;
    });
    csvSourcesEl.innerHTML = html;

    // Bind remove buttons
    csvSourcesEl.querySelectorAll('[data-csv-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = parseInt(btn.dataset.csvRemove, 10);
        await CsvClient.removeSource(idx);
        renderCsvSources();
        renderActiveSources();
        showCsvStatus('File removed', 'info');
        loadClients();
      });
    });
  }

  // --- CSV: Upload local file(s) ---
  csvUploadInput.addEventListener('change', (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;

    let loaded = 0;
    let totalUsers = 0;

    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const count = CsvClient.loadFromText(reader.result, file.name);
        totalUsers += count;
        loaded++;
        if (loaded === files.length) {
          showCsvStatus(`Added ${totalUsers} users from ${loaded} file${loaded !== 1 ? 's' : ''}`, 'success');
          renderCsvSources();
          renderActiveSources();
          csvUploadInput.value = '';
          loadClients();
        }
      };
      reader.onerror = () => {
        loaded++;
        showCsvStatus(`Error reading ${file.name}`, 'error');
      };
      reader.readAsText(file);
    });
  });

  // --- CSV: Clear all ---
  clearCsvBtn.addEventListener('click', async () => {
    await CsvClient.clearAll();
    renderCsvSources();
    renderActiveSources();
    showCsvStatus('All data cleared', 'info');
    loadClients();
  });

  function showCsvStatus(msg, type) {
    csvStatusEl.textContent = msg;
    csvStatusEl.className = `oe-csv-status oe-csv-status-${type}`;
  }

  // Initial render of CSV sources + active sources badge
  CsvClient.restoreFromStorage().then(() => {
    renderCsvSources();
    renderActiveSources();
  });

  saveBtn.addEventListener('click', async () => {
    settings = {
      environment: envSelect.value,
      sanityApiKey: sanityKeyInput.value.trim(),
    };
    await Storage.saveSettings(settings);
    await DataProvider._applySettings(settings);

    // Refresh everything
    renderActiveSources();
    loadClients();

    settingsStatus.textContent = 'Settings saved!';
    settingsStatus.className = 'oe-status oe-status-success';
    setTimeout(() => settingsStatus.classList.add('oe-hidden'), 2000);
  });

  // ===== Message Listener =====
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'LOGIN_USER' && msg.user) {
      handleLogin(msg.user);
      sendResponse({ ok: true });
    }
  });

  // ===== Initial Load =====
  loadClients();

  // Watch login page email field for auto-login
  FormFiller.watchLoginField();

  } // end if (isLoginPage)

  // ============================
  // Post-Login User Details
  // ============================
  function initUserDetails() {
    if (document.getElementById('oe-user-details')) return;

    const wrap = document.createElement('div');
    wrap.id = 'oe-user-details';
    wrap.innerHTML = `
      <div class="oe-details-panel" id="oe-details-panel">
        <div class="oe-details-header">
          <h3>User Details</h3>
          <div class="oe-details-header-actions">
            <button class="oe-details-refresh" id="oe-details-refresh" title="Refresh">&#x21BB;</button>
            <button class="oe-details-close" id="oe-details-close">&times;</button>
          </div>
        </div>
        <div class="oe-details-body" id="oe-details-body"></div>
        <div class="oe-details-footer">
          <button class="oe-btn oe-btn-force-logout" id="oe-details-force-logout">&#x1F6AB; Force Logout</button>
        </div>
      </div>
      <button class="oe-details-toggle" id="oe-details-toggle">User Details</button>
    `;
    document.body.appendChild(wrap);

    wrap.querySelector('#oe-details-toggle').addEventListener('click', () => {
      const dp = wrap.querySelector('#oe-details-panel');
      dp.classList.toggle('open');
      refreshDetails(wrap.querySelector('#oe-details-body'));
    });
    wrap.querySelector('#oe-details-close').addEventListener('click', () => {
      wrap.querySelector('#oe-details-panel').classList.remove('open');
    });
    wrap.querySelector('#oe-details-refresh').addEventListener('click', () => {
      refreshDetails(wrap.querySelector('#oe-details-body'));
    });

    // Auto-refresh every 2s while the panel is open, to catch updated values
    let lastAuthToken = localStorage.getItem('auth_token') || '';
    setInterval(() => {
      const currentToken = localStorage.getItem('auth_token') || '';
      const panelOpen = wrap.querySelector('#oe-details-panel').classList.contains('open');

      // If auth token changed, a new user logged in — refresh immediately
      if (currentToken !== lastAuthToken) {
        lastAuthToken = currentToken;
        if (panelOpen) {
          refreshDetails(wrap.querySelector('#oe-details-body'));
        }
      }

      // Also refresh periodically while open to catch delayed writes
      if (panelOpen) {
        refreshDetails(wrap.querySelector('#oe-details-body'));
      }
    }, 2000);
    wrap.querySelector('#oe-details-force-logout').addEventListener('click', async () => {
      const btn = wrap.querySelector('#oe-details-force-logout');
      btn.disabled = true;
      btn.textContent = 'Clearing...';
      try {
        const response = await chrome.runtime.sendMessage({
          type: 'FORCE_LOGOUT',
          origin: window.location.origin,
        });
        if (!response.ok) throw new Error(response.error);
        localStorage.clear();
        window.location.reload();
      } catch (err) {
        console.error('[OE Extension] Force logout error:', err);
        btn.disabled = false;
        btn.innerHTML = '&#x1F6AB; Force Logout';
      }
    });
  }

  function stripQuotes(s) {
    return s ? s.replace(/^"|"$/g, '') : '';
  }

  async function refreshDetails(container) {
    // Login email is stored in chrome.storage.local (cross-origin),
    // all other fields come from the app's localStorage.
    const localStorageFields = [
      { label: 'EFID', key: 'externalFacingId' },
      { label: 'Auth Token', key: 'auth_token' },
      { label: 'HSID Token', key: 'hsidToken' },
      { label: 'Employer ID', key: 'employerId' },
      { label: 'Affiliation ID', key: 'affiliationId' },
      { label: 'Org ID', key: 'orgId' },
      { label: 'Client', key: 'employerName' },
    ];

    let html = '';

    // Get login email: try chrome.storage.local first, fall back to localStorage
    let email = '';
    try {
      const stored = await chrome.storage.local.get('oe_login_email');
      email = stored.oe_login_email || '';
    } catch (_) {}
    if (!email) {
      email = stripQuotes(localStorage.getItem('oe_login_email') || '');
    }
    if (email) {
      const display = email.length > 60 ? email.slice(0, 60) + '...' : email;
      html += `
        <div class="oe-detail-row">
          <span class="oe-detail-label">Login Email</span>
          <span class="oe-detail-value" title="${esc(email)}">${esc(display)}</span>
          <button class="oe-copy-btn" data-copy="${esc(email)}">Copy</button>
        </div>`;
    }

    // Get remaining fields from localStorage
    for (const f of localStorageFields) {
      const val = stripQuotes(localStorage.getItem(f.key) || '');
      if (!val) continue;
      const display = val.length > 60 ? val.slice(0, 60) + '...' : val;
      html += `
        <div class="oe-detail-row">
          <span class="oe-detail-label">${f.label}</span>
          <span class="oe-detail-value" title="${esc(val)}">${esc(display)}</span>
          <button class="oe-copy-btn" data-copy="${esc(val)}">Copy</button>
        </div>`;
    }

    if (!html) {
      html = '<div class="oe-empty">No user data found</div>';
    }

    container.innerHTML = html;
    container.querySelectorAll('.oe-copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigator.clipboard.writeText(btn.dataset.copy).then(() => {
          btn.classList.add('copied');
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.classList.remove('copied'); btn.textContent = 'Copy'; }, 1500);
        });
      });
    });
  }

  // Show a fallback Force Logout button on app pages when not yet authenticated
  // (e.g. stuck in "User not authenticated" state). Removed once User Details loads.
  if (!isLoginPage && !document.getElementById('oe-force-logout-fallback')) {
    const fallback = document.createElement('div');
    fallback.id = 'oe-force-logout-fallback';
    fallback.innerHTML = `<button class="oe-btn-force-logout" id="oe-fallback-logout-btn">Force Logout</button>`;
    fallback.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;';
    document.body.appendChild(fallback);
    document.getElementById('oe-fallback-logout-btn').addEventListener('click', async () => {
      try {
        await chrome.runtime.sendMessage({ type: 'FORCE_LOGOUT', origin: window.location.origin });
        window.location.reload();
      } catch (err) {
        console.error('[OE Extension] Force logout error:', err);
      }
    });
  }

  function watchForLogin() {
    const check = () => {
      // Check multiple possible auth keys the app might set after login
      const hasAuth = localStorage.getItem('auth_token')
        || localStorage.getItem('hsidToken')
        || localStorage.getItem('externalFacingId');
      if (hasAuth) {
        // Remove the fallback button once User Details takes over
        const fallback = document.getElementById('oe-force-logout-fallback');
        if (fallback) fallback.remove();
        initUserDetails();
      }
    };
    check();
    setInterval(check, 3000);
  }
  watchForLogin();

  // --- Helpers ---
  function esc(str) {
    const el = document.createElement('span');
    el.textContent = str || '';
    return el.innerHTML;
  }
})();
