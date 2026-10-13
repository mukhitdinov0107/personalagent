// Draws the app icon: the brand mark (docs/DESIGN.md §2.10, a ring with the blue Now line) on the
// macOS icon grid, a 824-point rounded square inside the 1024 canvas. Run by build.sh:
//   swift Scripts/make-icon.swift <out.png>
import AppKit

let out = CommandLine.arguments.dropFirst().first ?? "icon_1024.png"
let size = 1024
guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
                                 samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                 bytesPerRow: 0, bitsPerPixel: 0) else { exit(1) }
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

func color(_ hex: UInt32, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
}

let body = NSRect(x: 100, y: 100, width: 824, height: 824)
let squircle = NSBezierPath(roundedRect: body, xRadius: 185, yRadius: 185)

// A soft drop shadow, as system icons have.
NSGraphicsContext.saveGraphicsState()
let shadow = NSShadow()
shadow.shadowColor = NSColor.black.withAlphaComponent(0.35)
shadow.shadowBlurRadius = 24
shadow.shadowOffset = NSSize(width: 0, height: -10)
shadow.set()
color(0x141413).setFill()
squircle.fill()
NSGraphicsContext.restoreGraphicsState()

// A faint top-down sheen keeps the black from reading flat.
NSGradient(colors: [color(0x2A2A28), color(0x141413)])?.draw(in: squircle, angle: -90)
color(0xFFFFFF, 0.06).setStroke()
squircle.lineWidth = 3
squircle.stroke()

let center = NSPoint(x: 512, y: 512)
let ring = NSBezierPath()
ring.appendArc(withCenter: center, radius: 235, startAngle: 0, endAngle: 360)
ring.lineWidth = 52
color(0xB4B3AD).setStroke()
ring.stroke()

let line = NSBezierPath(roundedRect: NSRect(x: 512 - 330, y: 512 - 33, width: 660, height: 66), xRadius: 33, yRadius: 33)
color(0x5CA4F5).setFill()
line.fill()

NSGraphicsContext.restoreGraphicsState()
guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: out))
