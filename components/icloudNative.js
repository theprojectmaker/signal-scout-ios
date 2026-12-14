// Thin JS wrapper over the optional native CloudKit module.
// hasNativeCK is false on web / Expo Go, AND on an older native build that lacks the by-name
// methods (putRecord / getRecords) — in those cases callers use the web-services client instead,
// so an OTA can never leave the app calling a native method that isn't there.
import CloudKitRc from '../modules/cloudkit-rc';

export const hasNativeCK = !!CloudKitRc
  && typeof CloudKitRc.putRecord === 'function'
  && typeof CloudKitRc.getRecords === 'function';

// A native call that never settles (it happens when iOS suspends the app mid-request) must not hang its caller
// forever — the read loops await these. Reject after `ms` so the loop just goes round again.
function withTimeout(p, ms, what) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(what + ' timed out')), ms);
    Promise.resolve(p).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
// create-or-overwrite one record with a client-chosen name
export async function nativePut(recordType, recordName, fields) {
  return withTimeout(CloudKitRc.putRecord(recordType, recordName, JSON.stringify(fields)), 20000, 'iCloud write');
}
// fetch records by name in one request; returns only the ones that exist
export async function nativeGet(names) {
  const s = await withTimeout(CloudKitRc.getRecords(names), 20000, 'iCloud read');
  try { return JSON.parse(s) || []; } catch (e) { return []; }
}

// Network diagnostic (2026-11-28): times a CKAsset write vs. a plain-string-field write of the SAME
// payload, so you can tell — while standing on the restricted Wi-Fi — whether the ~100-220KB/s ceiling
// is base64-field overhead (CKAsset would beat it) or the network throttling Apple traffic outright
// (CKAsset will be no faster). Only present on a build that has the native functions (hasAssetTest).
export const hasAssetTest = !!CloudKitRc
  && typeof CloudKitRc.assetWriteTest === 'function'
  && typeof CloudKitRc.stringWriteTest === 'function';

export async function nativeAssetWriteTest(recordName, payloadB64) {
  return CloudKitRc.assetWriteTest(recordName, payloadB64);   // → elapsed ms
}
export async function nativeStringWriteTest(recordName, payloadB64) {
  return CloudKitRc.stringWriteTest(recordName, payloadB64);   // → elapsed ms
}

// Second-container support (2026-11-30, "Super" mode — a dedicated high-quality video channel on its
// own CloudKit container, isolated from clicks/commands so it never contends with them). Only present
// on a build with the native getRecordsFrom/putRecordTo functions.
// NOTE: these three were accidentally deleted by a concurrent edit that left only a comment behind
// (referencing them as "added by another session" — this IS that session, restoring them) — restored.
export const hasContainer2 = !!CloudKitRc
  && typeof CloudKitRc.getRecordsFrom === 'function'
  && typeof CloudKitRc.putRecordTo === 'function';

export async function nativeGetFrom(containerId, names) {
  const s = await withTimeout(CloudKitRc.getRecordsFrom(containerId, names), 20000, 'iCloud read');
  try { return JSON.parse(s) || []; } catch (e) { return []; }
}
export async function nativePutTo(containerId, recordType, recordName, fields) {
  return withTimeout(CloudKitRc.putRecordTo(containerId, recordType, recordName, JSON.stringify(fields)), 20000, 'iCloud write');
}

// my own "HQ video" container id, for the parallel 2026-11-30 experiment — reuses the hasContainer2/
// nativeGetFrom/nativePutTo helpers just above, added by another session for its own "Super" mode
export const HQ_CONTAINER = 'iCloud.com.solyapps.signalscout.video';

// ---- AI chat over iCloud (2026-12-01) — same container as everything else above, two new record
// types (AIReq/AIResp) plus a per-room AIKey. Only present on a build with putRecordWithAsset.
export const hasAiAsset = !!CloudKitRc && typeof CloudKitRc.putRecordWithAsset === 'function';

// filePath: a local file URI (image-picker/document-picker asset.uri) or plain path; omit for a
// text-only question.
export async function nativePutWithAsset(recordType, recordName, fields, filePath, assetField) {
  return CloudKitRc.putRecordWithAsset(recordType, recordName, JSON.stringify(fields), filePath, assetField);
}

// Cancel every native iCloud request still in flight and reconnect. Resolves with how many were stuck (0 on an
// older build that lacks it).
export async function nativeReset() {
  if (!CloudKitRc || typeof CloudKitRc.resetConnection !== 'function') return 0;
  try { return (await withTimeout(CloudKitRc.resetConnection(), 3000, 'iCloud reset')) || 0; } catch (e) { return 0; }
}

// Signs a CloudKit web-services request with the build's server-to-server key (see ckSign in the Swift module).
// null on web / older builds that lack it.
export const nativeSign = (CloudKitRc && typeof CloudKitRc.ckSign === 'function')
  ? (keyHex, date, body, subpath) => CloudKitRc.ckSign(keyHex, date, body, subpath)
  : null;
