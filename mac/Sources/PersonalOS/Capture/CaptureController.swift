import AppKit
import SwiftUI

/// Quick capture from anywhere (⌥ Space by default): a Spotlight-style field that parses as you
/// type, exactly like the web palette's New task mode (the server runs the same parser,
/// src/lib/parse.ts), and adds the task on Return without switching apps.
@MainActor
final class CaptureController {
    private let store: LiveStore
    private let coach: Coach
    private var panel: CapturePanel?

    init(store: LiveStore, coach: Coach) {
        self.store = store
        self.coach = coach
    }

    var isVisible: Bool { panel?.isVisible ?? false }

    func toggle(prefill: String? = nil) {
        if isVisible { close() } else { show(prefill: prefill) }
    }

    func show(prefill: String? = nil) {
        close()
        let panel = CapturePanel()
        let view = CaptureView(
            initialText: prefill ?? "",
            preview: { [store] text in try? await store.capture(text, dryRun: true) },
            submit: { [store] text in try await store.capture(text, dryRun: false) },
            onAdded: { [weak self] result in
                self?.close()
                self?.coach.captured(result)
            },
            onCancel: { [weak self] in self?.close() }
        )
        panel.contentView = NSHostingView(rootView: view)
        panel.onCancel = { [weak self] in self?.close() }
        let size = CGSize(width: 640, height: 150)
        let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
        if let frame = screen?.visibleFrame {
            panel.setFrame(CGRect(x: frame.midX - size.width / 2, y: frame.maxY - frame.height * 0.22 - size.height, width: size.width, height: size.height), display: true)
        }
        panel.makeKeyAndOrderFront(nil)
        self.panel = panel
    }

    func close() {
        panel?.onCancel = nil
        panel?.orderOut(nil)
        panel = nil
    }
}

final class CapturePanel: NSPanel {
    var onCancel: (() -> Void)?

    init() {
        super.init(
            contentRect: CGRect(x: 0, y: 0, width: 640, height: 150),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        standardWindowButton(.closeButton)?.isHidden = true
        standardWindowButton(.miniaturizeButton)?.isHidden = true
        standardWindowButton(.zoomButton)?.isHidden = true
        isFloatingPanel = true
        level = .floating
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        isMovableByWindowBackground = true
        backgroundColor = .clear
        isOpaque = false
        hasShadow = true
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        becomesKeyOnlyIfNeeded = false
    }

    override var canBecomeKey: Bool { true }

    override func cancelOperation(_ sender: Any?) { onCancel?() }

    /// Clicking elsewhere puts it away, like Spotlight.
    override func resignKey() {
        super.resignKey()
        onCancel?()
    }
}

private struct CaptureView: View {
    let initialText: String
    let preview: (String) async -> CaptureResult?
    let submit: (String) async throws -> CaptureResult
    let onAdded: (CaptureResult) -> Void
    let onCancel: () -> Void

    @State private var text = ""
    @State private var parsed: CaptureResult?
    @State private var error: String?
    @State private var busy = false
    @State private var previewTask: Task<Void, Never>?
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 16))
                    .foregroundStyle(.secondary)
                TextField("New task. Try \u{201C}Email TA tomorrow 15m #CSC263\u{201D}", text: $text)
                    .textFieldStyle(.plain)
                    .font(.system(size: 20))
                    .focused($focused)
                    .onSubmit(add)
                    .disabled(busy)
                if busy { ProgressView().controlSize(.small) }
            }
            .padding(.horizontal, 18)
            .frame(height: 60)

            Divider().opacity(0.6)

            Group {
                if let error {
                    Label(error, systemImage: "exclamationmark.circle")
                        .foregroundStyle(Theme.bad)
                } else if let parsed, !parsed.labels.isEmpty {
                    HStack(spacing: 16) {
                        ForEach(Array(parsed.labels.enumerated()), id: \.offset) { _, label in
                            Text(label)
                        }
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(.secondary)
                } else {
                    Text("Dates, !deadlines, 25m, #project or #course, p1–p5 and @energy are read as you type.")
                        .foregroundStyle(.tertiary)
                }
            }
            .font(.system(size: 12))
            .lineLimit(1)
            .padding(.horizontal, 18)
            .frame(height: 34)

            Divider().opacity(0.6)

            HStack(spacing: 16) {
                KeyHint(key: "↵", label: "Add task")
                KeyHint(key: "esc", label: "Close")
                Spacer()
                Text("Personal OS")
                    .foregroundStyle(.tertiary)
            }
            .font(.system(size: 12))
            .padding(.horizontal, 18)
            .frame(height: 36)
        }
        .frame(width: 640)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.primary.opacity(0.08)))
        .onAppear {
            text = initialText
            focused = true
        }
        .onChange(of: text) { _, value in schedulePreview(value) }
        .onExitCommand(perform: onCancel)
    }

    private func schedulePreview(_ value: String) {
        error = nil
        previewTask?.cancel()
        guard !value.trimmingCharacters(in: .whitespaces).isEmpty else {
            parsed = nil
            return
        }
        previewTask = Task {
            try? await Task.sleep(for: .milliseconds(180))
            guard !Task.isCancelled else { return }
            let result = await preview(value)
            guard !Task.isCancelled else { return }
            parsed = result
        }
    }

    private func add() {
        let value = text.trimmingCharacters(in: .whitespaces)
        guard !value.isEmpty, !busy else { return }
        busy = true
        Task {
            do {
                let result = try await submit(value)
                busy = false
                onAdded(result)
            } catch {
                busy = false
                self.error = "Couldn't add the task. " + ((error as? LocalizedError)?.errorDescription ?? "Try again.")
                focused = true
            }
        }
    }
}

struct KeyHint: View {
    let key: String
    let label: String

    var body: some View {
        HStack(spacing: 6) {
            Text(key)
                .font(.system(size: 11, weight: .medium))
                .padding(.horizontal, 5)
                .frame(minWidth: 20, minHeight: 18)
                .background(RoundedRectangle(cornerRadius: 4).fill(Color.primary.opacity(0.08)))
            Text(label)
        }
        .foregroundStyle(.secondary)
    }
}
