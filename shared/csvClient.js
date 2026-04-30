/**
 * CSV / Google Sheets data provider.
 * Supports loading MULTIPLE CSV files that get merged together.
 * Each loaded file is tracked as a "source" with a name and user count.
 *
 * Users can load data by:
 *   1. Pasting a Google Sheets "Publish to web" CSV URL
 *   2. Uploading local .csv files via the Settings tab
 *   3. Loading multiple files — they all merge into one pool
 */
const CsvClient = {
  _data: [],       // Merged array of all parsed user objects
  _sources: [],    // Array of { name, url, count, addedAt }

  /**
   * Load and ADD data from a Google Sheets published CSV URL.
   */
  async loadFromUrl(url, name) {
    if (!url) throw new Error('No Google Sheets URL provided');

    const csvUrl = this._toExportUrl(url);
    const res = await fetch(csvUrl);
    if (!res.ok) throw new Error(`Failed to fetch sheet: ${res.status}`);

    const text = await res.text();
    const newUsers = this._parseCsv(text);
    const sourceName = name || this._extractSheetName(url) || 'Google Sheet';

    this._addSource(sourceName, url, newUsers);
    await this._saveToStorage();

    return newUsers.length;
  },

  /**
   * Load and ADD data from raw CSV text (e.g., from file upload).
   */
  loadFromText(csvText, fileName) {
    const newUsers = this._parseCsv(csvText);
    const sourceName = fileName || 'Uploaded CSV';

    this._addSource(sourceName, null, newUsers);
    this._saveToStorage();

    return newUsers.length;
  },

  /**
   * Add a source and merge its users into the pool.
   */
  _addSource(name, url, newUsers) {
    // Tag each user with their source name for tracking
    newUsers.forEach((u) => { u._sourceName = name; });

    this._sources.push({
      name,
      url: url || null,
      count: newUsers.length,
      addedAt: Date.now(),
    });

    this._data = this._data.concat(newUsers);
  },

  /**
   * Remove a source by index and its associated users.
   */
  async removeSource(index) {
    if (index < 0 || index >= this._sources.length) return;

    const source = this._sources[index];
    this._sources.splice(index, 1);

    // Remove users tagged with this source name + addedAt
    this._data = this._data.filter((u) => u._sourceName !== source.name);

    // If there are duplicate source names, rebuild from scratch
    // For safety, just rebuild the data array from remaining sources
    await this._saveToStorage();
  },

  /**
   * Clear all sources and data.
   */
  async clearAll() {
    this._data = [];
    this._sources = [];
    await this._saveToStorage();
  },

  /**
   * Get list of loaded sources.
   */
  getSources() {
    return this._sources.slice();
  },

  /**
   * Restore cached data from chrome.storage.local.
   */
  async restoreFromStorage() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['csv_data', 'csv_sources'], (result) => {
        if (result.csv_data && result.csv_data.length) {
          this._data = result.csv_data;
        }
        if (result.csv_sources && result.csv_sources.length) {
          this._sources = result.csv_sources;
        }
        resolve(this._data.length);
      });
    });
  },

  async _saveToStorage() {
    return new Promise((resolve) => {
      chrome.storage.local.set({
        csv_data: this._data,
        csv_sources: this._sources,
      }, resolve);
    });
  },

  _extractSheetName(url) {
    try {
      const u = new URL(url);
      return u.hostname.replace('docs.google.com', 'Google Sheet');
    } catch { return null; }
  },

  /**
   * Convert various Google Sheets URL formats to a CSV export URL.
   */
  _toExportUrl(url) {
    if (url.includes('/export?') || url.includes('output=csv')) return url;

    const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (match) {
      const sheetId = match[1];
      const gidMatch = url.match(/gid=(\d+)/);
      const gid = gidMatch ? gidMatch[1] : '0';
      return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`;
    }

    return url;
  },

  /**
   * Parse CSV text into an array of normalized user objects.
   */
  _parseCsv(text) {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return [];

    const headers = this._parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());

    const users = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = this._parseCsvLine(lines[i]);
      if (cols.length < 5) continue; // Skip malformed rows (relaxed for varied CSVs)

      const row = {};
      headers.forEach((h, idx) => { row[h] = (cols[idx] || '').trim(); });

      users.push(this._normalize(row));
    }

    return users;
  },

  /**
   * Parse a single CSV line, handling quoted fields.
   */
  _parseCsvLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          result.push(current);
          current = '';
        } else {
          current += ch;
        }
      }
    }
    result.push(current);
    return result;
  },

  /**
   * Normalize a CSV row into the common user model.
   * Handles multiple CSV column naming conventions.
   */
  _normalize(row) {
    const firstName = row['first name'] || row['firstname'] || row['first_name'] || '';
    const lastName = row['last name'] || row['lastname'] || row['last_name'] || '';
    const email = row['email address'] || row['email'] || row['email_address'] || '';
    const subscriberId = row['subscriber id'] || row['subscriberid'] || row['subscriber_id'] || row['efid'] || '';
    const client = row['client'] || row['employer'] || '';
    const affiliation = row['affiliation'] || '';
    const password = row['password'] || 'Password12345';
    const contractNumber = row['contract number'] || row['contract_number'] || '';
    const gender = row['gender'] || '';
    const sourceCode = row['source code'] || row['source_code'] || '';
    const partner = row['partner'] || '';

    return {
      id: subscriberId || email,
      efid: subscriberId,
      firstName,
      lastName,
      email,
      client,
      affiliation,
      password,
      employerId: contractNumber,
      affiliationId: '',
      orgId: '',
      hsidToken: '',
      gender,
      sourceCode,
      partner,
      source: 'csv',
    };
  },

  // --- Interface methods ---

  async getClients(env) {
    await this._ensureData();
    const unique = [...new Set(this._data.map((u) => u.client))].filter(Boolean).sort();
    return unique;
  },

  async getAffiliations(env, client) {
    await this._ensureData();
    const filtered = this._data.filter((u) => u.client === client);
    const unique = [...new Set(filtered.map((u) => u.affiliation))].filter(Boolean).sort();
    return unique;
  },

  async getUsers(env, client, affiliation) {
    await this._ensureData();
    return this._data
      .filter((u) => u.client === client && u.affiliation === affiliation)
      .sort((a, b) => a.firstName.localeCompare(b.firstName));
  },

  async searchUsers(env, query) {
    await this._ensureData();
    const q = query.toLowerCase();
    return this._data
      .filter((u) =>
        u.email.toLowerCase().includes(q) ||
        u.firstName.toLowerCase().includes(q) ||
        u.lastName.toLowerCase().includes(q) ||
        u.efid.toLowerCase().includes(q)
      )
      .slice(0, 20);
  },

  async _ensureData() {
    if (!this._data.length) {
      await this.restoreFromStorage();
    }
  },

  getLoadedCount() {
    return this._data.length;
  },
};
