import Foundation
import SwiftUI

@main
struct IconPreferencesTests {
  static func main() {
    let domain = "com.tabnip.icon-test." + UUID().uuidString
    let store = UserDefaults(suiteName: domain)!
    defer { store.removePersistentDomain(forName: domain) }
    store.set("keep", forKey: "other")
    let initial = IconPreferences.read(from: store)
    precondition(initial.dock && !initial.menuBar && initial.quitOnClose)
    for dock in [false, true] {
      for menu in [false, true] {
        let choice = IconPreferences(dock: dock, menuBar: menu)
        choice.save(to: store)
        let loaded = IconPreferences.read(from: UserDefaults(suiteName: domain)!)
        precondition(loaded == choice)
        precondition(loaded.quitOnClose == !menu)
      }
    }
    store.set("invalid", forKey: "showInDock")
    precondition(IconPreferences.read(from: store) == IconPreferences(dock: true, menuBar: true))
    func interval() -> AppStorage<ConnectionRefresh> {
      AppStorage(wrappedValue: ConnectionRefresh.standard, ConnectionRefresh.key, store: store)
    }
    precondition(interval().wrappedValue == .three)
    for value in ConnectionRefresh.allCases {
      interval().wrappedValue = value
      precondition(interval().wrappedValue == value)
    }
    for invalid in [-1, 0, 2, Int.max] {
      store.set(invalid, forKey: ConnectionRefresh.key)
      precondition(interval().wrappedValue == .three)
    }
    interval().wrappedValue = .ten
    IconPreferences.remove(from: store)
    precondition(store.object(forKey: ConnectionRefresh.key) == nil)
    precondition(IconPreferences.read(from: store) == initial)
    precondition(store.string(forKey: "other") == "keep")
  }
}
