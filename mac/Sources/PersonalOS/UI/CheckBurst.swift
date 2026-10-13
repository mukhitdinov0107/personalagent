import SwiftUI

/// A check that draws itself inside a filling circle, with a short burst of dots: the completion
/// moment of §2.9 (circle, fill, check), scaled up for the island.
struct CheckBurst: View {
    var color: Color
    var size: CGFloat = 34
    @State private var drawn = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if !reduceMotion { Burst(color: color, fired: drawn).frame(width: size * 2, height: size * 2) }
            Circle()
                .fill(color.opacity(drawn ? 1 : 0.0))
                .overlay(Circle().stroke(color, lineWidth: 2))
                .scaleEffect(drawn || reduceMotion ? 1 : 0.9)
                .frame(width: size, height: size)
            CheckShape()
                .trim(from: 0, to: drawn ? 1 : 0)
                .stroke(Color.black, style: StrokeStyle(lineWidth: size * 0.1, lineCap: .round, lineJoin: .round))
                .frame(width: size * 0.48, height: size * 0.36)
        }
        .frame(width: size, height: size)
        .onAppear {
            withAnimation(reduceMotion ? Motion.reduced : .spring(response: 0.35, dampingFraction: 0.7).delay(0.05)) { drawn = true }
        }
    }
}

struct CheckShape: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.minX + rect.width * 0.36, y: rect.maxY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        return p
    }
}

/// Ten dots that fly out once and fade. Small on purpose: a moment, not confetti.
struct Burst: View {
    var color: Color
    var fired: Bool
    var count = 10

    var body: some View {
        GeometryReader { geo in
            let r = min(geo.size.width, geo.size.height) / 2
            ZStack {
                ForEach(0..<count, id: \.self) { i in
                    let angle = Double(i) / Double(count) * 2 * .pi
                    Circle()
                        .fill(i.isMultiple(of: 2) ? color : color.opacity(0.6))
                        .frame(width: i.isMultiple(of: 3) ? 4 : 3, height: i.isMultiple(of: 3) ? 4 : 3)
                        // Hidden at the center until fired, then out, growing and fading together.
                        .scaleEffect(fired ? 1 : 0.01)
                        .offset(x: fired ? cos(angle) * r * 0.95 : 0, y: fired ? sin(angle) * r * 0.95 : 0)
                        .opacity(fired ? 0 : 1)
                        .animation(.easeOut(duration: 0.65).delay(0.1), value: fired)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .allowsHitTesting(false)
    }
}
