/**
 * Chrome storage wrapper for settings and favorites.
 * All data persists in chrome.storage.local.
 */
const Storage = {
  _cache: {},

  async get(key, defaultValue = null) {
    return new Promise((resolve) => {
      chrome.storage.local.get(key, (result) => {
        resolve(result[key] !== undefined ? result[key] : defaultValue);
      });
    });
  },

  async set(key, value) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: value }, resolve);
    });
  },

  async remove(key) {
    return new Promise((resolve) => {
      chrome.storage.local.remove(key, resolve);
    });
  },

  // --- Settings ---

  async getSettings() {
    return this.get('settings', {
      environment: 'stg',
      sanityApiKey: '',
    });
  },

  async saveSettings(settings) {
    return this.set('settings', settings);
  },

  // --- Favorites ---

  async getFavorites() {
    return this.get('favorites', []);
  },

  async addFavorite(user) {
    const favorites = await this.getFavorites();
    const exists = favorites.some((f) => f.id === user.id && f.env === user.env);
    if (exists) return favorites;

    const entry = {
      ...user,
      note: '',
      savedAt: Date.now(),
    };
    favorites.push(entry);
    await this.set('favorites', favorites);
    return favorites;
  },

  async removeFavorite(userId, env) {
    let favorites = await this.getFavorites();
    favorites = favorites.filter((f) => !(f.id === userId && f.env === env));
    await this.set('favorites', favorites);
    return favorites;
  },

  async isFavorite(userId, env) {
    const favorites = await this.getFavorites();
    return favorites.some((f) => f.id === userId && f.env === env);
  },

  // Update the short note on a favorite. Capped at 120 chars to match the input.
  async updateFavoriteNote(userId, env, note) {
    const favorites = await this.getFavorites();
    const f = favorites.find((f) => f.id === userId && f.env === env);
    if (!f) return favorites;
    f.note = (note || '').trim().slice(0, 120);
    await this.set('favorites', favorites);
    return favorites;
  },
};
