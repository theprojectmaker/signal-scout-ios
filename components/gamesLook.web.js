// Web preview version of gamesLook.native.js: the look is kept in the browser.
const KEY = 'slipstream-games-look';

export async function loadLook() {
  try { return localStorage.getItem(KEY) === 'doc' ? 'doc' : 'regular'; } catch (e) { return 'regular'; }
}

export async function saveLook(look) {
  try { localStorage.setItem(KEY, look === 'doc' ? 'doc' : 'regular'); } catch (e) { /* ignore */ }
}
