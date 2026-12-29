import AppKit
import SwiftUI

private let usesChinese = Locale.preferredLanguages.first?.hasPrefix("zh") == true

private func text(_ chinese: String, _ english: String) -> String {
  usesChinese ? chinese : english
}

@MainActor
final class Delegate: NSObject, NSApplicationDelegate, ObservableObject {
  private var statusItem: NSStatusItem?
  var openWindow: OpenWindowAction?

  @Published var icons = IconPreferences.read() {
    didSet {
      guard icons != oldValue else { return }
      if icons.dock != oldValue.dock { applyDockPolicy() }
      if icons.menuBar != oldValue.menuBar { applyMenuBar() }
      icons.save()
    }
  }

  func applicationWillFinishLaunching(_ notification: Notification) {
    applyDockPolicy()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    applyMenuBar()
  }

  private func applyMenuBar() {
    if !icons.menuBar {
      if let statusItem { NSStatusBar.system.removeStatusItem(statusItem) }
      statusItem = nil
      return
    }
    guard statusItem == nil else { return }
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    let icon = NSImage(named: "MenuCatTemplate")
    icon?.isTemplate = true
    item.button?.image = icon
    item.button?.setAccessibilityLabel("Tabnip")
    item.button?.toolTip = text("打开 Tabnip", "Open Tabnip")
    item.button?.target = self
    item.button?.action = #selector(showManager)
    statusItem = item
  }

  @objc private func showManager() {
    // The manager is a single SwiftUI Window. Bring its current state
    // forward, including a minimized window, without rebuilding its form.
    if let window = NSApp.windows.first(where: {
      $0.canBecomeMain && $0.title == "Tabnip" && ($0.isVisible || $0.isMiniaturized)
    }) {
      if window.isMiniaturized { window.deminiaturize(nil) }
      window.makeKeyAndOrderFront(nil)
    } else {
      openWindow?(id: "main")
    }
    Self.activate()
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    if !flag, openWindow != nil {
      showManager()
      return false
    }
    return true
  }

  private func applyDockPolicy() {
    let policy: NSApplication.ActivationPolicy = icons.dock ? .regular : .accessory
    guard NSApp.activationPolicy() != policy else { return }
    // Changing to accessory mode can hide the open settings window.
    let window = NSApp.keyWindow ?? NSApp.mainWindow
    let visible = window?.isVisible == true && window?.isMiniaturized == false
    let wasActive = NSApp.isActive
    guard NSApp.setActivationPolicy(policy) else {
      icons.dock = NSApp.activationPolicy() == .regular
      return
    }
    if visible {
      window?.makeKeyAndOrderFront(nil)
      if wasActive { Self.activate() }
    }
  }

  static func activate() {
    if #available(macOS 14, *) {
      NSApp.activate()
    } else {
      NSApp.activate(ignoringOtherApps: true)
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    icons.quitOnClose
  }
}

@main
struct TabnipApp: App {
  @NSApplicationDelegateAdaptor(Delegate.self) private var delegate
  var body: some Scene {
    Window("Tabnip", id: "main") {
      Manager(delegate: delegate)
    }
    .windowResizability(.contentSize)
    .commands { CommandGroup(replacing: .newItem) {} }
  }
}

private struct Manager: View {
  @ObservedObject var delegate: Delegate
  @Environment(\.openWindow) private var openWindow
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var service = Maintenance()
  @AppStorage(ConnectionRefresh.key) private var refresh = ConnectionRefresh.standard
  @State private var windowVisible = true
  private struct RefreshSchedule: Equatable {
    let interval: ConnectionRefresh
    let active: Bool
  }
  private var schedule: RefreshSchedule? {
    windowVisible ? RefreshSchedule(interval: refresh, active: phase == .active) : nil
  }
  @State private var actionRevision = 0
  @State private var inspectionError = ""
  private let original = try? Bundle.main.bundleURL.resourceValues(forKeys: [
    .fileResourceIdentifierKey
  ])
  private let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
  private enum Tab { case connection, settings }
  private enum Prompt: Identifiable {
    case change(String, String)
    case reset(String)
    case remove
    var id: String {
      switch self {
      case .change: "change"
      case .reset: "reset"
      case .remove: "remove"
      }
    }
  }
  @State private var tab: Tab = .connection
  @State private var current: ConnectionState?
  @State private var prompt: Prompt?
  @State private var draft = ""
  @State private var replacing = false
  @State private var showsRegistration = false
  @State private var resetting = false
  @State private var profileToReset = ""
  @State private var pending = false
  @State private var message = ""
  @State private var failed = false

  private var registration: Installation? { current?.registration }
  private var installed: Bool { registration?.isInstalled == true }
  private var online: Bool { (registration?.connected ?? 0) > 0 }
  private var canEdit: Bool { current != nil && !online }
  private var registered: String { registration?.extensionId ?? "" }
  private var candidate: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var pairing: Bool { current?.needsPairing == true }
  private var connected: Bool { current?.health?.ok == true }
  private var health: Installation? { current?.health }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if tab == .connection {
        overview
        if let state = current {
          if !installed || replacing {
            enrollment
          } else {
            group {
              if let profile = state.profile {
                session(state, profile)
                Divider()
              }
              extensionRow
            }
          }
        }
      } else {
        settings
      }
      if !inspectionError.isEmpty {
        Label(inspectionError, systemImage: "exclamationmark.triangle")
          .font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
      } else if !message.isEmpty {
        Label(message, systemImage: failed ? "exclamationmark.triangle" : "checkmark.circle")
          .font(.callout).foregroundStyle(failed ? Color.red : Color.secondary)
          .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
      }
      HStack {
        Button {
          run(.inspect)
        } label: {
          HStack(spacing: 6) {
            if pending {
              ProgressView().controlSize(.small).frame(width: 16)
            } else {
              Image(systemName: "arrow.clockwise").frame(width: 16)
            }
            Text(text("刷新状态", "Refresh Status"))
          }
        }
        .buttonStyle(.borderless)
        .keyboardShortcut("r")
        Spacer()
        Button(text("退出 Tabnip", "Quit Tabnip")) {
          NSApp.terminate(nil)
        }
        .buttonStyle(.borderless)
        .foregroundStyle(.secondary)
        .keyboardShortcut("q")
        .help(text("退出管理应用，Chrome 任务继续运行。", "Quit the manager and keep Chrome tasks running."))
        .accessibilityIdentifier("quitManager")
      }
    }
    .padding(.horizontal, 22).padding(.vertical, 18)
    .frame(width: usesChinese ? 472 : 528, alignment: .topLeading)
    .disabled(pending)
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Picker("", selection: $tab) {
          Text(text("连接", "Connection")).tag(Tab.connection)
          Text(text("设置", "Settings")).tag(Tab.settings)
        }.labelsHidden().pickerStyle(.segmented).fixedSize()
          .accessibilityLabel(text("页面", "View"))
      }
    }
    .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: replacing)
    .onAppear {
      delegate.openWindow = openWindow
      windowVisible = true
    }
    .onReceive(
      NotificationCenter.default.publisher(for: NSWindow.didChangeOcclusionStateNotification)
    ) {
      guard ($0.object as? NSWindow)?.canBecomeMain == true else { return }
      updateVisibility()
    }
    .task(id: schedule) {
      // Chrome can have focus while this window is still visible beside it.
      while windowVisible && !Task.isCancelled {
        await inspectQuietly()
        do { try await Task.sleep(for: .seconds(refresh.rawValue)) } catch { return }
      }
    }
    .onChange(of: tab) { newTab in
      cancelChange()
      showsRegistration = false
      resetting = false
      profileToReset = ""
      if newTab == .connection { run(.inspect) }
    }
    .onChange(of: phase) { state in
      if state == .active { updateVisibility() }
    }
    .alert(item: $prompt, content: confirmation)
  }

  private enum LinkStatus: String {
    case checking = "ellipsis.circle.fill"
    case setup = "link.circle.fill"
    case waiting = "clock.fill"
    case connected = "checkmark.circle.fill"
    case warning = "exclamationmark.circle.fill"
    case unavailable = "xmark.circle.fill"

    var color: Color {
      switch self {
      case .checking: .secondary
      case .setup: .accentColor
      case .waiting, .warning: .orange
      case .connected: .green
      case .unavailable: .red
      }
    }
  }

  private var summary: (String, String, LinkStatus) {
    if current == nil {
      return (
        !inspectionError.isEmpty
          ? text("无法检查连接", "Connection unavailable") : text("正在检查连接", "Checking connection"),
        "", inspectionError.isEmpty ? .checking : .unavailable
      )
    }
    if !installed {
      return (
        text("连接 Chrome", "Connect Chrome"),
        text(
          "在 Chrome 加载 Tabnip 扩展后，核对弹窗里的扩展 ID。",
          "Load Tabnip in Chrome, then check the ID in its popup."), .setup
      )
    }
    if replacing {
      return (
        text("更换扩展", "Change Extension"),
        online
          ? disconnectHint
          : text(
            "换过扩展目录？请用新扩展弹窗里的 ID 重新登记。",
            "Use the ID from the new extension’s popup after moving folders."),
        online ? .warning : .setup
      )
    }
    if pairing {
      return (
        text("等待 Chrome 确认", "Waiting for confirmation"),
        text(
          "在 Chrome 中点击 Tabnip，选择「确认配对」。",
          "Open Tabnip in Chrome and click Confirm pairing."),
        .waiting
      )
    }
    if connected {
      if health?.hostVersion != version || health?.extensionVersion != version {
        return (
          text("需要更新", "Update needed"),
          text("请更新扩展和本机程序，使版本一致。", "Update the extension and bridge to the same version."),
          .warning
        )
      }
      let count = health?.taskCount ?? 0
      let detail =
        count > 0
        ? text("正在处理 \(count) 个任务", "\(count) active " + (count == 1 ? "task" : "tasks"))
        : health?.prepared == true
          ? text("任务窗口已就绪。", "The task window is ready.")
          : text("开始任务时会自动准备窗口。", "Tabnip prepares the window when a task starts.")
      return (text("Chrome 已连接", "Chrome connected"), detail, .connected)
    }
    if online {
      return (
        text("连接需要检查", "Check connection"),
        text("请重新连接 Chrome 扩展，再刷新状态。", "Reconnect the extension, then refresh."), .warning
      )
    }
    return (
      text("等待 Chrome 连接", "Waiting for Chrome"),
      text(
        "点击 Chrome 工具栏里的 Tabnip，选择「连接本机」。", "Click Tabnip in Chrome’s toolbar, then choose Connect."
      ), .waiting
    )
  }

  // Read the installed app's icon once. Chrome may not be installed during setup.
  private static let chromeIcon = NSWorkspace.shared.urlForApplication(
    withBundleIdentifier: "com.google.Chrome"
  ).map { NSWorkspace.shared.icon(forFile: $0.path) }

  private var overview: some View {
    let (title, detail, status) = summary
    let line = Capsule().fill(status.color.opacity(0.42)).frame(width: 28, height: 2)
    return VStack(spacing: 9) {
      HStack(spacing: 5) {
        Image(nsImage: NSApplication.shared.applicationIconImage)
          .resizable().frame(width: 64, height: 64)
        line
        Image(systemName: status.rawValue)
          .font(.system(size: 21, weight: .medium))
          .foregroundStyle(status.color)
        line
        if let icon = Self.chromeIcon {
          Image(nsImage: icon).resizable().frame(width: 64, height: 64)
        } else {
          Image(systemName: "globe").font(.system(size: 44))
            .foregroundStyle(.secondary).frame(width: 64, height: 64)
        }
      }
      .accessibilityHidden(true)
      VStack(spacing: 5) {
        Text(title).font(.title.weight(.semibold)).accessibilityAddTraits(.isHeader)
        if !detail.isEmpty {
          Text(detail).foregroundStyle(.secondary).lineSpacing(2)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
    }
    .multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.bottom, 4)
  }

  private struct RowLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
      HStack(spacing: 8) {
        configuration.icon.frame(width: 18).foregroundStyle(Color.accentColor)
        configuration.title
      }
      .font(.body)
    }
  }

  private func group<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
    VStack(alignment: .leading, spacing: 10, content: content)
      .labelStyle(RowLabelStyle())
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 14).padding(.vertical, 12)
      .background(.quaternary.opacity(0.4), in: RoundedRectangle(cornerRadius: 14))
      .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.quaternary))
  }

  private var extensionRow: some View {
    VStack(spacing: 10) {
      HStack {
        Button {
          withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.16)) {
            showsRegistration.toggle()
          }
        } label: {
          HStack(spacing: 6) {
            Label(text("Chrome 扩展", "Chrome Extension"), systemImage: "puzzlepiece.extension")
            Image(systemName: "chevron.right")
              .font(.caption.weight(.semibold))
              .foregroundStyle(.secondary)
              .rotationEffect(.degrees(showsRegistration ? 90 : 0))
          }.frame(maxWidth: .infinity, minHeight: 22, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(showsRegistration ? text("已展开", "Expanded") : text("已折叠", "Collapsed"))
        exportButton
      }
      if showsRegistration {
        VStack(alignment: .leading, spacing: 8) {
          Text(registered).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
            .accessibilityLabel(text("已登记的扩展 ID", "Registered extension ID"))
            .accessibilityValue(registered)
          if online {
            Text(disconnectHint).font(.callout).foregroundStyle(.secondary)
              .fixedSize(horizontal: false, vertical: true)
          }
          Button(text("更换扩展…", "Change Extension…")) {
            replacing = true
            draft = ""
            message = ""
            suggestExport()
          }.disabled(!canEdit)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 26)
      }
    }
  }

  private var exportButton: some View {
    Button(text("导出扩展…", "Export Extension…")) { chooseFolder(export: true) }
  }

  private var enrollmentActions: some View {
    HStack {
      exportButton
      Spacer()
      if replacing {
        Button(text("取消", "Cancel")) { cancelChange() }.keyboardShortcut(.cancelAction)
      }
      Button(
        installed ? text("确认更换…", "Change Extension…") : text("登记扩展", "Register Extension")
      ) {
        if installed {
          prompt = .change(registered, candidate)
        } else {
          run(.install(candidate))
        }
      }.buttonStyle(.borderedProminent)
        .disabled(!canEdit || !Installation.valid(candidate) || candidate == registered)
    }
  }

  private var enrollment: some View {
    group {
      if replacing {
        Text(text("原扩展 ID", "Previous extension ID")).foregroundStyle(.secondary)
        Text(registered).font(.system(.body, design: .monospaced)).textSelection(.enabled)
        Divider()
      }
      HStack {
        Text(
          replacing
            ? text("新扩展 ID", "New extension ID") : text("Chrome 扩展 ID", "Chrome extension ID"))
        Spacer()
        Button(text("选择扩展文件夹…", "Choose Extension Folder…")) { chooseFolder(export: false) }
          .controlSize(.small)
      }
      TextField(text("粘贴扩展弹窗中的 32 位 ID", "Paste the 32-character ID from Chrome"), text: $draft)
        .textFieldStyle(.roundedBorder).font(.system(.body, design: .monospaced))
        .onChange(of: draft) { _ in message = "" }
      Group {
        if !candidate.isEmpty && !Installation.valid(candidate) {
          Text(text("扩展 ID 由 32 个 a 到 p 的小写字母组成。", "Use 32 lowercase letters from a to p."))
            .foregroundStyle(.orange)
        } else if !candidate.isEmpty && candidate == registered {
          Text(
            text("已登记这个 ID。可到「设置」更新本机程序。", "This ID is registered. Update the bridge in Settings."))
        } else {
          Text(
            text(
              "请核对 ID 与 Chrome 中的一致。仅登记你信任的 Tabnip 扩展。",
              "Check the ID in Chrome. Only register a trusted copy of Tabnip."))
        }
      }.font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      Divider()
      enrollmentActions
    }
    .disabled(current == nil)
  }

  @ViewBuilder private func session(_ state: ConnectionState, _ profile: String) -> some View {
    HStack {
      Label(text("Chrome 配置", "Chrome profile"), systemImage: "person.crop.circle")
      Spacer()
      if state.profiles.count > 1 {
        Picker(
          "",
          selection: Binding(
            get: { profile },
            set: { next in
              run(.inspect, selecting: next)
            })
        ) {
          ForEach(state.profiles, id: \.self) { Text($0).tag($0) }
        }.labelsHidden().fixedSize().accessibilityLabel(text("选择配置", "Select profile"))
      } else {
        Text(profile).font(.system(.callout, design: .monospaced))
          .foregroundStyle(.secondary).textSelection(.enabled)
      }
    }.frame(minHeight: 22)
    if connected && !state.returns.isEmpty {
      Divider()
      returnRows(state.returns, profile)
    }
  }

  @ViewBuilder private func returnRows(_ tasks: [TaskStatus], _ profile: String) -> some View {
    // Keep the window controls in reach without cutting through the last visible row.
    let visibleRows = 4
    let rowHeight: CGFloat = 30
    let rows = LazyVStack(spacing: 0) {
      ForEach(tasks, id: \.task) { task in
        HStack {
          Label(task.task, systemImage: "arrow.uturn.left.circle").monospaced()
          Spacer()
          Button(text("确认交还", "Confirm Return")) { run(.confirmReturn(profile, task)) }
            .controlSize(.small)
        }
        .frame(minHeight: rowHeight)
      }
    }
    if tasks.count > visibleRows {
      ScrollView { rows.padding(.trailing, 12) }
        .frame(height: rowHeight * CGFloat(visibleRows))
        .id(profile)
    } else {
      rows
    }
  }

  private var disconnectHint: String {
    text(
      "更换或更新前，请先结束任务，在所有 Chrome 配置中断开连接。",
      "Before changing or updating, finish tasks and disconnect all Chrome profiles.")
  }

  @ViewBuilder private var settings: some View {
    group {
      Toggle(isOn: $delegate.icons.dock) {
        Label(text("在程序坞中显示", "Show in Dock"), systemImage: "dock.rectangle")
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      Divider()
      Toggle(isOn: $delegate.icons.menuBar) {
        Label(text("在菜单栏中显示", "Show in menu bar"), systemImage: "menubar.rectangle")
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      if !delegate.icons.dock && !delegate.icons.menuBar {
        Text(text("可从「应用程序」重新打开 Tabnip。", "Reopen Tabnip from Applications."))
          .font(.callout).foregroundStyle(.secondary)
      }
      Divider()
      HStack {
        Label(text("连接状态刷新", "Refresh connection status"), systemImage: "arrow.clockwise")
        Spacer()
        Picker(text("刷新间隔", "Refresh interval"), selection: $refresh) {
          ForEach(ConnectionRefresh.allCases, id: \.self) { interval in
            Text(text("\(interval.rawValue) 秒", "\(interval.rawValue) s")).tag(interval)
          }
        }.labelsHidden().fixedSize()
      }
    }.toggleStyle(.switch).controlSize(.small)
    group {
      HStack {
        Label(text("本机程序", "Local bridge"), systemImage: "desktopcomputer")
        Text(version).foregroundStyle(.secondary)
        Spacer()
        if installed {
          Button(text("更新本机程序", "Update Bridge")) { run(.install(registered)) }.disabled(!canEdit)
        } else {
          Button(text("前往连接", "Go to Connection")) { tab = .connection }
        }
      }
      if installed {
        if online {
          Text(disconnectHint).foregroundStyle(.secondary).font(.callout).fixedSize(
            horizontal: false, vertical: true)
        }
        HStack {
          Text(
            registration?.linked == true
              ? "~/.local/bin/tabnip" : "~/Library/Application Support/Tabnip/tabnip"
          )
          .font(.system(.callout, design: .monospaced)).textSelection(.enabled).foregroundStyle(
            .secondary)
          Spacer()
          Button {
            let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
              "Library/Application Support/Tabnip/tabnip")
            NSWorkspace.shared.activateFileViewerSelecting([url])
          } label: {
            Image(systemName: "folder")
          }
          .help(text("在访达中显示", "Reveal in Finder")).accessibilityLabel(
            text("显示本机程序", "Show local bridge"))
        }
        Divider()
        DisclosureGroup(text("重置配对", "Reset Pairing"), isExpanded: $resetting) {
          VStack(alignment: .leading, spacing: 8) {
            Text(
              text(
                "仅在配对不匹配时使用。先断开对应配置，再粘贴扩展显示的配置 ID。",
                "For a pairing mismatch, disconnect that profile and paste its ID from Chrome.")
            )
            .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
              TextField(text("12 位配置 ID", "12-character profile ID"), text: $profileToReset)
                .textFieldStyle(.roundedBorder)
              Button(text("重置配对…", "Reset Pairing…")) { prompt = .reset(profileToReset) }
                .disabled(
                  !Installation.validProfile(profileToReset)
                    || current?.profiles.contains(profileToReset) == true)
            }
          }.padding(.top, 6)
        }
        Divider()
        Button(text("卸载 Tabnip…", "Uninstall Tabnip…"), role: .destructive) { prompt = .remove }
          .buttonStyle(.borderless).disabled(!canEdit)
      }
    }
  }

  private func confirmation(_ action: Prompt) -> Alert {
    let cancel = Alert.Button.cancel(Text(text("取消", "Cancel")))
    switch action {
    case .change(let old, let id):
      return Alert(
        title: Text(text("更换已登记的扩展？", "Change the registered extension?")),
        message: Text(
          text(
            "原 ID\n\(old)\n\n新 ID\n\(id)\n\n仅新扩展能连接。旧配对会保留，设置与历史不会转移。首次连接需重新配对。",
            "Previous ID\n\(old)\n\nNew ID\n\(id)\n\nOnly the new extension can connect. Old pairings are kept. Chrome settings and history stay with the old extension. Pair on first use."
          )),
        primaryButton: .default(Text(text("更换扩展", "Change Extension"))) { run(.change(old, id)) },
        secondaryButton: cancel)
    case .reset(let id):
      return Alert(
        title: Text(text("重置配对？", "Reset pairing?")),
        message: Text(
          text(
            "移除配置 \(id) 的本机配对和任务凭据。再次连接时需要重新配对。",
            "Remove local pairing and task credentials for \(id). You’ll need to pair again.")),
        primaryButton: .destructive(Text(text("重置配对", "Reset Pairing"))) { run(.reset(id)) },
        secondaryButton: cancel)
    case .remove:
      return Alert(
        title: Text(text("卸载 Tabnip？", "Uninstall Tabnip?")),
        message: Text(
          text(
            "移除本机程序、命令行链接和本机配对，将安装的应用移到废纸篓。在 Chrome 中单独移除扩展和本地记录。",
            "Remove the bridge, managed link and local pairings. Move the installed app to the Trash. Remove the extension and local records separately in Chrome."
          )),
        primaryButton: .destructive(Text(text("卸载", "Uninstall"))) { run(.uninstall) },
        secondaryButton: cancel)
    }
  }

  private func cancelChange() {
    draft = ""
    message = ""
    replacing = false
  }

  private func updateVisibility() {
    windowVisible = NSApp.windows.contains {
      $0.canBecomeMain && $0.isVisible && !$0.isMiniaturized && $0.occlusionState.contains(.visible)
    }
  }

  private func apply(_ state: ConnectionState) {
    if !inspectionError.isEmpty { inspectionError = "" }
    guard state != current else { return }
    let changedProfile = current?.profile != state.profile
    if current != nil && registered != (state.registration.extensionId ?? "") { cancelChange() }
    if changedProfile || pairing != state.needsPairing { message = "" }
    current = state
  }

  private func inspectionFailed(_ error: Error) {
    inspectionError = explanation(error)
    current = nil
  }

  // A manual action always wins over an earlier, slower background check.
  private func inspectQuietly() async {
    guard !pending, prompt == nil else { return }
    let revision = actionRevision
    func canApply() -> Bool {
      !Task.isCancelled && revision == actionRevision && prompt == nil
    }
    do {
      let state = try await service.perform(.inspect, selecting: current?.profile)
      guard canApply() else { return }
      let firstRead = current == nil
      apply(state)
      if firstRead && !installed && draft.isEmpty { suggestExport() }
    } catch {
      if canApply() { inspectionFailed(error) }
    }
  }

  private func run(_ action: Maintenance.Action, selecting choice: String? = nil) {
    guard !pending else { return }
    actionRevision &+= 1
    pending = true
    let selected = choice ?? current?.profile
    Task {
      defer { pending = false }
      do {
        let newState = try await service.perform(action, selecting: selected)
        apply(newState)
        failed = false
        message = ""
        switch action {
        case .inspect:
          if !installed && draft.isEmpty { suggestExport() }
        case .change, .install:
          cancelChange()
          message =
            tab == .settings
            ? text("本机程序已更新。", "Bridge updated.") : text("扩展已登记。", "Extension registered.")
        case .confirmReturn:
          message = text("已确认交还。", "Return confirmed.")
        case .reset:
          profileToReset = ""
          resetting = false
          message = text("请在 Chrome 中重新连接并配对。", "Reconnect and pair in Chrome.")
        case .uninstall:
          IconPreferences.remove()
          if (try? Maintenance.trashInstalledApp(original)) == true {
            NSApp.terminate(nil)
          } else {
            message = text(
              "本机程序已卸载。请将 Tabnip 移到废纸篓，并在 Chrome 移除扩展。",
              "Bridge removed. Move Tabnip to the Trash and remove the extension in Chrome.")
          }
        }
      } catch {
        if case .inspect = action {
          inspectionFailed(error)
          return
        }
        failed = true
        message = explanation(error)
      }
    }
  }

  private func explanation(_ error: Error) -> String {
    if case MaintenanceError.failed(let code) = error {
      switch code {
      case "busy":
        return text(
          "本机程序正在使用。请先断开相关连接，再刷新。",
          "The bridge is busy. Disconnect the relevant profiles and refresh.")
      case "registration":
        return text(
          "现有登记已变化或不属于 Tabnip。未覆盖，请刷新核对。",
          "Registration changed or belongs to another program. Nothing was overwritten. Refresh to check."
        )
      case "offline", "socket", "profile":
        return text(
          "连接已失效。请在 Chrome 重新连接，再刷新状态。", "Reconnect in Chrome, then refresh the connection.")
      case "stale", "task", "wait_busy", "timeout":
        return text("任务状态已变化，请刷新后查看。", "Task state changed. Refresh to check.")
      case "extension_id": return text("请核对扩展 ID。", "Check the extension ID.")
      default: break
      }
    }
    return text(
      "操作未完成。请检查本机程序和文件夹权限后刷新。", "Check the local bridge and folder permissions, then refresh.")
  }

  private var bundled: URL? { Bundle.main.resourceURL?.appendingPathComponent("extension") }

  private func suggestExport() {
    let folder = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
      "Applications/Tabnip-extension")
    if let bundled, let id = try? Installation.suggestedID(folder: folder, bundle: bundled),
      id != registered
    {
      draft = id
    }
  }

  private func chooseFolder(export: Bool) {
    guard let bundled else { return }
    let dialog = NSOpenPanel()
    dialog.canChooseFiles = false
    dialog.canChooseDirectories = true
    dialog.canCreateDirectories = export
    dialog.allowsMultipleSelection = false
    dialog.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
      "Applications")
    dialog.prompt = export ? text("导出到此处", "Export here") : text("选择文件夹", "Choose folder")
    dialog.message =
      export
      ? text(
        "将新建 Tabnip-extension 文件夹。请保留它，以免扩展 ID 改变。",
        "Creates a new Tabnip-extension folder. Keep its location to preserve the ID.")
      : text("选择 Chrome 已加载的同版 Tabnip 扩展目录。", "Choose the matching Tabnip folder loaded in Chrome.")
    guard dialog.runModal() == .OK, let location = dialog.url else { return }
    let target =
      export ? location.appendingPathComponent("Tabnip-extension", isDirectory: true) : location
    do {
      if export {
        try FileManager.default.copyItem(at: bundled, to: target)
        NSWorkspace.shared.activateFileViewerSelecting([target])
      }
      let id = try Installation.suggestedID(folder: target, bundle: bundled)
      if !installed || replacing { draft = id }
      failed = false
      message =
        export
        ? text("请在 Chrome 加载新文件夹，再核对 ID。", "Load the folder in Chrome, then check the ID.") : ""
    } catch {
      failed = true
      message =
        export
        ? text(
          "无法新建扩展目录，请选择可写且没有同名文件夹的位置。",
          "Choose a writable location without an existing Tabnip-extension folder.")
        : text(
          "未找到同版扩展。请改为粘贴 Chrome 弹窗中的 ID。",
          "No matching extension found. Paste the ID from Chrome instead.")
    }
  }
}
