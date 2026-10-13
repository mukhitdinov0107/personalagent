import AppKit
import SwiftUI
import WebKit

/// The web app in a WKWebView, made to behave like part of a Mac app: links to other sites open in
/// the browser, file pickers (syllabus import) and downloads (calendar export) work, and every
/// change the page makes is reported to the native side so the island and menu bar follow at once.
struct WebView: NSViewRepresentable {
    let router: WebRouter
    let baseURL: URL
    let token: String?
    let onMutation: () -> Void

    /// Wraps `fetch` so a successful write to /api tells the app. A chat turn streams its changes,
    /// so it reports when the stream ends rather than when it starts.
    static let bridgeScript = """
    (() => {
      if (window.__posBridge) return;
      window.__posBridge = true;
      const post = (m) => { try { window.webkit.messageHandlers.pos.postMessage(m); } catch (_) {} };
      const original = window.fetch;
      window.fetch = async function (input, init) {
        const res = await original.apply(this, arguments);
        try {
          const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          const url = typeof input === 'string' ? input : (input && input.url) || String(input);
          if (res.ok && method !== 'GET' && method !== 'HEAD' && /\\/api\\//.test(url)) {
            if (/\\/api\\/chat/.test(url)) res.clone().text().then(() => post({ type: 'mutation', url }), () => {});
            else post({ type: 'mutation', url });
          }
        } catch (_) {}
        return res;
      };
    })();
    """

    func makeCoordinator() -> Coordinator {
        Coordinator(router: router, baseURL: baseURL, onMutation: onMutation)
    }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "PersonalOSMac/1.0 Version/18.0 Safari/605.1.15"
        config.preferences.isElementFullscreenEnabled = true
        let content = WKUserContentController()
        content.addUserScript(WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        content.add(WeakMessageHandler(context.coordinator), name: "pos")
        config.userContentController = content

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsMagnification = true
        webView.setValue(false, forKey: "drawsBackground")
        router.baseURL = baseURL
        router.attach(webView)

        let start = URL(string: router.takeInitialPath(), relativeTo: baseURL) ?? baseURL
        Self.installToken(token, for: baseURL, in: webView) {
            webView.load(URLRequest(url: start))
        }
        return webView
    }

    func updateNSView(_ webView: WKWebView, context: Context) {
        context.coordinator.onMutation = onMutation
    }

    /// The app key as a cookie, so the page passes the passcode check in LAN mode the way the
    /// native requests do with their header (src/lib/guard.ts).
    static func installToken(_ token: String?, for baseURL: URL, in webView: WKWebView, then: @escaping () -> Void) {
        guard let token, let host = baseURL.host,
              let cookie = HTTPCookie(properties: [
                  .domain: host, .path: "/", .name: "pos_app", .value: token,
                  .expires: Date().addingTimeInterval(365 * 86400),
              ]) else {
            then()
            return
        }
        webView.configuration.websiteDataStore.httpCookieStore.setCookie(cookie, completionHandler: then)
    }

    // MARK: - Coordinator

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate {
        let router: WebRouter
        let baseURL: URL
        var onMutation: () -> Void

        init(router: WebRouter, baseURL: URL, onMutation: @escaping () -> Void) {
            self.router = router
            self.baseURL = baseURL
            self.onMutation = onMutation
        }

        private func isOwn(_ url: URL) -> Bool {
            let scheme = url.scheme ?? ""
            guard ["http", "https"].contains(scheme) else { return ["about", "blob", "data"].contains(scheme) }
            return url.host == baseURL.host && url.port == baseURL.port
        }

        // Bridge
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], body["type"] as? String == "mutation" else { return }
            onMutation()
        }

        // Links
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.allow) }
            if action.shouldPerformDownload { return decisionHandler(.download) }
            if isOwn(url) { return decisionHandler(.allow) }
            if action.navigationType == .linkActivated || action.targetFrame?.isMainFrame != false {
                NSWorkspace.shared.open(url)
                return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
            let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
            if !response.canShowMIMEType || disposition.lowercased().hasPrefix("attachment") {
                return decisionHandler(.download)
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            download.delegate = self
        }

        func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
            download.delegate = self
        }

        // target=_blank: other sites go to the browser, our own pages load here.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                if isOwn(url) { webView.load(action.request) } else { NSWorkspace.shared.open(url) }
            }
            return nil
        }

        // Files
        func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            panel.canChooseDirectories = parameters.allowsDirectories
            panel.canChooseFiles = true
            if let window = webView.window {
                panel.beginSheetModal(for: window) { response in completionHandler(response == .OK ? panel.urls : nil) }
            } else {
                completionHandler(panel.runModal() == .OK ? panel.urls : nil)
            }
        }

        func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
            let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
            var target = folder.appendingPathComponent(suggestedFilename)
            let base = target.deletingPathExtension().lastPathComponent
            let ext = target.pathExtension
            var n = 2
            while FileManager.default.fileExists(atPath: target.path) {
                target = folder.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
                n += 1
            }
            completionHandler(target)
        }

        func downloadDidFinish(_ download: WKDownload) {
            // Bounce the Downloads stack like Safari does.
            DistributedNotificationCenter.default().post(name: .init("com.apple.DownloadFileFinished"), object: nil)
        }

        // Dialogs (the web app avoids them, §2 law 6, but a page may still ask)
        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable () -> Void) {
            let alert = NSAlert()
            alert.messageText = message
            alert.runModal()
            completionHandler()
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
            let alert = NSAlert()
            alert.messageText = message
            alert.addButton(withTitle: "OK")
            alert.addButton(withTitle: "Cancel")
            completionHandler(alert.runModal() == .alertFirstButtonReturn)
        }

        // Voice input asks for the microphone; only our own pages get it.
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
            decisionHandler(origin.host == baseURL.host ? .grant : .deny)
        }

        // A crashed web process comes back instead of leaving a blank window.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }
    }
}

/// WKUserContentController keeps its handlers strongly; this breaks the cycle with the coordinator.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
