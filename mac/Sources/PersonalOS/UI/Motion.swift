import SwiftUI

/// Motion per §2.9, adapted for the island's physical feel: springs for size, short eases for
/// content. Under Reduce Motion only opacity changes remain.
enum Motion {
    static let island = Animation.spring(response: 0.42, dampingFraction: 0.78, blendDuration: 0.1)
    static let content = Animation.easeOut(duration: 0.2)
    static let reduced = Animation.easeOut(duration: 0.15)
}
