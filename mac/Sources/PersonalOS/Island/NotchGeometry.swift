import AppKit

/// Where the island lives: the hardware notch of the built-in display when there is one, otherwise
/// a notch-sized spot at the top center of the main display (a "virtual notch", hidden while idle).
struct NotchGeometry: Equatable {
    /// The screen's frame in global coordinates.
    var screenFrame: CGRect
    var hasNotch: Bool
    /// The notch's size in points; a virtual one on screens without a notch.
    var notch: CGSize

    static let virtualNotch = CGSize(width: 190, height: 32)

    init(screenFrame: CGRect, hasNotch: Bool, notch: CGSize) {
        self.screenFrame = screenFrame
        self.hasNotch = hasNotch
        self.notch = notch
    }

    init(screen: NSScreen) {
        let frame = screen.frame
        let top = screen.safeAreaInsets.top
        if top > 0, let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea {
            let width = frame.width - left.width - right.width
            self.init(screenFrame: frame, hasNotch: true, notch: CGSize(width: max(120, width), height: top))
        } else {
            let menuBar = max(24, frame.maxY - screen.visibleFrame.maxY)
            self.init(screenFrame: frame, hasNotch: false, notch: CGSize(width: Self.virtualNotch.width, height: min(menuBar, 37)))
        }
    }

    /// The display with a notch if one is connected, else the main display.
    static func preferredScreen() -> NSScreen? {
        NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.main ?? NSScreen.screens.first
    }

    /// The island's rectangle in global screen coordinates for a given size: centered, hanging
    /// from the top edge.
    func islandRect(size: CGSize) -> CGRect {
        CGRect(x: screenFrame.midX - size.width / 2, y: screenFrame.maxY - size.height, width: size.width, height: size.height)
    }
}

/// Sizes for each presentation. Ears sit beside the notch; expanded and alert content starts below
/// the notch line, since the hardware covers the top center.
enum IslandMetrics {
    static let ear: CGFloat = 76
    static let canvas = CGSize(width: 560, height: 260)

    /// `measured` holds the content heights the view reported (below the notch row), keyed by
    /// `IslandPresentation.contentKey`; until one arrives an estimate stands in.
    static func size(for presentation: IslandPresentation, geometry: NotchGeometry, measured: [String: CGFloat] = [:]) -> CGSize {
        let notch = geometry.notch
        let fitted = measured[presentation.contentKey].map { min(canvas.height - 24, notch.height + $0) }
        switch presentation {
        case .idle:
            return notch
        case .compact:
            return CGSize(width: notch.width + ear * 2, height: notch.height)
        case .expanded:
            return CGSize(width: max(notch.width + ear * 2, 440), height: fitted ?? notch.height + 150)
        case .alert(let alert):
            let width: CGFloat = alert.hasActions ? 440 : 380
            let body: CGFloat
            switch alert.kind {
            case .morning, .wrapUp: body = 132
            case .timeUp, .drift, .idle, .focusEnded, .breakOver, .event: body = 96
            case .captured: body = 84
            default: body = 72
            }
            return CGSize(width: max(notch.width + ear * 2, width), height: fitted ?? notch.height + body)
        }
    }

    /// Corner radii: the top corners flare out into the bezel like the notch's own; the bottom
    /// ones round more as the island grows.
    static func radii(for presentation: IslandPresentation, geometry: NotchGeometry) -> (top: CGFloat, bottom: CGFloat) {
        switch presentation {
        case .idle: return (6, geometry.hasNotch ? 10 : 14)
        case .compact: return (6, 14)
        case .expanded, .alert: return (14, 26)
        }
    }
}
