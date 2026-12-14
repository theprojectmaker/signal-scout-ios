import ExpoModulesCore
import CloudKit
import CryptoKit

public class CloudKitRcModule: Module {
  private var container = CKContainer(identifier: "iCloud.com.solyapps.signalscout")
  // schema numeric fields that are Int(64); everything else numeric (x/y/dx/dy) is Double.
  private let intKeys: Set<String> = ["seq", "ts", "w", "h"]
  // Second container (2026-11-30, the 1080p/15fps video experiment) — cached by identifier so a
  // bad/typo'd id can't silently create unlimited CKContainer instances. All the EXISTING functions
  // above keep using `container` unchanged; only the two "...From"/"...To" functions below take an
  // explicit container id, so nothing about the original command/frame path changes at all.
  private var otherContainers: [String: CKContainer] = [:]
  private func containerFor(_ id: String) -> CKContainer {
    if id.isEmpty || id == "iCloud.com.solyapps.signalscout" { return container }
    if let c = otherContainers[id] { return c }
    let c = CKContainer(identifier: id)
    otherContainers[id] = c
    return c
  }

  // 2026-12-08: CloudKit's default lets an operation keep retrying for up to 7 DAYS and runs it at a relaxed
  // priority. One request caught by the app going to the background then never finished, so the picture loop
  // waiting on it froze for good ("Live (23s)" and climbing). Every live-path operation now runs at interactive
  // priority and gives up after a few seconds, so the caller can simply try again.
  //
  // 2026-12-14: on some restricted Wi-Fi the first route to iCloud is slow or blocked and a request only gets
  // through after CloudKit has had time to fall back. A few-second limit cut every attempt short there, so the
  // app said "can't reach iCloud" while everything else on the same iPad worked. When a request fails for a
  // network reason the limit now opens up to 15 seconds (40 let a stuck request block everything for 40s) for the next ten minutes.
  private var slowUntil = Date.distantPast
  private func fastConfig(_ seconds: TimeInterval) -> CKOperation.Configuration {
    let cfg = CKOperation.Configuration()
    cfg.qualityOfService = .userInitiated
    let limit = Date() < slowUntil ? max(seconds, 15) : seconds
    cfg.timeoutIntervalForRequest = limit
    cfg.timeoutIntervalForResource = limit
    return cfg
  }
  // 2026-12-14: a request that iOS froze with the app can stay stuck forever, and everything sent after it then
  // waits behind it (the log showed every read and write timing out at once, on both devices, until the app was
  // force-closed). Every live request is now tracked: one that overruns its limit is cancelled and reported, and
  // resetConnection() cancels them all and opens a fresh connection to iCloud.
  private let liveOps = NSHashTable<CKOperation>.weakObjects()
  private let opsLock = NSLock()
  private func run(_ op: CKDatabaseOperation, limit: TimeInterval, onStuck: @escaping () -> Void) {
    opsLock.lock(); liveOps.add(op); opsLock.unlock()
    container.publicCloudDatabase.add(op)
    DispatchQueue.global().asyncAfter(deadline: .now() + limit + 3) { [weak op] in
      if let op = op, !op.isFinished { op.cancel() }
      onStuck()
    }
  }
  private func noteFailure(_ error: Error) {
    let ns = error as NSError
    let code = (error as? CKError)?.code
    let network = code == .networkFailure || code == .networkUnavailable || code == .serviceUnavailable
      || code == .requestRateLimited
      || ns.domain == NSURLErrorDomain || ns.localizedDescription.lowercased().contains("timed out")
    if network { slowUntil = Date().addingTimeInterval(600) }
  }

  public func definition() -> ModuleDefinition {
    Name("CloudKitRc")

    // fieldsJSON: {"room":"...","seq":123,"kind":"click","x":10,...}
    AsyncFunction("saveRecord") { (recordType: String, fieldsJSON: String, promise: Promise) in
      guard let data = fieldsJSON.data(using: .utf8),
            let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        promise.reject("ERR_CK_JSON", "bad fieldsJSON")
        return
      }
      let record = CKRecord(recordType: recordType)
      for (key, value) in fields {
        if let s = value as? String {
          record[key] = s as NSString
        } else if let n = value as? NSNumber {
          record[key] = self.intKeys.contains(key) ? NSNumber(value: n.int64Value) : NSNumber(value: n.doubleValue)
        }
      }
      self.container.publicCloudDatabase.save(record) { saved, error in
        if let error = error { promise.reject("ERR_CK_SAVE", error.localizedDescription) }
        else { promise.resolve(saved?.recordID.recordName ?? "") }
      }
    }

    // returns a JSON array string: [{"recordName":"...","room":"...","jpeg":"...","ts":123,...}, ...]
    AsyncFunction("queryRecords") { (recordType: String, room: String, limit: Int, promise: Promise) in
      let predicate = NSPredicate(format: "room == %@", room)
      let query = CKQuery(recordType: recordType, predicate: predicate)
      query.sortDescriptors = [NSSortDescriptor(key: "ts", ascending: false)]
      let op = CKQueryOperation(query: query)
      op.resultsLimit = limit > 0 ? limit : CKQueryOperation.maximumResults
      var results: [[String: Any]] = []
      op.recordMatchedBlock = { (_, result) in
        if case .success(let record) = result {
          var m: [String: Any] = ["recordName": record.recordID.recordName]
          for key in record.allKeys() {
            if let s = record[key] as? String { m[key] = s }
            else if let n = record[key] as? NSNumber { m[key] = n }
          }
          results.append(m)
        }
      }
      op.queryResultBlock = { result in
        switch result {
        case .success:
          if let data = try? JSONSerialization.data(withJSONObject: results),
             let str = String(data: data, encoding: .utf8) {
            promise.resolve(str)
          } else {
            promise.resolve("[]")
          }
        case .failure(let error):
          promise.reject("ERR_CK_QUERY", error.localizedDescription)
        }
      }
      self.container.publicCloudDatabase.add(op)
    }

    // resetConnection: cancel every request still in flight and talk to iCloud over a fresh connection.
    AsyncFunction("resetConnection") { () -> Int in
      self.opsLock.lock()
      let ops = self.liveOps.allObjects
      self.liveOps.removeAllObjects()
      self.opsLock.unlock()
      var n = 0
      for op in ops where !op.isFinished { op.cancel(); n += 1 }
      self.container = CKContainer(identifier: "iCloud.com.solyapps.signalscout")
      return n
    }

    // ckSign (2026-12-14): signature for a CloudKit web-services request made with a server-to-server key, so the app
    // can use api.apple-cloudkit.com (the route Postline and Classroom use) when the phone's own iCloud connection is
    // blocked. Signs  <date>:<base64 sha256(body)>:<subpath>  with ECDSA P-256 / SHA-256; returns DER base64, "" on error.
    Function("ckSign") { (keyHex: String, date: String, body: String, subpath: String) -> String in
      guard let raw = ckHexData(keyHex), raw.count == 32,
            let key = try? P256.Signing.PrivateKey(rawRepresentation: raw) else { return "" }
      let bodyHash = Data(SHA256.hash(data: Data(body.utf8))).base64EncodedString()
      guard let sig = try? key.signature(for: Data("\(date):\(bodyHash):\(subpath)".utf8)) else { return "" }
      return sig.derRepresentation.base64EncodedString()
    }

    // putRecord: create-or-overwrite a record with a CLIENT-CHOSEN name (the command slots).
    // .allKeys ignores the change tag, so overwriting an existing slot just works.
    AsyncFunction("putRecord") { (recordType: String, recordName: String, fieldsJSON: String, promise: Promise) in
      let p = Once(promise)
      guard let data = fieldsJSON.data(using: .utf8),
            let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        p.reject("ERR_CK_JSON", "bad fieldsJSON")
        return
      }
      let record = CKRecord(recordType: recordType, recordID: CKRecord.ID(recordName: recordName))
      for (key, value) in fields {
        if let s = value as? String {
          record[key] = s as NSString
        } else if let n = value as? NSNumber {
          record[key] = self.intKeys.contains(key) ? NSNumber(value: n.int64Value) : NSNumber(value: n.doubleValue)
        }
      }
      let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
      op.savePolicy = .allKeys
      op.modifyRecordsResultBlock = { result in
        switch result {
        case .success:
          p.resolve(recordName)
        case .failure(let error):
          self.noteFailure(error)
          p.reject("ERR_CK_PUT", error.localizedDescription)
        }
      }
      op.configuration = self.fastConfig(8)
      op.queuePriority = .veryHigh
      self.run(op, limit: op.configuration.timeoutIntervalForResource) { p.reject("ERR_CK_STUCK", "iCloud did not answer") }
    }

    // getRecords: fetch records BY NAME in one request. Unlike a query (whose index lags ~20s) a
    // fetch sees a new record in well under a second. Returns a JSON array of the ones that exist;
    // names with no record are simply left out.
    AsyncFunction("getRecords") { (names: [String], promise: Promise) in
      let p = Once(promise)
      let ids = names.map { CKRecord.ID(recordName: $0) }
      let op = CKFetchRecordsOperation(recordIDs: ids)
      var results: [[String: Any]] = []
      op.perRecordResultBlock = { (recordID, result) in
        if case .success(let record) = result {
          var m: [String: Any] = ["recordName": recordID.recordName]
          for key in record.allKeys() {
            if let s = record[key] as? String { m[key] = s }
            else if let n = record[key] as? NSNumber { m[key] = n }
          }
          if let mod = record.modificationDate { m["_modified"] = mod.timeIntervalSince1970 * 1000 }
          results.append(m)
        }
      }
      op.fetchRecordsResultBlock = { result in
        if case .failure(let error) = result {
          // some names not existing surfaces as a partial failure — that's expected, not an error
          let partial = (error as? CKError)?.code == .partialFailure
          if !partial {
            self.noteFailure(error)
            p.reject("ERR_CK_GET", error.localizedDescription)
            return
          }
        }
        if let data = try? JSONSerialization.data(withJSONObject: results),
           let str = String(data: data, encoding: .utf8) {
          p.resolve(str)
        } else {
          p.resolve("[]")
        }
      }
      op.configuration = self.fastConfig(12)
      self.run(op, limit: op.configuration.timeoutIntervalForResource) { p.reject("ERR_CK_STUCK", "iCloud did not answer") }
    }

    // ---- network diagnostic (Goal 2 of the 2026-11-28 relay-quality brief): is the ~100-220KB/s
    // ceiling CKAsset-field overhead (beatable) or the restricted Wi-Fi throttling ALL Apple traffic
    // (not beatable)? CKAsset is CDN-backed and handled entirely by the CloudKit framework itself on
    // native iOS (no manual upload-URL dance like the web/REST API needs) — so this is a fair, direct
    // comparison to the base64-in-a-string-field approach every other record in this app already uses.
    // payloadB64 is written to a throwaway temp file so CKAsset can reference it; deleted right after.
    AsyncFunction("assetWriteTest") { (recordName: String, payloadB64: String, promise: Promise) in
      guard let data = Data(base64Encoded: payloadB64) else { promise.reject("ERR_CK_B64", "bad base64"); return }
      let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".bin")
      do { try data.write(to: tmp) } catch { promise.reject("ERR_CK_TMP", error.localizedDescription); return }
      let record = CKRecord(recordType: "NetTest", recordID: CKRecord.ID(recordName: recordName))
      record["asset"] = CKAsset(fileURL: tmp)
      record["bytes"] = NSNumber(value: data.count)
      let t0 = Date()
      let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
      op.savePolicy = .allKeys
      op.modifyRecordsResultBlock = { result in
        try? FileManager.default.removeItem(at: tmp)
        switch result {
        case .success: promise.resolve(Date().timeIntervalSince(t0) * 1000)   // elapsed ms
        case .failure(let error): promise.reject("ERR_CK_ASSET_SAVE", error.localizedDescription)
        }
      }
      self.container.publicCloudDatabase.add(op)
    }

    // the plain-string-field equivalent, same payload, for a direct side-by-side timing
    AsyncFunction("stringWriteTest") { (recordName: String, payloadB64: String, promise: Promise) in
      let record = CKRecord(recordType: "NetTest", recordID: CKRecord.ID(recordName: recordName))
      record["jpeg"] = payloadB64 as NSString
      record["bytes"] = NSNumber(value: payloadB64.count)
      let t0 = Date()
      let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
      op.savePolicy = .allKeys
      op.modifyRecordsResultBlock = { result in
        switch result {
        case .success: promise.resolve(Date().timeIntervalSince(t0) * 1000)
        case .failure(let error): promise.reject("ERR_CK_STR_SAVE", error.localizedDescription)
        }
      }
      self.container.publicCloudDatabase.add(op)
    }

    // ---- second-container variants (2026-11-30 video experiment) — same semantics as getRecords/
    // putRecord above, just pointed at whichever container identifier is passed in, so the JS side
    // can run a fully independent high-quality video channel without touching the main container.
    AsyncFunction("getRecordsFrom") { (containerId: String, names: [String], promise: Promise) in
      let ids = names.map { CKRecord.ID(recordName: $0) }
      let op = CKFetchRecordsOperation(recordIDs: ids)
      var results: [[String: Any]] = []
      op.perRecordResultBlock = { (recordID, result) in
        if case .success(let record) = result {
          var m: [String: Any] = ["recordName": recordID.recordName]
          for key in record.allKeys() {
            if let s = record[key] as? String { m[key] = s }
            else if let n = record[key] as? NSNumber { m[key] = n }
          }
          if let mod = record.modificationDate { m["_modified"] = mod.timeIntervalSince1970 * 1000 }
          results.append(m)
        }
      }
      op.fetchRecordsResultBlock = { result in
        if case .failure(let error) = result {
          let partial = (error as? CKError)?.code == .partialFailure
          if !partial { promise.reject("ERR_CK_GET", error.localizedDescription); return }
        }
        if let data = try? JSONSerialization.data(withJSONObject: results), let str = String(data: data, encoding: .utf8) { promise.resolve(str) }
        else { promise.resolve("[]") }
      }
      self.containerFor(containerId).publicCloudDatabase.add(op)
    }

    AsyncFunction("putRecordTo") { (containerId: String, recordType: String, recordName: String, fieldsJSON: String, promise: Promise) in
      guard let data = fieldsJSON.data(using: .utf8),
            let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        promise.reject("ERR_CK_JSON", "bad fieldsJSON")
        return
      }
      let record = CKRecord(recordType: recordType, recordID: CKRecord.ID(recordName: recordName))
      for (key, value) in fields {
        if let s = value as? String { record[key] = s as NSString }
        else if let n = value as? NSNumber { record[key] = self.intKeys.contains(key) ? NSNumber(value: n.int64Value) : NSNumber(value: n.doubleValue) }
      }
      let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
      op.savePolicy = .allKeys
      op.modifyRecordsResultBlock = { result in
        switch result {
        case .success: promise.resolve(recordName)
        case .failure(let error): promise.reject("ERR_CK_PUT", error.localizedDescription)
        }
      }
      self.containerFor(containerId).publicCloudDatabase.add(op)
    }

    // putRecordWithAsset: same as putRecord, plus one CKAsset field built from a local file path
    // (e.g. an image-picker or document-picker URI's local path). Used by the AI chat tab to attach
    // a photo/file to an AIReq record — CKAsset avoids the ~1MB string-field limit a base64 field
    // would hit, and is CDN-backed so the VM-side relay can download it with a plain signed URL.
    AsyncFunction("putRecordWithAsset") { (recordType: String, recordName: String, fieldsJSON: String, filePath: String, assetField: String, promise: Promise) in
      guard let data = fieldsJSON.data(using: .utf8),
            let fields = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
        promise.reject("ERR_CK_JSON", "bad fieldsJSON")
        return
      }
      let record = CKRecord(recordType: recordType, recordID: CKRecord.ID(recordName: recordName))
      for (key, value) in fields {
        if let s = value as? String { record[key] = s as NSString }
        else if let n = value as? NSNumber { record[key] = self.intKeys.contains(key) ? NSNumber(value: n.int64Value) : NSNumber(value: n.doubleValue) }
      }
      let url = filePath.hasPrefix("file://") ? URL(string: filePath)! : URL(fileURLWithPath: filePath)
      record[assetField] = CKAsset(fileURL: url)
      let op = CKModifyRecordsOperation(recordsToSave: [record], recordIDsToDelete: nil)
      op.savePolicy = .allKeys
      op.modifyRecordsResultBlock = { result in
        switch result {
        case .success: promise.resolve(recordName)
        case .failure(let error): promise.reject("ERR_CK_PUT", error.localizedDescription)
        }
      }
      self.container.publicCloudDatabase.add(op)
    }

    AsyncFunction("deleteRecord") { (recordName: String, promise: Promise) in
      self.container.publicCloudDatabase.delete(withRecordID: CKRecord.ID(recordName: recordName)) { _, error in
        if let error = error { promise.reject("ERR_CK_DELETE", error.localizedDescription) }
        else { promise.resolve(nil) }
      }
    }
  }
}

// Settles a promise once: a request can be answered by iCloud, cancelled, or given up on, in any order.
private final class Once {
  private let promise: Promise
  private var done = false
  private let lock = NSLock()
  init(_ p: Promise) { promise = p }
  private func take() -> Bool { lock.lock(); defer { lock.unlock() }; if done { return false }; done = true; return true }
  func resolve(_ value: Any?) { if take() { promise.resolve(value) } }
  func reject(_ code: String, _ message: String) { if take() { promise.reject(code, message) } }
}

private func ckHexData(_ hex: String) -> Data? {
  let chars = Array(hex.utf8)
  if chars.count % 2 != 0 { return nil }
  var out = Data(capacity: chars.count / 2)
  var i = 0
  while i < chars.count {
    guard let hi = ckNibble(chars[i]), let lo = ckNibble(chars[i + 1]) else { return nil }
    out.append(hi << 4 | lo)
    i += 2
  }
  return out
}
private func ckNibble(_ c: UInt8) -> UInt8? {
  switch c {
  case 48...57: return c - 48
  case 97...102: return c - 87
  case 65...70: return c - 55
  default: return nil
  }
}
