import AppKit
import CoreImage
import Darwin

struct Handoff: Decodable {
    let runId: String
    let url: String
    var valid: Bool {
        let prefix = "https://qiforge-studio-testnet.ixo-api.workers.dev/consent/start/" + runId + "/#"
        return UUID(uuidString: runId)?.uuidString.lowercased() == runId &&
            url.hasPrefix(prefix) &&
            String(url.dropFirst(prefix.count)).range(of: #"\A[A-Za-z0-9_-]{43}\z"#, options: .regularExpression) != nil
    }
}
struct Ticket {
    let url: String
    let expires: TimeInterval
    let inode: ino_t
    let device: dev_t
    let file: String
    var remaining: Int {
        var s = stat()
        guard lstat(file, &s) == 0, inode == s.st_ino, device == s.st_dev, s.st_nlink == 1,
              s.st_uid == getuid(), s.st_mode & 0o7777 == 0o600,
              s.st_size > 0, s.st_mtimespec.tv_sec + 300 == Int(expires) else { return 0 }
        return Int(ceil(expires - Date().timeIntervalSince1970))
    }
    init?(_ path: String) {
        let fd = open(path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var s = stat()
        guard fstat(fd, &s) == 0, s.st_mode & S_IFMT == S_IFREG, s.st_nlink == 1,
              s.st_uid == getuid(), s.st_mode & 0o7777 == 0o600, (1...1024).contains(s.st_size) else { return nil }
        var buf = [UInt8](repeating: 0, count: 1025)
        guard read(fd, &buf, 1025) == s.st_size,
              let item = try? JSONDecoder().decode(Handoff.self, from: Data(buf.prefix(Int(s.st_size)))),
              item.valid else { return nil }
        url = item.url
        file = path
        inode = s.st_ino
        device = s.st_dev
        expires = Double(s.st_mtimespec.tv_sec) + 300
        guard (1...300).contains(remaining) else { return nil }
    }
}

func generate(_ value: String) -> CGImage? {
    guard let qr = CIFilter(name: "CIQRCodeGenerator", parameters: [
        "inputMessage": Data(value.utf8), "inputCorrectionLevel": "M"
    ])?.outputImage else { return nil }
    let padded = qr.composited(over: CIImage(color: .white)).cropped(to: qr.extent.insetBy(dx: -5, dy: -5))
    return CIContext(options: nil).createCGImage(padded, from: padded.extent)
}

@MainActor final class CopyAction: NSObject, NSApplicationDelegate {
    let ticket: Ticket
    var count: Int?
    var limit = Date.distantPast
    init(_ ticket: Ticket) { self.ticket = ticket }
    @objc func copyLink(_ sender: NSButton) {
        guard ticket.remaining > 0 else { return }
        let board = NSPasteboard.general
        board.clearContents()
        if board.setString(ticket.url, forType: .string) {
            count = board.changeCount
            limit = Date().addingTimeInterval(60)
            sender.title = "Copied · Paste into phone browser"
        }
    }
    func clear() {
        if let count, NSPasteboard.general.changeCount == count {
            NSPasteboard.general.clearContents()
        }
        count = nil
    }
    func applicationWillTerminate(_ notification: Notification) { clear() }
}

@MainActor final class QRView: NSView {
    var code: CGImage?
    override func draw(_ dirtyRect: NSRect) {
        guard let code, let context = NSGraphicsContext.current?.cgContext else { return }
        context.interpolationQuality = .none
        context.setShouldAntialias(false)
        context.draw(code, in: bounds)
    }
}

@MainActor
func display(_ ticket: Ticket, _ code: CGImage) {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let action = CopyAction(ticket)
    app.delegate = action
    let size = CGFloat(code.width * min(12, max(6, Int((NSScreen.main?.visibleFrame.height ?? 850) - 225) / code.width)))
    let w = max(size + 32, 560)
    let h = size + 185
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: w, height: h),
                          styleMask: [.titled, .closable], backing: .buffered, defer: false)
    window.title = "QiForge Studio · Pandora testnet"
    window.isReleasedWhenClosed = false
    window.isRestorable = false
    window.sharingType = .none
    window.level = .floating
    window.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
    func label(_ text: String, y: CGFloat, size: CGFloat) -> NSTextField {
        let view = NSTextField(labelWithString: text)
        view.frame = NSRect(x: 0, y: y, width: w, height: 26)
        view.alignment = .center
        view.font = .systemFont(ofSize: size, weight: .medium)
        window.contentView?.addSubview(view)
        return view
    }
    _ = label("Use your phone’s standard Camera app", y: h - 38, size: 21)
    _ = label("Skip the wallet scanner. Open in your browser and sign in via Auth Hub.", y: h - 67, size: 14)
    let image = QRView(frame: NSRect(x: floor((w-size)/2), y: 115, width: size, height: size))
    image.code = code
    image.setAccessibilityLabel("Private one-use Studio handoff code")
    window.contentView?.addSubview(image)
    let button = NSButton(title: "Copy private link", target: action, action: #selector(CopyAction.copyLink(_:)))
    button.frame = NSRect(x: (w-360)/2, y: 72, width: 360, height: 34)
    window.contentView?.addSubview(button)
    _ = label("Universal Clipboard · Paste in your phone browser within 60 seconds.", y: 39, size: 14)
    let clock = label("", y: 10, size: 16)
    window.center()
    window.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps: true)
    let timer = Timer(timeInterval: 0.5, repeats: true) { _ in
        MainActor.assumeIsolated {
            let remaining = ticket.remaining
            if remaining <= 0 || !window.isVisible {
                image.code = nil
                action.clear()
                app.terminate(nil)
                return
            }
            if action.count != nil && Date() >= action.limit {
                action.clear()
                button.title = "Copy private link"
            }
            clock.stringValue = String(format: "Expires in %d:%02d", remaining / 60, remaining % 60)
        }
    }
    RunLoop.main.add(timer, forMode: .common)
    timer.fire()
    app.run()
}

let args = CommandLine.arguments
let check = args.count == 3 && args[1] == "--check"
guard (args.count == 2 || check), let ticket = Ticket(args.last!) else {
    fputs("Unavailable or invalid handoff.\n", stderr)
    exit(1)
}
guard let code = generate(ticket.url) else { fputs("QR generation unavailable.\n", stderr); exit(1) }
if check {
    guard let context = CGContext(data: nil, width: code.width * 9, height: code.height * 9, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { exit(2) }
    context.interpolationQuality = .none
    context.setShouldAntialias(false)
    context.draw(code, in: CGRect(x: 0, y: 0, width: context.width, height: context.height))
    guard let rendered = context.makeImage(),
          let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]),
          let found = detector.features(in: CIImage(cgImage: rendered)).first as? CIQRCodeFeature,
          found.messageString == ticket.url else { exit(2) }
    print("Valid link and in-memory QR round trip.")
} else {
    MainActor.assumeIsolated { display(ticket, code) }
}
