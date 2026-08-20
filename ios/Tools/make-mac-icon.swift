#!/usr/bin/env swift
//
// Derive the macOS app icon from the iOS one.
//
//   swift ios/Tools/make-mac-icon.swift
//
// iOS icons are full-bleed squares that the system rounds and masks for you.
// macOS icons are not: the artwork has to arrive pre-shaped, inset inside a
// larger transparent canvas, with its own shadow — otherwise the Dock shows a
// hard-edged square next to every other app's squircle.
//
// Apple's macOS grid, on a 1024 canvas: an 824×824 body, centred (100px
// margins), corner radius 185.4. The mask is the *continuous* rounded rect —
// the same squircle SwiftUI draws with `.continuous`, which is why this renders
// through SwiftUI rather than hand-rolling the curve in CoreGraphics.

import AppKit
import SwiftUI

let canvas: CGFloat = 1024
let body: CGFloat = 824
let radius: CGFloat = 185.4

let root = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent() // Tools
    .deletingLastPathComponent() // ios
let iconSet = root.appending(path: "Heading/Assets.xcassets/AppIcon.appiconset")
let source = iconSet.appending(path: "AppIcon-1024.png")

guard let art = NSImage(contentsOf: source) else {
    FileHandle.standardError.write(Data("cannot read \(source.path)\n".utf8))
    exit(1)
}

struct MacIcon: View {
    let art: NSImage
    /// >1 crops into the artwork. The compass ring's hairlines turn to mush
    /// below ~64px, so the small sizes zoom past it to keep the arrow itself
    /// legible — the same trick Apple's own icons use for 16pt.
    var zoom: CGFloat = 1

    var body: some View {
        Image(nsImage: art)
            .resizable()
            .interpolation(.high)
            .frame(width: 824, height: 824)
            .scaleEffect(zoom) // layout stays 824, so the clip below crops it
            .clipShape(RoundedRectangle(cornerRadius: 185.4, style: .continuous))
            // Matches the weight of the shadow in Apple's own icon template.
            .shadow(color: .black.opacity(0.30), radius: 10, x: 0, y: 8)
            .frame(width: 1024, height: 1024)
    }
}

// `ImageRenderer` is main-actor isolated; this script has no run loop, so hop
// across explicitly rather than making the whole file async.
func render(zoom: CGFloat) -> CGImage {
    MainActor.assumeIsolated {
        let renderer = ImageRenderer(content: MacIcon(art: art, zoom: zoom))
        renderer.scale = 1
        renderer.isOpaque = false
        guard let image = renderer.cgImage else {
            FileHandle.standardError.write(Data("render failed\n".utf8))
            exit(1)
        }
        return image
    }
}

let full = render(zoom: 1)
let cropped = render(zoom: 1.45)
/// Below this, the ring is noise rather than detail.
let zoomBelow = 96

/// Write the appropriate render resampled to `size`×`size`.
func write(size: Int, to name: String) throws {
    let rendered = size < zoomBelow ? cropped : full
    let target = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    )!
    target.size = NSSize(width: size, height: size)

    NSGraphicsContext.saveGraphicsState()
    let ctx = NSGraphicsContext(bitmapImageRep: target)!
    ctx.imageInterpolation = .high
    NSGraphicsContext.current = ctx
    ctx.cgContext.draw(rendered, in: CGRect(x: 0, y: 0, width: size, height: size))
    NSGraphicsContext.restoreGraphicsState()

    guard let png = target.representation(using: .png, properties: [:]) else {
        throw CocoaError(.fileWriteUnknown)
    }
    try png.write(to: iconSet.appending(path: name))
    print("  \(name)  \(size)×\(size)\(size < zoomBelow ? "  (cropped)" : "")")
}

// The mac idiom wants every size explicitly. Generating them here (rather than
// letting Xcode downsample one 1024) keeps the 16pt icon legible.
let sizes: [(Int, String)] = [
    (16, "mac-16.png"), (32, "mac-16@2x.png"),
    (32, "mac-32.png"), (64, "mac-32@2x.png"),
    (128, "mac-128.png"), (256, "mac-128@2x.png"),
    (256, "mac-256.png"), (512, "mac-256@2x.png"),
    (512, "mac-512.png"), (1024, "mac-512@2x.png"),
]

print("writing macOS icon into \(iconSet.lastPathComponent):")
for (size, name) in sizes {
    try write(size: size, to: name)
}
print("done — \(sizes.count) files")
