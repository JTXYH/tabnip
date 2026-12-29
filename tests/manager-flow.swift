import Foundation

// Command-line harness for the same actor used by the Mac window. Resolve the
// helper and the home inside one disposable test folder or stop before launch.
@main struct MaintenanceTest {
  static func main() async throws {
    let home = URL(fileURLWithPath: ProcessInfo.processInfo.environment["HOME"]!)
      .resolvingSymlinksInPath()
    let root = Bundle.main.bundleURL.resolvingSymlinksInPath()
    precondition(home.path == root.path && root.path.hasPrefix("/tmp/tabnip-"))
    let args = CommandLine.arguments
    let manager = Maintenance(home: home)
    let action: Maintenance.Action
    var profile: String?
    switch args[1] {
    case "watch":
      // Keep the same manager and selection while Chrome connects and disconnects.
      while readLine() == "inspect" {
        let state = try await manager.perform(.inspect, selecting: profile)
        profile = state.profile
        guard state.registration.isInstalled,
          state.registration.connected == state.profiles.count,
          profile == state.profiles.first
        else { throw MaintenanceError.unavailable }
        let status: String
        if profile == nil && state.health == nil {
          status = "offline"
        } else if state.needsPairing {
          status = "unpaired"
        } else if state.health?.ok == true, let prepared = state.health?.prepared {
          status = "connected prepared=\(prepared)"
        } else {
          throw MaintenanceError.unavailable
        }
        try FileHandle.standardOutput.write(contentsOf: Data((status + "\n").utf8))
      }
      return
    case "id":
      let id = try Installation.suggestedID(
        folder: root.appendingPathComponent("ext"), bundle: root.appendingPathComponent("copy"))
      print(id)
      return
    case "install": action = .install(args[2])
    case "change": action = .change(args[2], args[3])
    case "reset": action = .reset(args[2])
    default: action = .inspect
    }
    do {
      let result = try await manager.perform(action, selecting: profile)
      if result.needsPairing {
        print("unpaired")
      } else if result.health?.ok == true {
        print("connected")
      } else {
        print(result.registration.extensionId ?? "none")
      }
    } catch MaintenanceError.failed(let code) { print(code) }
  }
}
