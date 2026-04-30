/**
 * Databricks data provider (stub).
 * Implements the same interface as SanityClient.
 * Schema mapping TBD — update _normalize() once the Databricks response shape is known.
 */
const DatabricksClient = {
  _apiKey: '',
  _baseUrl: '', // e.g. https://<workspace>.cloud.databricks.com

  setApiKey(key) {
    this._apiKey = key;
  },

  setBaseUrl(url) {
    this._baseUrl = url.replace(/\/+$/, '');
  },

  async _query(endpoint, params = {}) {
    if (!this._apiKey) {
      throw new Error('Databricks API key not configured');
    }
    if (!this._baseUrl) {
      throw new Error('Databricks workspace URL not configured');
    }

    const url = new URL(`${this._baseUrl}${endpoint}`);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${this._apiKey}`,
        'Content-Type': 'application/json',
      },
    });

    if (!res.ok) {
      throw new Error(`Databricks API error: ${res.status} ${res.statusText}`);
    }

    return res.json();
  },

  // --- Interface methods (stubbed) ---
  // Replace endpoint paths and _normalize mapping once Databricks schema is known.

  async getClients(env) {
    // TODO: Replace with real Databricks endpoint
    // const data = await this._query('/api/2.0/sql/statements', { env });
    // return data.clients;
    console.warn('DatabricksClient.getClients: not yet implemented');
    return [];
  },

  async getAffiliations(env, client) {
    // TODO: Replace with real Databricks endpoint
    console.warn('DatabricksClient.getAffiliations: not yet implemented');
    return [];
  },

  async getUsers(env, client, affiliation) {
    // TODO: Replace with real Databricks endpoint
    console.warn('DatabricksClient.getUsers: not yet implemented');
    return [];
  },

  async searchUsers(env, query) {
    // TODO: Replace with real Databricks endpoint
    console.warn('DatabricksClient.searchUsers: not yet implemented');
    return [];
  },

  /**
   * Normalize a Databricks row into the common user model.
   * Update field mappings once the schema is known.
   */
  _normalize(row) {
    return {
      id: row.efid || row.id || '',
      efid: row.efid || '',
      firstName: row.firstName || row.first_name || '',
      lastName: row.lastName || row.last_name || '',
      email: row.email || '',
      client: row.client || '',
      affiliation: row.affiliation || '',
      password: row.password || 'Password12345',
      employerId: row.employerId || row.employer_id || '',
      affiliationId: row.affiliationId || row.affiliation_id || '',
      orgId: row.orgId || row.org_id || '',
      hsidToken: row.hsidToken || row.hsid_token || '',
      source: 'databricks',
    };
  },
};
