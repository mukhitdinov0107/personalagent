// swift-tools-version:5.10
import PackageDescription

// Personal OS for Mac: a native shell around the local Personal OS server (the Next.js app in the
// repository root), plus its widget extension. `./build.sh` turns the executables into
// "Personal OS.app" with the widgets inside; `swift test` runs the logic tests. Swift 5 language
// mode keeps AppKit interop free of Sendable noise.
let package = Package(
    name: "PersonalOS",
    platforms: [.macOS(.v14)],
    targets: [
        // Design tokens, formats, the widget snapshot and the widget views: shared by both.
        .target(
            name: "PersonalOSShared",
            path: "Sources/Shared",
            linkerSettings: [.linkedFramework("WidgetKit")]
        ),
        .executableTarget(
            name: "PersonalOS",
            dependencies: ["PersonalOSShared"],
            path: "Sources/PersonalOS",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("Carbon"),
                .linkedFramework("ServiceManagement"),
                .linkedFramework("UserNotifications"),
                .linkedFramework("WebKit"),
                .linkedFramework("WidgetKit"),
            ]
        ),
        // Becomes PersonalOSWidgets.appex inside the app (build.sh).
        .executableTarget(
            name: "PersonalOSWidgets",
            dependencies: ["PersonalOSShared"],
            path: "Sources/Widgets",
            linkerSettings: [
                .linkedFramework("WidgetKit"),
                .unsafeFlags(["-Xlinker", "-application_extension"]),
            ]
        ),
        .testTarget(
            name: "PersonalOSTests",
            dependencies: ["PersonalOS", "PersonalOSShared"],
            path: "Tests/PersonalOSTests"
        ),
    ]
)
