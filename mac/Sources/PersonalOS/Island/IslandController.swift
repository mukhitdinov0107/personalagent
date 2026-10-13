import AppKit
import Observation
import SwiftUI

/// The island's window: a transparent, click-through panel over the notch, a level above the menu
/// bar, on every Space and beside full-screen apps. It takes the pointer only while the pointer is
/// over the island's current shape, so the menu bar around it keeps working.
@MainActor
final class IslandController {
    private let director: IslandDirector
    private let store: LiveStore
    private let coach: Coach
    private let layout = IslandLayout()
    private var panel: IslandPanel?
    private var monitors: [Any] = []
    private var hoverTask: Task<Void, Never>?
    private var hitRect: CGRect = .zero
    private var pointerInside = false

    init(director: IslandDirector, store: LiveStore, coach: Coach) {
        self.director = director
        self.store = store
        self.coach = coach
    }

    func install() {
        guard panel == nil else { return }
        let panel = IslandPanel()
        let root = IslandRootView()
            .environment(director)
            .environment(store)
            .environment(coach)
            .environment(layout)
        let host = FirstMouseHostingView(rootView: root)
        host.sizingOptions = []
        panel.contentView = host
        self.panel = panel
        reposition()
        panel.orderFrontRegardless()

        let moved: (NSEvent) -> Void = { [weak self] _ in self?.pointerMoved() }
        if let global = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged], handler: moved) {
            monitors.append(global)
        }
        if let local = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged], handler: { event in
            moved(event)
            return event
        }) {
            monitors.append(local)
        }
        // A click anywhere else closes an island held open.
        if let clicks = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown], handler: { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.director.pinned, !self.pointerInside else { return }
                self.director.pinned = false
            }
        }) {
            monitors.append(clicks)
        }

        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reposition() }
        }
        trackPresentation()
    }

    func setVisible(_ visible: Bool) {
        if visible { panel?.orderFrontRegardless() } else { panel?.orderOut(nil) }
    }

    /// Follows the presentation so the click-through region always matches what's drawn.
    private func trackPresentation() {
        withObservationTracking {
            let size = IslandMetrics.size(for: director.presentation, geometry: layout.geometry, measured: layout.measured)
            hitRect = layout.geometry.islandRect(size: size)
        } onChange: { [weak self] in
            Task { @MainActor in self?.trackPresentation() }
        }
    }

    private func reposition() {
        guard let panel, let screen = NotchGeometry.preferredScreen() else { return }
        layout.geometry = NotchGeometry(screen: screen)
        let canvas = IslandMetrics.canvas
        let frame = CGRect(
            x: screen.frame.midX - canvas.width / 2,
            y: screen.frame.maxY - canvas.height,
            width: canvas.width,
            height: canvas.height
        )
        panel.setFrame(frame, display: true)
    }

    private func pointerMoved() {
        let point = NSEvent.mouseLocation
        // A few points of slack at the sides, none past the top edge (that's another screen).
        let inside = hitRect.insetBy(dx: -4, dy: 0).contains(point) || (pointerInside && hitRect.insetBy(dx: -12, dy: -12).contains(point))
        guard inside != pointerInside else { return }
        pointerInside = inside
        panel?.ignoresMouseEvents = !inside
        hoverTask?.cancel()
        // Dwell before opening, so a trip to the menu bar doesn't pop the island; linger before closing.
        let delay: Duration = inside ? .milliseconds(layout.geometry.hasNotch ? 120 : 260) : .milliseconds(320)
        hoverTask = Task { [weak self] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled, let self else { return }
            if self.director.hovering != inside {
                self.director.hovering = inside
                if inside, Prefs.bool(.islandHaptics), self.director.alert == nil, Prefs.bool(.islandHoverGlance) {
                    NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
                }
            }
        }
    }
}

/// The geometry the view lays out against, shared with the controller.
@MainActor @Observable
final class IslandLayout {
    var geometry = NotchGeometry(screenFrame: .zero, hasNotch: false, notch: NotchGeometry.virtualNotch)
    /// Content heights the view measured, by presentation key, so the shape fits what it holds.
    var measured: [String: CGFloat] = [:]

    func record(_ key: String, height: CGFloat) {
        guard height > 0, abs((measured[key] ?? 0) - height) > 0.5 else { return }
        // Only the expanded view and the moment on screen matter; older moments are dropped.
        measured = measured.filter { $0.key == "expanded" } .merging([key: height]) { _, new in new }
    }
}

final class IslandPanel: NSPanel {
    init() {
        super.init(
            contentRect: CGRect(origin: .zero, size: IslandMetrics.canvas),
            styleMask: [.borderless, .nonactivatingPanel, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        isFloatingPanel = true
        level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
        collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        isMovable = false
        hidesOnDeactivate = false
        ignoresMouseEvents = true
        isReleasedWhenClosed = false
        acceptsMouseMovedEvents = true
        animationBehavior = .none
    }

    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

/// Buttons answer the first click, even though the panel never activates the app.
final class FirstMouseHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
