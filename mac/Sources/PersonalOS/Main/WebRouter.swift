import AppKit
import Observation
import WebKit

/// The main window's web view, reachable from the rest of the app: the island and notifications
/// open pages through it, and the store asks it to refresh after a change made natively.
@MainActor @Observable
final class WebRouter {
    private(set) var title = "Personal OS"
    private(set) var canGoBack = false
    private(set) var canGoForward = false
    private(set) var isLoading = false
    /// Set once the web view has existed, so it stays alive (and keeps its state) through a
    /// server restart instead of being rebuilt.
    private(set) var created = false

    @ObservationIgnored weak var webView: WKWebView?
    @ObservationIgnored private var pendingPath: String?
    @ObservationIgnored private var observations: [NSKeyValueObservation] = []
    @ObservationIgnored var baseURL: URL = URL(string: "http://127.0.0.1:3100")!

    func attach(_ webView: WKWebView) {
        self.webView = webView
        created = true
        observations = [
            webView.observe(\.title) { [weak self] view, _ in
                let title = view.title
                Task { @MainActor in self?.title = Self.windowTitle(title) }
            },
            webView.observe(\.canGoBack) { [weak self] view, _ in
                let value = view.canGoBack
                Task { @MainActor in self?.canGoBack = value }
            },
            webView.observe(\.canGoForward) { [weak self] view, _ in
                let value = view.canGoForward
                Task { @MainActor in self?.canGoForward = value }
            },
            webView.observe(\.isLoading) { [weak self] view, _ in
                let value = view.isLoading
                Task { @MainActor in self?.isLoading = value }
            },
        ]
    }

    /// The path to load first: one asked for before the web view existed, else Today.
    func takeInitialPath() -> String {
        defer { pendingPath = nil }
        return pendingPath ?? "/"
    }

    /// Opens a page of the web app ("/calendar", "/?panel=inbox").
    func open(_ path: String) {
        guard let webView else {
            pendingPath = path
            return
        }
        guard let url = URL(string: path, relativeTo: baseURL) else { return }
        // A client-side route change keeps the app's state and cache; a full load is the fallback.
        let js = "window.next && window.next.router ? (window.next.router.push(\(Self.jsString(path))), true) : false"
        webView.evaluateJavaScript(js) { result, _ in
            if (result as? Bool) != true { webView.load(URLRequest(url: url)) }
        }
    }

    func reload() { webView?.reload() }
    func goBack() { webView?.goBack() }
    func goForward() { webView?.goForward() }

    /// Asks the page to revalidate its data (src/lib/client.ts listens for `pos:refresh`).
    func refreshPage() {
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('pos:refresh'))")
    }

    /// The page title without the app suffix the web adds ("Tasks – Personal OS" reads "Tasks").
    nonisolated static func windowTitle(_ raw: String?) -> String {
        guard var t = raw?.trimmingCharacters(in: .whitespaces), !t.isEmpty else { return "Personal OS" }
        for suffix in [" – Personal OS", " - Personal OS"] where t.hasSuffix(suffix) {
            t = String(t.dropLast(suffix.count))
        }
        return t.isEmpty ? "Personal OS" : t
    }

    nonisolated private static func jsString(_ s: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: [s])
        let array = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"/\"]"
        return String(array.dropFirst().dropLast())
    }
}
