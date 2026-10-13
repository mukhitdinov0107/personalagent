import AppKit
import SwiftUI

/// The brand mark of docs/DESIGN.md §2.10: a ring with a line through its center, the Now line.
/// In the menu bar it's a template image, so macOS tints it; while focusing, the ring fills with the
/// session's progress.
enum Mark {
    static func menuBarImage(progress: Double? = nil) -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: false) { rect in
            let center = CGPoint(x: rect.midX, y: rect.midY)
            let radius: CGFloat = 6.25
            let ring = NSBezierPath()
            ring.appendArc(withCenter: center, radius: radius, startAngle: 0, endAngle: 360)
            ring.lineWidth = 1.6
            NSColor.black.withAlphaComponent(progress == nil ? 1 : 0.35).setStroke()
            ring.stroke()
            if let progress, progress > 0 {
                let arc = NSBezierPath()
                arc.appendArc(withCenter: center, radius: radius, startAngle: 90, endAngle: 90 - 360 * CGFloat(min(1, progress)), clockwise: true)
                arc.lineWidth = 1.9
                arc.lineCapStyle = .round
                NSColor.black.setStroke()
                arc.stroke()
            }
            let bar = NSBezierPath(roundedRect: CGRect(x: center.x - 7.5, y: center.y - 1, width: 15, height: 2), xRadius: 1, yRadius: 1)
            NSColor.black.setFill()
            bar.fill()
            return true
        }
        image.isTemplate = true
        return image
    }
}

/// The mark in color, for in-app headers: ring in fg-2, the Now line in accent.
struct MarkView: View {
    var size: CGFloat = 28

    var body: some View {
        ZStack {
            Circle().fill(Color(hex: 0x141413))
            Circle().stroke(Color(hex: 0xB4B3AD), lineWidth: size * 2 / 32).padding(size * 7 / 32)
            RoundedRectangle(cornerRadius: size * 1.25 / 32)
                .fill(Color(hex: 0x5CA4F5))
                .frame(width: size * 20 / 32, height: size * 2.5 / 32)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
