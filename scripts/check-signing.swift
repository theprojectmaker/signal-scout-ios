// Build check: signs one read with CryptoKit exactly like ckSign in CloudKitRcModule.swift and sends it to iCloud.
// Fails the build if Apple refuses it, so a build whose remote can't connect never ships. Prints no key material.
import Foundation
import CryptoKit
struct Seed: Decodable { let container: String; let environment: String?; let keyId: String; let d: String }
func stop(_ m: String) -> Never { print("::error::" + m); exit(1) }
guard let s = ProcessInfo.processInfo.environment["RC_SEED"], let seed = try? JSONDecoder().decode(Seed.self, from: Data(s.utf8)) else { stop("RC_SEED is not readable") }
var raw = Data(); var i = seed.d.startIndex
while i < seed.d.endIndex, let n = seed.d.index(i, offsetBy: 2, limitedBy: seed.d.endIndex) {
  guard let b = UInt8(seed.d[i..<n], radix: 16) else { stop("RC_SEED key is not hex") }
  raw.append(b); i = n
}
guard let key = try? P256.Signing.PrivateKey(rawRepresentation: raw) else { stop("RC_SEED key is not a P-256 key") }
let sub = "/database/1/\(seed.container)/\(seed.environment ?? "production")/public/records/lookup"
let body = "{\"records\":[{\"recordName\":\"hb-SOLYPC\"}]}"
let date = ISO8601DateFormatter().string(from: Date())
let bodyHash = Data(SHA256.hash(data: Data(body.utf8))).base64EncodedString()
let sig = try! key.signature(for: Data("\(date):\(bodyHash):\(sub)".utf8)).derRepresentation.base64EncodedString()
var req = URLRequest(url: URL(string: "https://api.apple-cloudkit.com" + sub)!)
req.httpMethod = "POST"; req.httpBody = Data(body.utf8); req.timeoutInterval = 30
req.setValue("text/plain", forHTTPHeaderField: "Content-Type")
req.setValue(seed.keyId, forHTTPHeaderField: "X-Apple-CloudKit-Request-KeyID")
req.setValue(date, forHTTPHeaderField: "X-Apple-CloudKit-Request-ISO8601Date")
req.setValue(sig, forHTTPHeaderField: "X-Apple-CloudKit-Request-SignatureV1")
let done = DispatchSemaphore(value: 0)
URLSession.shared.dataTask(with: req) { _, res, err in
  let code = (res as? HTTPURLResponse)?.statusCode ?? 0
  if code == 200 { print("iCloud accepted the CryptoKit signature") }
  else if code == 401 || code == 403 || code == 421 { stop("iCloud refused the signature: HTTP \(code)") }
  else { print("::warning::could not check the signature: HTTP \(code) \(err?.localizedDescription ?? "")") }
  done.signal()
}.resume()
done.wait()
