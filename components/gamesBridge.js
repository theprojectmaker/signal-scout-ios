// Messages between the Games page (the arcade, running in a web view) and the phone.
//
// page -> phone (JSON through ReactNativeWebView.postMessage):
//   { t:'ready' } / { t:'saved' }            which files are saved + free space  -> { t:'saved', ids, free }
//   { t:'part', rid, id, bytes }             the text of a game file (downloaded first if needed) -> { t:'part', rid, text | error }
//   { t:'dl', items:[{id,bytes}] }           download these files -> { t:'dlp', done,total,bytes,totalBytes } ... { t:'dld', failed }
//   { t:'dlstop' }                           stop downloading
//   { t:'del', all:true | ids:[...] }        delete saved files -> { t:'saved', ... }
//   { t:'fs', level:0|1|2, rot:0|90|270 }    full screen state the page wants
//   { t:'look', look:'regular'|'doc' }       how the tab should look (the plain arcade, or a Google Doc in a Safari tab)
//   { t:'leave' }                            the Safari tabs button: go back to the app's own tabs
// phone -> page: send(message) is called; the screen runs it as window.__fromNative(message).

const ID = /^[A-Za-z0-9_-]{10,80}$/;
const PROGRESS_EVERY_MS = 250;

export function createBridge({ store, send, onFullscreen, onLook, onLeave, now = Date.now }) {
  let downloading = false;

  async function savedMessage() {
    const [ids, free] = await Promise.all([store.list(), store.free()]);
    return { t: 'saved', ids, free };
  }

  return {
    async handle(msg) {
      if (!msg || typeof msg !== 'object') return;
      try {
        switch (msg.t) {
          case 'ready':
          case 'saved':
            send(await savedMessage());
            break;

          case 'part': {
            if (!ID.test(String(msg.id))) { send({ t: 'part', rid: msg.rid, error: 'Not a game file.' }); break; }
            try {
              const text = await store.get(String(msg.id), Number(msg.bytes) || 0);
              send({ t: 'part', rid: msg.rid, text });
            } catch (err) {
              send({ t: 'part', rid: msg.rid, error: String((err && err.message) || err) });
            }
            break;
          }

          case 'dl': {
            if (downloading) break;
            const items = (Array.isArray(msg.items) ? msg.items : [])
              .filter((item) => item && ID.test(String(item.id)))
              .map((item) => ({ id: String(item.id), bytes: Number(item.bytes) || 0 }));
            downloading = true;
            let lastSent = 0;
            try {
              const result = await store.download(items, (progress) => {
                const t = now();
                if (t - lastSent >= PROGRESS_EVERY_MS) { lastSent = t; send({ t: 'dlp', ...progress }); }
              });
              send({ t: 'dld', failed: result.failed, stopped: result.stopped });
            } finally {
              downloading = false;
            }
            break;
          }

          case 'dlstop':
            store.stop();
            break;

          case 'del':
            await store.remove(msg.all ? 'all' : (Array.isArray(msg.ids) ? msg.ids.filter((id) => ID.test(String(id))) : []));
            send(await savedMessage());
            break;

          case 'fs':
            if (onFullscreen) {
              const level = msg.level === 1 || msg.level === 2 ? msg.level : 0;
              const rot = level && (msg.rot === 90 || msg.rot === 270) ? msg.rot : 0;
              onFullscreen({ level, rot });
            }
            break;

          case 'look':
            if (onLook && (msg.look === 'regular' || msg.look === 'doc')) onLook(msg.look);
            break;

          case 'leave':
            if (onLeave) onLeave();
            break;

          default:
            break;
        }
      } catch (err) {
        // a failure here must never take the page down
        if (msg.t === 'part') send({ t: 'part', rid: msg.rid, error: String((err && err.message) || err) });
      }
    },
  };
}
