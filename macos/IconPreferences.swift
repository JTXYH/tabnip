import Foundation

enum ConnectionRefresh: Int, CaseIterable {
  case one = 1
  case three = 3
  case five = 5
  case ten = 10
  static let key = "connectionRefreshSeconds"
  static let standard = Self.three
}

// These preferences belong to the Mac user, independently of Chrome profiles.
struct IconPreferences: Equatable {
  private static let dockKey = "showInDock"
  private static let menuKey = "showInMenuBar"

  var dock = true
  var menuBar = false

  // Without a menu item there is no reason to keep an idle manager alive.
  var quitOnClose: Bool { !menuBar }

  static func read(from store: UserDefaults = .standard) -> Self {
    var value = Self()
    if let dock = store.object(forKey: dockKey) as? Bool { value.dock = dock }
    if let menu = store.object(forKey: menuKey) as? Bool { value.menuBar = menu }
    return value
  }

  func save(to store: UserDefaults = .standard) {
    store.set(dock, forKey: Self.dockKey)
    store.set(menuBar, forKey: Self.menuKey)
  }

  static func remove(from store: UserDefaults = .standard) {
    store.removeObject(forKey: dockKey)
    store.removeObject(forKey: menuKey)
    store.removeObject(forKey: ConnectionRefresh.key)
  }
}
