import SwiftUI
import MapKit

/// The route drawn as instrumentation on a native map: a dashed magenta course
/// line through every leg, each stop labelled, scenic navaids marked as fixes.
/// All geometry is baked into the flight — nothing is re-resolved here.
///
/// Backed by `MKMapView` directly (not SwiftUI `Map`) so the map can be pinned
/// to dark regardless of the device appearance — the app is dark-only, and the
/// SwiftUI `Map` follows the system trait rather than an override.
///
/// The annotation views are the one place the two platforms genuinely diverge;
/// they live in `FlightMapMarkers.swift`.
struct FlightMapView: View {
    let flight: Flight
    @State private var showFull = false

    var body: some View {
        RouteMap(flight: flight)
            .frame(height: 260)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(Theme.panelStroke, lineWidth: 1)
            )
            // Bottom-leading on iOS; the Mac's Apple Maps attribution is bigger
            // and sits in that corner, so the chip moves across from it.
            .overlay(alignment: chipAlignment) {
                Text(distanceChip)
                    .font(.system(.caption2, design: .rounded).weight(.semibold))
                    .foregroundStyle(Theme.chalk)
                    .padding(.horizontal, 8).padding(.vertical, 4)
                    .background(.ultraThinMaterial, in: Capsule())
                    .padding(10)
            }
            .overlay(alignment: .topTrailing) {
                Button { showFull = true } label: {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.chalk)
                        .padding(8)
                        .background(.ultraThinMaterial, in: Circle())
                }
                #if os(macOS)
                .buttonStyle(.plain) // AppKit would otherwise draw button chrome
                #endif
                .padding(10)
                .accessibilityLabel("Expand map")
            }
            .expandingCover(isPresented: $showFull) {
                FullRouteMap(flight: flight)
            }
    }

    private var chipAlignment: Alignment {
        #if os(macOS)
        .bottomTrailing
        #else
        .bottomLeading
        #endif
    }

    private var distanceChip: String {
        let nm = Int(flight.totalDistanceNM.rounded())
        return flight.legs.count > 1 ? "\(nm) NM · \(flight.legs.count) legs" : "\(nm) NM"
    }
}

/// The route on a full-screen, freely explorable map.
private struct FullRouteMap: View {
    let flight: Flight
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .topTrailing) {
            RouteMap(flight: flight, interactive: true)
                .ignoresSafeArea()
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.chalk)
                    .padding(12)
                    .background(.ultraThinMaterial, in: Circle())
            }
            #if os(macOS)
            .buttonStyle(.plain)
            #endif
            .padding(16)
            .accessibilityLabel("Close map")
        }
        .preferredColorScheme(.dark)
    }
}

// MARK: - MKMapView bridge

#if os(macOS)
private typealias MapViewRepresentable = NSViewRepresentable
#else
private typealias MapViewRepresentable = UIViewRepresentable
#endif

private struct RouteMap: MapViewRepresentable {
    let flight: Flight
    /// The inline card map is static (so the ScrollView owns the gestures); the
    /// full-screen map is freely pan/zoomable.
    var interactive = false

    static let accent = PlatformColor(red: 0.925, green: 0.373, blue: 0.643, alpha: 1)

    func makeCoordinator() -> Coordinator { Coordinator() }

    #if os(macOS)
    func makeNSView(context: Context) -> MKMapView { makeMap(context.coordinator) }
    func updateNSView(_ nsView: MKMapView, context: Context) { updateMap(nsView, context.coordinator) }
    #else
    func makeUIView(context: Context) -> MKMapView { makeMap(context.coordinator) }
    func updateUIView(_ uiView: MKMapView, context: Context) { updateMap(uiView, context.coordinator) }
    #endif

    /// SwiftUI reuses the hosted map whenever the card's structural identity
    /// survives a data change — the Mac detail pane swaps records in place, and
    /// "generate again" replaces the flight under a live card — so the route
    /// must be rebuilt here, not only in make. Rebuild only when the flight
    /// actually changed: update also fires on every unrelated parent re-render.
    private func updateMap(_ map: MKMapView, _ coordinator: Coordinator) {
        guard coordinator.shownFlight != flight else { return }
        coordinator.shownFlight = flight
        map.removeOverlays(map.overlays)
        map.removeAnnotations(map.annotations)
        addRoute(to: map)
    }

    private func makeMap(_ coordinator: Coordinator) -> MKMapView {
        let map = MKMapView()
        // The app is dark-only. iOS overrides the trait; AppKit has no such
        // override, so the view is given a dark appearance outright.
        #if os(macOS)
        map.appearance = NSAppearance(named: .darkAqua)
        #else
        map.overrideUserInterfaceStyle = .dark
        #endif
        let config = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
        config.pointOfInterestFilter = .excludingAll
        map.preferredConfiguration = config
        map.isZoomEnabled = interactive
        map.isScrollEnabled = interactive
        map.isRotateEnabled = false
        map.isPitchEnabled = false
        map.showsCompass = false
        map.showsScale = false
        #if os(macOS)
        map.showsZoomControls = interactive
        map.showsPitchControl = false // pitch is disabled, so the control is dead weight
        #endif
        map.delegate = coordinator

        coordinator.shownFlight = flight
        addRoute(to: map)
        return map
    }

    /// Route line, stop/fix annotations, and framing for the current flight.
    private func addRoute(to map: MKMapView) {
        // Route line (origin → each leg's waypoints → arrival).
        let coords = routeCoordinates
        let polyline = coords.count >= 2 ? MKPolyline(coordinates: coords, count: coords.count) : nil
        if let polyline { map.addOverlay(polyline) }

        // Stops and scenic fixes.
        map.addAnnotations(stopAnnotations)
        map.addAnnotations(fixAnnotations)

        // Frame the whole route. Use the polyline's own bounding rect — MapKit
        // computes it in a way that handles antimeridian-crossing legs (e.g. a
        // trans-Pacific hop), which a naive point-union does not.
        if let polyline {
            map.setVisibleMapRect(
                polyline.boundingMapRect,
                edgePadding: PlatformEdgeInsets(top: 48, left: 40, bottom: 48, right: 40),
                animated: false
            )
        } else if let only = coords.first {
            map.region = MKCoordinateRegion(
                center: only, latitudinalMeters: 200_000, longitudinalMeters: 200_000
            )
        }
    }

    // MARK: Geometry

    private var routeCoordinates: [CLLocationCoordinate2D] {
        guard let first = flight.legs.first else { return [] }
        var coords = [CLLocationCoordinate2D(latitude: first.from_lat, longitude: first.from_lon)]
        for leg in flight.legs {
            for wp in leg.waypoints {
                coords.append(CLLocationCoordinate2D(latitude: wp.lat, longitude: wp.lon))
            }
            coords.append(CLLocationCoordinate2D(latitude: leg.to_lat, longitude: leg.to_lon))
        }
        return coords
    }

    private var stopAnnotations: [StopAnnotation] {
        guard let first = flight.legs.first else { return [] }
        let wx = weatherByICAO
        var out = [StopAnnotation(
            icao: first.from_icao,
            coordinate: .init(latitude: first.from_lat, longitude: first.from_lon),
            role: .origin, subtitle: wx[first.from_icao]
        )]
        for (i, leg) in flight.legs.enumerated() {
            let role: StopAnnotation.Role = (i == flight.legs.count - 1) ? .dest : .mid
            out.append(StopAnnotation(
                icao: leg.to_icao,
                coordinate: .init(latitude: leg.to_lat, longitude: leg.to_lon),
                role: role, subtitle: wx[leg.to_icao]
            ))
        }
        return out
    }

    /// ICAO → a compact one-line METAR summary for the tap callout.
    private var weatherByICAO: [String: String] {
        var out: [String: String] = [:]
        for w in flight.weather ?? [] {
            var parts = [w.category]
            if let kt = w.wind_kt, kt > 0 {
                let dir = w.wind_dir_deg.map { "\($0)°" } ?? "VRB"
                parts.append("\(dir) \(kt)kt")
            }
            if let vis = w.visibility_sm { parts.append("\(Format.trim(vis)) SM") }
            if let t = w.temp_c { parts.append("\(Int(t.rounded()))°C") }
            out[w.icao] = parts.joined(separator: " · ")
        }
        return out
    }

    private var fixAnnotations: [FixAnnotation] {
        flight.legs.flatMap { leg in
            leg.namedWaypoints.map {
                FixAnnotation(ident: $0.ident, coordinate: .init(latitude: $0.lat, longitude: $0.lon))
            }
        }
    }

    // MARK: Delegate

    final class Coordinator: NSObject, MKMapViewDelegate {
        /// The flight whose route is currently drawn — `updateMap`'s change gate.
        var shownFlight: Flight?

        func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
            guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
            let renderer = MKPolylineRenderer(polyline: line)
            renderer.strokeColor = RouteMap.accent.withAlphaComponent(0.9)
            renderer.lineWidth = 2.5
            renderer.lineDashPattern = [3, 6]
            renderer.lineCap = .round
            return renderer
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            if let stop = annotation as? StopAnnotation {
                let id = "stop"
                let view = (mapView.dequeueReusableAnnotationView(withIdentifier: id) as? StopAnnotationView)
                    ?? StopAnnotationView(annotation: stop, reuseIdentifier: id)
                view.annotation = stop
                view.configure(icao: stop.icao, role: stop.role)
                return view
            }
            if let fix = annotation as? FixAnnotation {
                let id = "fix"
                let view = (mapView.dequeueReusableAnnotationView(withIdentifier: id) as? FixAnnotationView)
                    ?? FixAnnotationView(annotation: fix, reuseIdentifier: id)
                view.annotation = fix
                view.configure(ident: fix.ident)
                return view
            }
            return nil
        }
    }
}

// MARK: - Annotations

final class StopAnnotation: NSObject, MKAnnotation {
    enum Role { case origin, mid, dest }
    let icao: String
    let coordinate: CLLocationCoordinate2D
    let role: Role
    let title: String?    // ICAO — shown in the tap callout
    let subtitle: String? // decoded METAR for this stop, if any
    init(icao: String, coordinate: CLLocationCoordinate2D, role: Role, subtitle: String?) {
        self.icao = icao
        self.coordinate = coordinate
        self.role = role
        self.title = icao
        self.subtitle = subtitle
    }
}

final class FixAnnotation: NSObject, MKAnnotation {
    let ident: String
    let coordinate: CLLocationCoordinate2D
    init(ident: String, coordinate: CLLocationCoordinate2D) {
        self.ident = ident; self.coordinate = coordinate
    }
}
