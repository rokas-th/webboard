// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "SuiteStore",
    platforms: [.macOS("15.0"), .iOS("27.0")],
    products: [
        .library(name: "SuiteStore", type: .static, targets: ["SuiteStore"]),
    ],
    targets: [
        .target(name: "SuiteStore"),
    ]
)
