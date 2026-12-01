// Thin JS wrapper over the optional native CloudKit module.
// hasNativeCK is false on web / Expo Go, AND on an older native build that lacks the by-name
// methods (putRecord / getRecords) — in those cases callers use the web-services client instead,
// so an OTA can never leave the app calling a native method that isn't there.
import CloudKitRc from '../modules/cloudkit-rc';

export const hasNativeCK = !!CloudKitRc
  && typeof CloudKitRc.putRecord === 'function'
  && typeof CloudKitRc.getRecords === 'function';

// create-or-overwrite one record with a client-chosen name
export async function nativePut(recordType, recordName, fields) {
  return CloudKitRc.putRecord(recordType, recordName, JSON.stringify(fields));
}
// fetch records by name in one request; returns only the ones that exist
export async function nativeGet(names) {
  const s = await CloudKitRc.getRecords(names);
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
  const s = await CloudKitRc.getRecordsFrom(containerId, names);
  try { return JSON.parse(s) || []; } catch (e) { return []; }
}
export async function nativePutTo(containerId, recordType, recordName, fields) {
  return CloudKitRc.putRecordTo(containerId, recordType, recordName, JSON.stringify(fields));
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
