// Which look the Games tab has ('regular' = the plain arcade, 'doc' = a Google Doc in a Safari tab), kept on the phone.
import * as FS from 'expo-file-system/legacy';

const FILE = (FS.documentDirectory || '') + 'games-look.txt';

export async function loadLook() {
  try { return (await FS.readAsStringAsync(FILE)).trim() === 'doc' ? 'doc' : 'regular'; } catch (e) { return 'regular'; }
}

export async function saveLook(look) {
  try { await FS.writeAsStringAsync(FILE, look === 'doc' ? 'doc' : 'regular'); } catch (e) { /* the look just resets next launch */ }
}
