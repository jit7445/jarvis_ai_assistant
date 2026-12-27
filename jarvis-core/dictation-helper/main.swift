// Reads 16 kHz mono int16 audio on stdin and prints JSON lines on stdout:
// {"partial": "..."} while a phrase is spoken, {"final": "..."} after a pause or at the end,
// {"error": "..."} when recognition cannot run. Recognition stays on this Mac.
import AVFoundation
import Foundation
import Speech

let sampleRate = 16000.0
// A phrase ends after this long without a new word; Apple only marks a result final
// once its request is told the audio has ended.
let pauseSeconds = 1.0

func emit(_ key: String, _ value: String) {
    guard let data = try? JSONSerialization.data(withJSONObject: [key: value]),
          let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
}

func fail(_ reason: String) -> Never {
    emit("error", reason)
    exit(2)
}

// macOS asks the app responsible for a process (the terminal or editor that started Jarvis)
// for its speech permission text, and kills the process when that app has none. Relaunching
// with responsibility disclaimed makes this helper answer for itself, with its own Info.plist.
@_silgen_name("responsibility_spawnattrs_setdisclaim")
func responsibility_spawnattrs_setdisclaim(_ attrs: UnsafeMutablePointer<posix_spawnattr_t?>,
                                           _ disclaim: Int32) -> Int32

let disclaimedMarker = "JARVIS_DICTATE_ON_ITS_OWN"
var child: pid_t = 0
if ProcessInfo.processInfo.environment[disclaimedMarker] == nil,
   let path = Bundle.main.executablePath {
    var attrs: posix_spawnattr_t?
    posix_spawnattr_init(&attrs)
    _ = responsibility_spawnattrs_setdisclaim(&attrs, 1)
    setenv(disclaimedMarker, "1", 1)
    let argv = CommandLine.arguments.map { strdup($0) } + [nil]
    guard posix_spawn(&child, path, nil, &attrs, argv, environ) == 0 else { fail("could not start") }
    for signal in [SIGTERM, SIGINT] {
        Foundation.signal(signal) { received in kill(child, received) }
    }
    var status: Int32 = 0
    while waitpid(child, &status, 0) == -1 && errno == EINTR {}
    exit((status & 0x7f) == 0 ? (status >> 8) & 0xff : 1)
}

if CommandLine.arguments.contains("--status") {
    let names: [SFSpeechRecognizerAuthorizationStatus: String] = [
        .notDetermined: "ask", .denied: "denied", .restricted: "restricted", .authorized: "allowed"]
    let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))
    emit("status", names[SFSpeechRecognizer.authorizationStatus()] ?? "unknown")
    emit("onDevice", recognizer?.supportsOnDeviceRecognition == true ? "yes" : "no")
    exit(0)
}

final class Dictation {
    let recognizer: SFSpeechRecognizer
    let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate,
                               channels: 1, interleaved: false)!
    var request: SFSpeechAudioBufferRecognitionRequest?
    var task: SFSpeechRecognitionTask?
    var lastText = ""
    var lastChange = Date()
    var finishing = false

    init(recognizer: SFSpeechRecognizer) {
        self.recognizer = recognizer
    }

    func begin() {
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        if #available(macOS 13, *) { request.addsPunctuation = true }
        self.request = request
        lastText = ""
        task = recognizer.recognitionTask(with: request) { [weak self, weak request] result, error in
            guard let self, let request, request === self.request else { return }
            if let result {
                let text = result.bestTranscription.formattedString
                if result.isFinal {
                    // The request ran out (Apple limits one to about a minute): next phrase.
                    self.lastText = text
                    self.cut()
                } else if text != self.lastText {
                    self.lastText = text
                    self.lastChange = Date()
                    emit("partial", text)
                }
            } else if error != nil {
                self.cut()
            }
        }
    }

    /// Ends the current phrase and starts listening for the next one at once. Apple's own final
    /// result can lag by seconds or never come, so the last partial is the phrase.
    func cut() {
        if !lastText.isEmpty { emit("final", lastText) }
        let old = request, oldTask = task
        request = nil
        old?.endAudio()
        oldTask?.cancel()
        if finishing { exit(0) }
        begin()
    }

    func append(_ samples: [Int16]) {
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format,
                                            frameCapacity: AVAudioFrameCount(samples.count)) else { return }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        let out = buffer.floatChannelData![0]
        for (i, s) in samples.enumerated() { out[i] = Float(s) / 32768.0 }
        request?.append(buffer)
        if !lastText.isEmpty, Date().timeIntervalSince(lastChange) > pauseSeconds { cut() }
    }

    func finish() {
        finishing = true
        cut()
    }
}

guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US")) else {
    fail("unsupported")
}
guard recognizer.supportsOnDeviceRecognition else { fail("no on-device model") }

SFSpeechRecognizer.requestAuthorization { status in
    guard status == .authorized else { fail(status == .notDetermined ? "not asked" : "denied") }
    DispatchQueue.main.async {
        let dictation = Dictation(recognizer: recognizer)
        dictation.begin()
        emit("ready", "")
        Thread.detachNewThread {
            let stdin = FileHandle.standardInput
            var carry = Data()
            while true {
                let chunk = stdin.availableData
                if chunk.isEmpty { break }
                carry.append(chunk)
                let usable = carry.count - carry.count % 2
                if usable == 0 { continue }
                let samples = carry.prefix(usable).withUnsafeBytes { Array($0.bindMemory(to: Int16.self)) }
                carry = carry.dropFirst(usable)
                DispatchQueue.main.async { dictation.append(samples) }
            }
            DispatchQueue.main.async { dictation.finish() }
        }
    }
}

RunLoop.main.run()
