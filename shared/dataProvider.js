/**
 * Unified data provider that merges results from ALL active sources.
 *
 * Active sources:
 *   - CSV: active whenever CSV files have been loaded
 *   - Sanity: active whenever a Sanity API key is saved
 *
 * Results from all active sources are merged and de-duplicated.
 */
const DataProvider = {
  _settings: null,

  /**
   * Environment display name → Sanity test-user env value.
   */
  ENV_MAP: {
    "stage-optum": "2026_uat",
    "stage-2026": "2026_uat",
  },

  /**
   * Environment display name → CMS dataset for attribute search.
   */
  CMS_DATASET_MAP: {
    "stage-optum": "merge_dry_run_1",
    "stage-2026": "2026_uat_v2",
  },

  async init() {
    this._settings = await Storage.getSettings();
    // Ensure Sanity has the API key
    if (this._settings.sanityApiKey) {
      SanityClient.setApiKey(this._settings.sanityApiKey);
    }
    // Ensure CSV data is loaded from storage
    await CsvClient.restoreFromStorage();
  },

  async _applySettings(settings) {
    this._settings = settings;
    if (settings.sanityApiKey) {
      SanityClient.setApiKey(settings.sanityApiKey);
    }
    await CsvClient.restoreFromStorage();
  },

  /**
   * Returns which sources are currently active.
   */
  getActiveSources() {
    const sources = [];
    if (CsvClient.getLoadedCount() > 0) sources.push("csv");
    if (this._settings && this._settings.sanityApiKey) sources.push("sanity");
    return sources;
  },

  getSourceName() {
    const sources = this.getActiveSources();
    if (sources.length === 0) return "none";
    return sources.join("+");
  },

  /**
   * Map our UI env value to the Sanity env value.
   */
  _sanityEnv(env) {
    return this.ENV_MAP[env] || env;
  },

  /**
   * CSV data is restricted to the stage-optum (merge_dry_run_1) environment only.
   * Previously scoped to stage-2026 (1126); moved as part of the 1126 phase-out.
   */
  _csvAllowed(env) {
    return env === "stage-optum";
  },

  async getClients(env) {
    if (!this._settings) await this.init();
    const sources = this.getActiveSources();
    if (sources.length === 0) return [];

    const results = await Promise.allSettled([
      sources.includes("csv") && this._csvAllowed(env)
        ? CsvClient.getClients(env)
        : Promise.resolve([]),
      sources.includes("sanity")
        ? SanityClient.getClients(this._sanityEnv(env))
        : Promise.resolve([]),
    ]);

    // Merge + dedupe + sort
    const merged = new Set();
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) {
        r.value.forEach((c) => merged.add(c));
      }
    }
    return [...merged].filter(Boolean).sort((a, b) => a.localeCompare(b));
  },

  async getAffiliations(env, client) {
    if (!this._settings) await this.init();
    const sources = this.getActiveSources();
    if (sources.length === 0) return [];

    const results = await Promise.allSettled([
      sources.includes("csv") && this._csvAllowed(env)
        ? CsvClient.getAffiliations(env, client)
        : Promise.resolve([]),
      sources.includes("sanity")
        ? SanityClient.getAffiliations(this._sanityEnv(env), client)
        : Promise.resolve([]),
    ]);

    const merged = new Set();
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) {
        r.value.forEach((a) => merged.add(a));
      }
    }
    return [...merged].filter(Boolean).sort((a, b) => a.localeCompare(b));
  },

  async getUsers(env, client, affiliation) {
    if (!this._settings) await this.init();
    const sources = this.getActiveSources();
    if (sources.length === 0) return [];

    const results = await Promise.allSettled([
      sources.includes("csv") && this._csvAllowed(env)
        ? CsvClient.getUsers(env, client, affiliation)
        : Promise.resolve([]),
      sources.includes("sanity")
        ? SanityClient.getUsers(this._sanityEnv(env), client, affiliation)
        : Promise.resolve([]),
    ]);

    // Merge, de-duplicate by id, sort by firstName
    const seen = new Map();
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) {
        for (const u of r.value) {
          if (!seen.has(u.id)) seen.set(u.id, u);
        }
      }
    }
    return [...seen.values()].sort((a, b) =>
      a.firstName.localeCompare(b.firstName),
    );
  },

  /**
   * Search CMS dataset for activity types matching criteria.
   * Returns { employerName, affiliationName } pairs that can be used
   * to filter the Client/Affiliation dropdowns.
   */
  async searchByAttribute(env, activityType, keyword) {
    if (!this._settings) await this.init();
    const dataset = this.CMS_DATASET_MAP[env];
    if (!dataset) {
      console.warn(`No CMS dataset mapped for env: ${env}`);
      return [];
    }
    if (!this._settings.sanityApiKey) {
      console.warn('Sanity API key required for attribute search');
      return [];
    }
    return SanityClient.searchByActivityType(dataset, activityType, keyword);
  },

  async searchUsers(env, query) {
    if (!this._settings) await this.init();
    const sources = this.getActiveSources();
    if (sources.length === 0) return [];

    const results = await Promise.allSettled([
      sources.includes("csv") && this._csvAllowed(env)
        ? CsvClient.searchUsers(env, query)
        : Promise.resolve([]),
      sources.includes("sanity")
        ? SanityClient.searchUsers(this._sanityEnv(env), query)
        : Promise.resolve([]),
    ]);

    const seen = new Map();
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) {
        for (const u of r.value) {
          if (!seen.has(u.id)) seen.set(u.id, u);
        }
      }
    }
    return [...seen.values()]
      .sort((a, b) => a.firstName.localeCompare(b.firstName))
      .slice(0, 30);
  },
};
