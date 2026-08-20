import SwiftUI
import MapKit

/// The stop/fix markers drawn on the route map.
///
/// `MKAnnotationView` exists on both platforms but its subviews don't: `UILabel`
/// and `UIStackView` have no AppKit drop-in. So iOS keeps the hand-built UIKit
/// hierarchy (unchanged, and cheap — annotation views are recycled), and macOS
/// hosts a SwiftUI marker instead. Both render the same thing: a dot sized and
/// coloured by role, with a small ICAO chip beneath it.

// Instrument colours, matching `Theme` but in the platform colour type UIKit /
// AppKit layers need.
let accentUI = PlatformColor(red: 0.925, green: 0.373, blue: 0.643, alpha: 1)
let chalkUI = PlatformColor(red: 0.91, green: 0.925, blue: 0.957, alpha: 1)
let mutedUI = PlatformColor(red: 0.541, green: 0.576, blue: 0.651, alpha: 1)
let panelUI = PlatformColor(red: 0.02, green: 0.027, blue: 0.055, alpha: 0.85)

/// Dot diameter per role — shared so both platforms stay in step.
extension StopAnnotation.Role {
    var dotSize: CGFloat {
        switch self {
        case .origin: return 12
        case .mid: return 9
        case .dest: return 13
        }
    }
}

#if os(macOS)

// MARK: - macOS: SwiftUI markers in a hosting view

final class StopAnnotationView: MKAnnotationView {
    private var host: NSHostingView<StopMarker>?

    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        canShowCallout = true // click a stop → its ICAO + decoded METAR
        frame = CGRect(x: 0, y: 0, width: 60, height: 34)
        centerOffset = CGPoint(x: 0, y: -6)
    }

    required init?(coder: NSCoder) { fatalError() }

    func configure(icao: String, role: StopAnnotation.Role) {
        let marker = StopMarker(icao: icao, role: role)
        if let host {
            host.rootView = marker
        } else {
            let view = NSHostingView(rootView: marker)
            view.frame = bounds
            view.autoresizingMask = [.width, .height]
            // The hosting view would otherwise swallow the click that opens the
            // callout.
            view.isHidden = false
            addSubview(view)
            host = view
        }
    }

    /// Clicks land on the annotation view, not the SwiftUI content, so the
    /// callout still opens.
    override func hitTest(_ point: NSPoint) -> NSView? {
        bounds.contains(convert(point, from: superview)) ? self : nil
    }
}

final class FixAnnotationView: MKAnnotationView {
    private var host: NSHostingView<FixMarker>?

    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        canShowCallout = false
        frame = CGRect(x: 0, y: 0, width: 50, height: 26)
    }

    required init?(coder: NSCoder) { fatalError() }

    func configure(ident: String) {
        let marker = FixMarker(ident: ident)
        if let host {
            host.rootView = marker
        } else {
            let view = NSHostingView(rootView: marker)
            view.frame = bounds
            view.autoresizingMask = [.width, .height]
            addSubview(view)
            host = view
        }
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil } // fixes aren't clickable
}

// MARK: SwiftUI marker content

struct StopMarker: View {
    let icao: String
    let role: StopAnnotation.Role

    var body: some View {
        VStack(spacing: 3) {
            dot
            Text(icao)
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(role == .origin ? Theme.chalk : Theme.accent)
                .padding(.horizontal, 5).padding(.vertical, 1)
                .background(Color(hex: 0x05070E).opacity(0.85), in: RoundedRectangle(cornerRadius: 4))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    @ViewBuilder private var dot: some View {
        let size = role.dotSize
        switch role {
        case .origin:
            Circle()
                .fill(Color(hex: 0x05070E).opacity(0.85))
                .overlay(Circle().strokeBorder(Theme.muted, lineWidth: 2))
                .frame(width: size, height: size)
        case .mid:
            Circle().fill(Theme.accent).frame(width: size, height: size)
        case .dest:
            Circle()
                .fill(Theme.accent)
                .frame(width: size, height: size)
                .shadow(color: Theme.accent.opacity(0.9), radius: 6)
        }
    }
}

struct FixMarker: View {
    let ident: String

    var body: some View {
        VStack(spacing: 2) {
            Rectangle()
                .fill(Theme.muted)
                .frame(width: 7, height: 7)
                .rotationEffect(.degrees(45))
            Text(ident)
                .font(.system(size: 9, weight: .medium))
                .foregroundStyle(Theme.muted)
                .padding(.horizontal, 5).padding(.vertical, 1)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

#else

// MARK: - iOS: hand-built UIKit hierarchy

final class StopAnnotationView: MKAnnotationView {
    private let dot = UIView()
    private let chip = PaddedLabel()
    private let stack = UIStackView()

    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        canShowCallout = true // tap a stop → its ICAO + decoded METAR
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 3
        stack.translatesAutoresizingMaskIntoConstraints = false
        dot.translatesAutoresizingMaskIntoConstraints = false
        chip.font = .systemFont(ofSize: 10, weight: .bold)
        chip.backgroundColor = panelUI
        chip.layer.cornerRadius = 4
        chip.layer.masksToBounds = true
        stack.addArrangedSubview(dot)
        stack.addArrangedSubview(chip)
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func configure(icao: String, role: StopAnnotation.Role) {
        chip.text = icao
        // Reset the glow up front — this view may be a recycled `.dest` whose dot
        // still carries a shadow; the shadow lives on `dot.layer`, not `layer`.
        dot.layer.shadowOpacity = 0
        let size = role.dotSize
        switch role {
        case .origin:
            dot.backgroundColor = panelUI
            dot.layer.borderColor = mutedUI.cgColor
            dot.layer.borderWidth = 2
            chip.textColor = chalkUI
        case .mid:
            dot.backgroundColor = accentUI
            dot.layer.borderWidth = 0
            chip.textColor = accentUI
        case .dest:
            dot.backgroundColor = accentUI
            dot.layer.borderWidth = 0
            chip.textColor = accentUI
            dot.layer.shadowColor = accentUI.cgColor
            dot.layer.shadowRadius = 6
            dot.layer.shadowOpacity = 0.9
            dot.layer.shadowOffset = .zero
        }
        dot.layer.cornerRadius = size / 2
        for c in dot.constraints { dot.removeConstraint(c) }
        NSLayoutConstraint.activate([
            dot.widthAnchor.constraint(equalToConstant: size),
            dot.heightAnchor.constraint(equalToConstant: size),
        ])
        frame = CGRect(x: 0, y: 0, width: 60, height: 34)
        centerOffset = CGPoint(x: 0, y: -6)
        stack.frame = bounds
    }
}

final class FixAnnotationView: MKAnnotationView {
    private let square = UIView()
    private let chip = PaddedLabel()
    private let stack = UIStackView()

    override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
        super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
        canShowCallout = false
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 2
        stack.translatesAutoresizingMaskIntoConstraints = false
        square.translatesAutoresizingMaskIntoConstraints = false
        square.backgroundColor = mutedUI
        square.transform = CGAffineTransform(rotationAngle: .pi / 4)
        chip.font = .systemFont(ofSize: 9, weight: .medium)
        chip.textColor = mutedUI
        stack.addArrangedSubview(square)
        stack.addArrangedSubview(chip)
        addSubview(stack)
        NSLayoutConstraint.activate([
            square.widthAnchor.constraint(equalToConstant: 7),
            square.heightAnchor.constraint(equalToConstant: 7),
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func configure(ident: String) {
        chip.text = ident
        frame = CGRect(x: 0, y: 0, width: 50, height: 26)
        stack.frame = bounds
    }
}

/// A label with a little horizontal padding for the ICAO/ident chips.
private final class PaddedLabel: UILabel {
    private let inset = UIEdgeInsets(top: 1, left: 5, bottom: 1, right: 5)
    override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: inset)) }
    override var intrinsicContentSize: CGSize {
        let s = super.intrinsicContentSize
        return CGSize(width: s.width + inset.left + inset.right, height: s.height + inset.top + inset.bottom)
    }
}

#endif
