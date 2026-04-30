/**
 * Sanity CMS data provider.
 * Queries test users from the uat_loginusers dataset via GROQ.
 */
const SanityClient = {
  PROJECT_ID: 'c4naai3b',
  DATASET: 'uat_loginusers',
  API_VERSION: '2023-01-01',

  _apiKey: '',

  setApiKey(key) {
    this._apiKey = key;
  },

  async _query(groq, params = {}) {
    if (!this._apiKey) {
      throw new Error('Sanity API key not configured');
    }

    const url = new URL(`https://${this.PROJECT_ID}.api.sanity.io/v${this.API_VERSION}/data/query/${this.DATASET}`);
    url.searchParams.set('query', groq);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(`$${k}`, JSON.stringify(v));
    }

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${this._apiKey}` },
    });

    if (!res.ok) {
      throw new Error(`Sanity API error: ${res.status} ${res.statusText}`);
    }

    const data = await res.json();
    return data.result;
  },

  async getClients(env) {
    const result = await this._query(
      `array::unique(*[_type == "testUser" && env == $env].client) | order(@ asc)`,
      { env }
    );
    return result || [];
  },

  async getAffiliations(env, client) {
    const result = await this._query(
      `array::unique(*[_type == "testUser" && env == $env && client == $client].affiliation) | order(@ asc)`,
      { env, client }
    );
    return result || [];
  },

  async getUsers(env, client, affiliation) {
    const result = await this._query(
      `*[_type == "testUser" && env == $env && client == $client && affiliation == $affiliation] | order(firstName asc)`,
      { env, client, affiliation }
    );
    return (result || []).map(this._normalize);
  },

  async searchUsers(env, query) {
    const result = await this._query(
      `*[_type == "testUser" && env == $env && (
        efid match $q ||
        firstName match $q ||
        lastName match $q ||
        email match $q
      )] | order(firstName asc)[0...20]`,
      { env, q: `${query}*` }
    );
    return (result || []).map(this._normalize);
  },

  // --- Discovery methods (for exploring the Sanity schema) ---

  /**
   * Get all document types in the dataset.
   */
  async getDocumentTypes() {
    return this._query(`array::unique(*[]._type) | order(@ asc)`);
  },

  /**
   * Get all field names for a given document type (samples first 5 docs).
   */
  async getFieldsForType(type) {
    const docs = await this._query(
      `*[_type == $type][0...5]`,
      { type }
    );
    if (!docs || !docs.length) return [];
    // Merge all keys from sampled docs
    const keys = new Set();
    docs.forEach((doc) => Object.keys(doc).forEach((k) => keys.add(k)));
    return [...keys].sort();
  },

  /**
   * Get a sample document of a given type.
   */
  async getSampleDoc(type) {
    const result = await this._query(
      `*[_type == $type][0]`,
      { type }
    );
    return result;
  },

  /**
   * Get all unique values for a field on a document type.
   */
  async getUniqueValues(type, field) {
    return this._query(
      `array::unique(*[_type == $type].${field}) | order(@ asc)`,
      { type }
    );
  },

  /**
   * Get all environments available in the dataset.
   */
  async getEnvironments() {
    return this._query(
      `array::unique(*[_type == "testUser"].env) | order(@ asc)`
    );
  },

  // --- CMS dataset querying (for attribute-based user search) ---

  /**
   * Query a specific CMS dataset (not uat_loginusers).
   * Used for searching activity types, affiliations, etc.
   */
  async _queryCms(dataset, groq, params = {}) {
    if (!this._apiKey) {
      throw new Error('Sanity API key not configured');
    }

    const url = new URL(`https://${this.PROJECT_ID}.api.sanity.io/v${this.API_VERSION}/data/query/${dataset}`);
    url.searchParams.set('query', groq);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(`$${k}`, JSON.stringify(v));
    }

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${this._apiKey}` },
    });

    if (!res.ok) {
      throw new Error(`Sanity CMS API error: ${res.status} ${res.statusText}`);
    }

    const data = await res.json();
    return data.result;
  },

  /**
   * Search a CMS dataset for activity types matching criteria.
   * Returns unique { employerName, affiliationName } pairs.
   *
   * @param {string} dataset - CMS dataset name (e.g. "merge_dry_run_1", "2026_uat_v2")
   * @param {string} activityType - Sanity _type value (e.g. "rewardableXofYChallenge")
   * @param {string} [keyword] - Optional keyword to match against the name field
   */
  async searchByActivityType(dataset, activityType, keyword) {
    let groq;
    let params;

    if (keyword && keyword.trim()) {
      groq = `*[_type == $type && defined(employer) && defined(plan) && name match $keyword]{
        "employer_name": employer->name,
        "affiliation_name": affiliation->name
      }`;
      params = { type: activityType, keyword: `*${keyword.trim()}*` };
    } else {
      groq = `*[_type == $type && defined(employer) && defined(plan)]{
        "employer_name": employer->name,
        "affiliation_name": affiliation->name
      }`;
      params = { type: activityType };
    }

    const results = await this._queryCms(dataset, groq, params);
    if (!results || !results.length) return [];

    // Deduplicate by employer+affiliation
    const seen = new Set();
    const pairs = [];
    for (const r of results) {
      const key = `${r.employer_name}|||${r.affiliation_name}`;
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push({
          employerName: r.employer_name || '',
          affiliationName: r.affiliation_name || '',
        });
      }
    }
    return pairs.sort((a, b) => a.employerName.localeCompare(b.employerName));
  },

  /**
   * Run a custom GROQ query (for advanced/debug use in the panel).
   */
  async rawQuery(groq) {
    return this._query(groq);
  },

  _normalize(user) {
    return {
      id: user.efid || user._id,
      efid: user.efid || '',
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      email: user.email || '',
      client: user.client || '',
      affiliation: user.affiliation || '',
      password: user.password || 'Password12345',
      employerId: user.employerId || '',
      affiliationId: user.affiliationId || '',
      orgId: user.orgId || '',
      hsidToken: user.hsidToken || '',
      source: 'sanity',
      // Preserve any extra fields from Sanity for discovery
      _raw: user,
    };
  },
};
