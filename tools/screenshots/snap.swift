// Renders a page in an offscreen WebKit view and saves pictures of it.
// One picture:  snap <url> <out.png> <seconds> <height> <width>
// A recording:  snap <url> <directory> <seconds> <height> <width> <duration>
//               writes numbered frames and an ffmpeg concat list with their timing.
import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let args = CommandLine.arguments
let height = Double(args[4])!
let width = Double(args[5])!
let duration = args.count > 6 ? Double(args[6])! : nil
let configuration = WKWebViewConfiguration()
// The view is never on screen; without this its timers slow to a crawl during recordings.
configuration.preferences.setValue(false, forKey: "hiddenPageDOMTimerThrottlingEnabled")
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
let window = NSWindow(contentRect: web.frame, styleMask: .borderless, backing: .buffered, defer: false)
window.contentView = web
// SNAP_DARK=1 draws the page as it looks when the system is in its dark appearance.
if ProcessInfo.processInfo.environment["SNAP_DARK"] == "1" {
  window.appearance = NSAppearance(named: .darkAqua)
  web.appearance = NSAppearance(named: .darkAqua)
}
web.load(URLRequest(url: URL(string: args[1])!))

func save(_ path: String, then: @escaping () -> Void) {
  web.takeSnapshot(with: nil) { image, error in
    guard let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
          let png = rep.representation(using: .png, properties: [:]) else {
      print("snapshot failed \(String(describing: error))")
      exit(1)
    }
    try! png.write(to: URL(fileURLWithPath: path))
    then()
  }
}

var frames: [(name: String, at: Date)] = []
func record(_ directory: String, until end: Date) {
  let name = String(format: "frame-%05d.png", frames.count)
  let at = Date()
  save("\(directory)/\(name)") {
    frames.append((name, at))
    if Date() < end {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) { record(directory, until: end) }
      return
    }
    var list = ""
    for (index, frame) in frames.enumerated() {
      let next = index + 1 < frames.count ? frames[index + 1].at : frame.at.addingTimeInterval(1.5)
      list += "file '\(frame.name)'\nduration \(next.timeIntervalSince(frame.at))\n"
    }
    list += "file '\(frames.last!.name)'\n"
    try! list.write(toFile: "\(directory)/frames.txt", atomically: true, encoding: .utf8)
    exit(0)
  }
}

DispatchQueue.main.asyncAfter(deadline: .now() + Double(args[3])!) {
  if let duration {
    record(args[2], until: Date().addingTimeInterval(duration))
  } else {
    save(args[2]) { exit(0) }
  }
}
app.run()
