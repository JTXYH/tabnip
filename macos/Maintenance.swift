import CryptoKit
import Foundation

struct TaskStatus: Decodable, Sendable, Equatable {
  let task: String
  let state: String
  let round: Int
}

struct Installation: Decodable, Sendable, Equatable {
  let ok: Bool
  let code: String?
  let installed: Bool?
  let linked: Bool?
  let extensionId: String?
  let connectedProfiles: Int?
  let profiles: [String]?
  let prepared: Bool?
  let taskCount: Int?
  let tasks: [TaskStatus]?
  let hostVersion: String?
  let extensionVersion: String?

  var isInstalled: Bool { installed == true }
  var connected: Int { connectedProfiles ?? 0 }

  static func valid(_ value: String) -> Bool {
    value.utf8.count == 32 && value.utf8.allSatisfy { (97...112).contains($0) }
  }

  static func validProfile(_ value: String) -> Bool {
    value.utf8.count == 12
      && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
  }

  // This is a suggestion for an unpacked, keyless Mac build only. The user
  // must verify it against the public ID shown in Chrome before registration.
  static func suggestedID(folder: URL, bundle: URL) throws -> String {
    let path = folder.standardizedFileURL
    let fm = FileManager.default
    guard path.isFileURL, path.resolvingSymlinksInPath().path == path.path,
      let manifest = try? JSONSerialization.jsonObject(
        with: Data(contentsOf: bundle.appendingPathComponent("manifest.json"))) as? [String: Any],
      manifest["name"] as? String == "Tabnip", manifest["key"] == nil
    else { throw MaintenanceError.failed("folder") }
    func compare(_ source: URL, _ target: URL) throws {
      let names = try fm.contentsOfDirectory(atPath: source.path)
      let other = try fm.contentsOfDirectory(atPath: target.path).filter {
        $0 != ".DS_Store" && $0 != "_metadata"
      }
      guard Set(names) == Set(other) else { throw MaintenanceError.failed("folder") }
      for name in names {
        let a = source.appendingPathComponent(name)
        let b = target.appendingPathComponent(name)
        let meta = try b.resourceValues(forKeys: [
          .isSymbolicLinkKey, .isDirectoryKey, .isRegularFileKey,
        ])
        guard meta.isSymbolicLink == false else { throw MaintenanceError.failed("folder") }
        if meta.isDirectory == true {
          try compare(a, b)
        } else if meta.isRegularFile != true || !fm.contentsEqual(atPath: a.path, andPath: b.path) {
          throw MaintenanceError.failed("folder")
        }
      }
    }
    try compare(bundle, path)
    let bytes = SHA256.hash(data: Data(path.path.utf8)).prefix(16)
    return String(decoding: bytes.flatMap { [97 + ($0 >> 4), 97 + ($0 & 15)] }, as: UTF8.self)
  }
}

struct ConnectionState: Sendable, Equatable {
  let registration: Installation
  let profiles: [String]
  let profile: String?
  let health: Installation?
  let returns: [TaskStatus]
  var needsPairing: Bool { health?.code == "unpaired" }
}

enum MaintenanceError: Error {
  case unavailable
  case failed(String)
}

// Browser pairing is confirmed in the extension. The manager only observes it.
actor Maintenance {
  private let home: URL

  init(home: URL = FileManager.default.homeDirectoryForCurrentUser) {
    self.home = home
  }

  enum Action: Sendable {
    case inspect
    case install(String)
    case change(String, String)
    case confirmReturn(String, TaskStatus)
    case reset(String)
    case uninstall
  }

  private func invoke(_ arguments: [String], check: Bool = true) throws
    -> Installation
  {
    let task = Process()
    task.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/tabnip")
    task.arguments = arguments
    task.environment = [
      "HOME": home.path,
      "PATH": "/usr/bin:/bin", "TABNIP_LANG": "en",
    ]
    task.standardInput = FileHandle.nullDevice
    task.standardError = FileHandle.nullDevice
    let output = Pipe()
    task.standardOutput = output
    try task.run()
    let bytes = output.fileHandleForReading.readDataToEndOfFile()
    task.waitUntilExit()
    let status = try JSONDecoder().decode(Installation.self, from: bytes)
    guard task.terminationReason == .exit, status.ok == (task.terminationStatus == 0)
    else { throw MaintenanceError.unavailable }
    if check && !status.ok { throw MaintenanceError.failed(status.code ?? "error") }
    return status
  }

  func perform(_ action: Action, selecting requested: String?) throws -> ConnectionState {
    switch action {
    case .inspect:
      break
    case .install(let id):
      guard Installation.valid(id) else { throw MaintenanceError.failed("extension_id") }
      _ = try invoke(["install", id, "--link"])
    case .change(let previous, let next):
      guard Installation.valid(previous), Installation.valid(next), previous != next
      else { throw MaintenanceError.failed("extension_id") }
      _ = try invoke(["switch-extension", previous, next])
    case .confirmReturn(let profile, let task):
      guard Installation.validProfile(profile), profile == requested,
        Installation.validProfile(task.task), task.state == "returned",
        try invoke(["--profile", profile, "status"]).tasks?.contains(task) == true
      else { throw MaintenanceError.failed("stale") }
      // Only acknowledge an existing return. Never start a long-running wait here.
      _ = try invoke(["--profile", profile, "wait", task.task, "1"])
    case .reset(let profile):
      guard Installation.validProfile(profile) else { throw MaintenanceError.failed("profile") }
      _ = try invoke(["forget", profile])
    case .uninstall:
      _ = try invoke(["uninstall"])
    }
    let status = try invoke(["installation"])
    switch action {
    case .install(let id), .change(_, let id):
      guard status.isInstalled, status.extensionId == id else { throw MaintenanceError.unavailable }
    case .uninstall:
      guard !status.isInstalled else { throw MaintenanceError.unavailable }
    default:
      break
    }
    let profiles = status.connected > 0 ? try invoke(["profiles"]).profiles ?? [] : []
    guard profiles.allSatisfy(Installation.validProfile) else { throw MaintenanceError.unavailable }
    let selected = requested.flatMap { profiles.contains($0) ? $0 : nil } ?? profiles.first
    let health = try selected.map { try invoke(["--profile", $0, "doctor"], check: false) }
    var returns: [TaskStatus] = []
    if let selected, let count = health?.taskCount, count > 0 {
      let snapshot = try invoke(["--profile", selected, "status"], check: false)
      returns =
        snapshot.tasks?.filter { $0.state == "returned" && Installation.validProfile($0.task) }
        ?? []
    }
    return ConnectionState(
      registration: status, profiles: profiles, profile: selected, health: health, returns: returns)
  }

  // Never recursively delete an install directory. Only the running, unchanged
  // app at a standard Applications location is eligible for Finder's Trash.
  static func trashInstalledApp(_ original: URLResourceValues?) throws -> Bool {
    let fm = FileManager.default
    let app = Bundle.main.bundleURL.standardizedFileURL
    let values = try app.resourceValues(forKeys: [.fileResourceIdentifierKey, .isSymbolicLinkKey])
    let roots = [
      URL(fileURLWithPath: "/Applications", isDirectory: true),
      fm.homeDirectoryForCurrentUser.appendingPathComponent("Applications", isDirectory: true),
    ]
    guard Bundle.main.bundleIdentifier == "com.tabnip.app",
      roots.contains(where: { $0.appendingPathComponent("Tabnip.app").path == app.path }),
      app.resolvingSymlinksInPath().path == app.path, values.isSymbolicLink == false,
      let old = original?.fileResourceIdentifier, let current = values.fileResourceIdentifier,
      old.isEqual(current)
    else { return false }
    try fm.trashItem(at: app, resultingItemURL: nil)
    return true
  }
}
