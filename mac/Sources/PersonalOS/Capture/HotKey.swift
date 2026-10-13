import Carbon.HIToolbox
import Foundation

/// The global shortcuts the app can register. Carbon's hot keys need no Accessibility permission,
/// unlike a global key monitor, which is why the app uses them.
enum HotKeyPreset: String, CaseIterable, Identifiable {
    case optionSpace, optionShiftSpace, controlOptionSpace, controlShiftSpace, commandShiftSpace, off

    var id: String { rawValue }

    var label: String {
        switch self {
        case .optionSpace: return "⌥ Space"
        case .optionShiftSpace: return "⌥⇧ Space"
        case .controlOptionSpace: return "⌃⌥ Space"
        case .controlShiftSpace: return "⌃⇧ Space"
        case .commandShiftSpace: return "⌘⇧ Space"
        case .off: return "Off"
        }
    }

    var keyCode: UInt32 { UInt32(kVK_Space) }

    var modifiers: UInt32? {
        switch self {
        case .optionSpace: return UInt32(optionKey)
        case .optionShiftSpace: return UInt32(optionKey | shiftKey)
        case .controlOptionSpace: return UInt32(controlKey | optionKey)
        case .controlShiftSpace: return UInt32(controlKey | shiftKey)
        case .commandShiftSpace: return UInt32(cmdKey | shiftKey)
        case .off: return nil
        }
    }
}

/// Registers Carbon hot keys and calls back on the main thread.
@MainActor
final class HotKeyCenter {
    static let shared = HotKeyCenter()

    private var handlers: [UInt32: () -> Void] = [:]
    private var refs: [UInt32: EventHotKeyRef] = [:]
    private var installed = false

    func register(id: UInt32, preset: HotKeyPreset, action: @escaping () -> Void) {
        unregister(id: id)
        guard let modifiers = preset.modifiers else { return }
        installHandler()
        var ref: EventHotKeyRef?
        let hotKeyID = EventHotKeyID(signature: OSType(0x504F_5321), id: id) // "POS!"
        let status = RegisterEventHotKey(preset.keyCode, modifiers, hotKeyID, GetApplicationEventTarget(), 0, &ref)
        guard status == noErr, let ref else { return }
        refs[id] = ref
        handlers[id] = action
    }

    func unregister(id: UInt32) {
        if let ref = refs.removeValue(forKey: id) { UnregisterEventHotKey(ref) }
        handlers[id] = nil
    }

    fileprivate func fire(_ id: UInt32) {
        handlers[id]?()
    }

    private func installHandler() {
        guard !installed else { return }
        installed = true
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            var hotKeyID = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                              MemoryLayout<EventHotKeyID>.size, nil, &hotKeyID)
            let id = hotKeyID.id
            DispatchQueue.main.async {
                MainActor.assumeIsolated { HotKeyCenter.shared.fire(id) }
            }
            return noErr
        }, 1, &spec, nil, nil)
    }
}
