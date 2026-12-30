import Foundation
import Vision
import CoreGraphics
import CoreImage
import ImageIO

// TAHY MEDIA v2.3.1 — Native Apple Vision CLI (macOS Apple Neural Engine)
// Upgraded: 2x2 Tiled Face Detection (10% overlap), 1:1 Eye/Face Sharpness (bokeh-safe), Head-Yaw Blink Compensation
// Compile: swiftc -O -target arm64-apple-macosx13.0 native/tahy-vision-cli.swift -o build/bin/tahy-vision-cli

struct InputItem: Decodable {
    let id: String
    let path: String
}

struct PersonOut: Encodable {
    let x: Double
    let y: Double
    let w: Double
    let h: Double
    let confidence: Double
}

struct FaceOut: Encodable {
    let x: Double
    let y: Double
    let w: Double
    let h: Double
    let quality: Double
    let yawDeg: Double
    let pitchDeg: Double
    let rollDeg: Double
    let leftEAR: Double
    let rightEAR: Double
    let minEAR: Double
    let sharpness: Double
    let avgLuma: Double
    let clippedWhitePct: Double
    let feature: [Double]?
    // v2.3.1 backward-compatible raw score fields
    let eyeSharpness: Double
    let headYawRad: Double
    let blinkScore: Double
    let detectedViaTile: Bool
}

struct ImageResult: Encodable {
    let id: String
    let ok: Bool
    let error: String?
    let width: Int
    let height: Int
    let persons: [PersonOut]
    let faces: [FaceOut]
    let bgSharpness: Double
    let frameSharpness: Double
    let motionAnisotropy: Double
    let frameAvgLuma: Double
    let frameClippedWhitePct: Double
    let imageFeature: [Double]?
    // v2.5.15: VNDetectHorizonRequest (chỉ xuất khi confidence >= 0.72 và 0.4° <= |angle| <= 8.0°)
    let horizonAngleDeg: Double?
    let horizonConfidence: Double?
}

// MARK: - Image Loading (Upright CGImage)

let sharedCIContext = CIContext(options: [.useSoftwareRenderer: false])

func loadUprightCGImage(path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else {
        return nil
    }
    let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: 1600
    ]
    if let thumb = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) {
        return thumb
    }
    guard let cgRaw = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
    var orientVal: Int32 = 1
    if let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
       let rawO = props[kCGImagePropertyOrientation] as? NSNumber {
        orientVal = rawO.int32Value
    }
    if orientVal == 1 || orientVal < 1 || orientVal > 8 {
        return cgRaw
    }
    let ci = CIImage(cgImage: cgRaw).oriented(forExifOrientation: orientVal)
    return sharedCIContext.createCGImage(ci, from: ci.extent) ?? cgRaw
}

// MARK: - Fast Grayscale Buffer for Sharpness & Exposure

struct GrayBuffer {
    let width: Int
    let height: Int
    let pixels: [UInt8]
}

func renderGrayscale(_ cg: CGImage, maxSide: Int = 960) -> GrayBuffer? {
    let origW = cg.width
    let origH = cg.height
    guard origW > 0, origH > 0 else { return nil }
    let scale = min(1.0, Double(maxSide) / Double(max(origW, origH)))
    let w = max(16, Int(round(Double(origW) * scale)))
    let h = max(16, Int(round(Double(origH) * scale)))
    var pixels = [UInt8](repeating: 0, count: w * h)
    let cs = CGColorSpaceCreateDeviceGray()
    guard let ctx = CGContext(
        data: &pixels,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else {
        return nil
    }
    ctx.interpolationQuality = .medium
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
    return GrayBuffer(width: w, height: h, pixels: pixels)
}

/// Computes 1:1 native-pixel sharpness (Tenengrad + Laplacian variance) without any resize/blur distortion.
func measureNativeSharpness1to1(_ cg: CGImage, pixelRect: CGRect) -> Double {
    let iw = Double(cg.width)
    let ih = Double(cg.height)
    let cx = max(0.0, min(iw - 6.0, floor(pixelRect.origin.x)))
    let cy = max(0.0, min(ih - 6.0, floor(pixelRect.origin.y)))
    let cw = max(6.0, min(iw - cx, ceil(pixelRect.size.width)))
    let ch = max(6.0, min(ih - cy, ceil(pixelRect.size.height)))
    guard let cropped = cg.cropping(to: CGRect(x: cx, y: cy, width: cw, height: ch)) else {
        return 0.0
    }
    // Cap huge crops at 384px only to keep CPU fast, never upscale small crops (1:1 native pixels!)
    let maxNative = 384
    let tw: Int
    let th: Int
    if cropped.width > maxNative || cropped.height > maxNative {
        let s = Double(maxNative) / Double(max(cropped.width, cropped.height))
        tw = max(6, Int(round(Double(cropped.width) * s)))
        th = max(6, Int(round(Double(cropped.height) * s)))
    } else {
        tw = cropped.width
        th = cropped.height
    }
    guard tw >= 6, th >= 6 else { return 0.0 }
    var pixels = [UInt8](repeating: 0, count: tw * th)
    let cs = CGColorSpaceCreateDeviceGray()
    guard let ctx = CGContext(
        data: &pixels,
        width: tw,
        height: th,
        bitsPerComponent: 8,
        bytesPerRow: tw,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else {
        return 0.0
    }
    ctx.interpolationQuality = .none
    ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: tw, height: th))

    var gradSum = 0.0
    var lapSum = 0.0
    var lapSqSum = 0.0
    var count = 0
    for y in 1..<(th - 1) {
        let row = y * tw
        let up = (y - 1) * tw
        let dn = (y + 1) * tw
        for x in 1..<(tw - 1) {
            let tl = Double(pixels[up + x - 1])
            let tc = Double(pixels[up + x])
            let tr = Double(pixels[up + x + 1])
            let ml = Double(pixels[row + x - 1])
            let mc = Double(pixels[row + x])
            let mr = Double(pixels[row + x + 1])
            let bl = Double(pixels[dn + x - 1])
            let bc = Double(pixels[dn + x])
            let br = Double(pixels[dn + x + 1])

            let gx = -tl + tr - 2.0 * ml + 2.0 * mr - bl + br
            let gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br
            gradSum += sqrt(gx * gx + gy * gy)

            let lap = tc + bc + ml + mr - 4.0 * mc
            lapSum += lap
            lapSqSum += lap * lap
            count += 1
        }
    }
    guard count > 0 else { return 0.0 }
    let meanGrad = gradSum / Double(count)
    let meanLap = lapSum / Double(count)
    let lapVar = max(0.0, lapSqSum / Double(count) - meanLap * meanLap)
    let lapStd = sqrt(lapVar)
    // Scale to match studio sharpness score range (~20..160, medium threshold ~62)
    let combined = meanGrad * 1.15 + lapStd * 1.85
    return round(combined * 10.0) / 10.0
}

/// v2.3.1: Chấm độ nét mắt & vùng mặt lõi ở tỷ lệ 1:1 (tuyệt đối không dính nền xóa phông bokeh f/1.4-f/2.8).
func measureEyeAndFaceSharpness1to1(
    _ cg: CGImage,
    faceTopLeftRect: CGRect,
    leftEye: VNFaceLandmarkRegion2D?,
    rightEye: VNFaceLandmarkRegion2D?
) -> Double {
    let iw = Double(cg.width)
    let ih = Double(cg.height)
    let fx = faceTopLeftRect.origin.x * iw
    let fy = faceTopLeftRect.origin.y * ih
    let fw = faceTopLeftRect.size.width * iw
    let fh = faceTopLeftRect.size.height * ih

    func eyeCropRect(_ region: VNFaceLandmarkRegion2D?) -> CGRect? {
        guard let region = region, region.pointCount >= 4 else { return nil }
        var minX = Double.greatestFiniteMagnitude
        var maxX = -Double.greatestFiniteMagnitude
        var minY = Double.greatestFiniteMagnitude
        var maxY = -Double.greatestFiniteMagnitude
        for pt in region.normalizedPoints {
            // Vision landmark points are bottom-left normalized inside face bbox -> convert to top-left pixels
            let px = fx + Double(pt.x) * fw
            let py = fy + (1.0 - Double(pt.y)) * fh
            if px < minX { minX = px }
            if px > maxX { maxX = px }
            if py < minY { minY = py }
            if py > maxY { maxY = py }
        }
        let ew = max(8.0, maxX - minX)
        let eh = max(6.0, maxY - minY)
        let padX = max(4.0, ew * 0.45)
        let padY = max(4.0, eh * 0.85)
        // Clamp strictly inside the face box so zero bokeh background leaks in
        let rx0 = max(fx, minX - padX)
        let ry0 = max(fy, minY - padY)
        let rx1 = min(fx + fw, maxX + padX)
        let ry1 = min(fy + fh, maxY + padY)
        guard rx1 - rx0 >= 8.0, ry1 - ry0 >= 6.0 else { return nil }
        return CGRect(x: rx0, y: ry0, width: rx1 - rx0, height: ry1 - ry0)
    }

    var eyeScores: [Double] = []
    if let lRect = eyeCropRect(leftEye) {
        let s = measureNativeSharpness1to1(cg, pixelRect: lRect)
        if s > 0 { eyeScores.append(s) }
    }
    if let rRect = eyeCropRect(rightEye) {
        let s = measureNativeSharpness1to1(cg, pixelRect: rRect)
        if s > 0 { eyeScores.append(s) }
    }

    // Inner core face band (eyes + nose bridge, inset from edges so background bokeh is 100% excluded)
    let coreRect = CGRect(
        x: fx + fw * 0.16,
        y: fy + fh * 0.18,
        width: max(8.0, fw * 0.68),
        height: max(8.0, fh * 0.48)
    )
    let coreSharp = measureNativeSharpness1to1(cg, pixelRect: coreRect)

    if !eyeScores.isEmpty {
        let bestEye = eyeScores.max() ?? 0.0
        // Prioritize razor-sharp eye focus over softer cheek/skin smoothing
        return round(max(bestEye, coreSharp) * 10.0) / 10.0
    }
    return coreSharp
}

/// Computes normalized sharpness (Tenengrad + Laplacian) on a normalized 256px crop of a normalized top-left rect.
func measureRegionSharpness(_ cg: CGImage, normRect: CGRect, normSize: Int = 256) -> (score: Double, anisotropy: Double) {
    let iw = Double(cg.width)
    let ih = Double(cg.height)
    let cx = max(0, min(iw - 2, floor(normRect.origin.x * iw)))
    let cy = max(0, min(ih - 2, floor(normRect.origin.y * ih)))
    let cw = max(2, min(iw - cx, ceil(normRect.size.width * iw)))
    let ch = max(2, min(ih - cy, ceil(normRect.size.height * ih)))
    guard let cropped = cg.cropping(to: CGRect(x: cx, y: cy, width: cw, height: ch)) else {
        return (0, 1.0)
    }
    let scale = Double(normSize) / Double(max(cropped.width, cropped.height))
    let tw = max(24, min(normSize, Int(round(Double(cropped.width) * scale))))
    let th = max(24, min(normSize, Int(round(Double(cropped.height) * scale))))
    var pixels = [UInt8](repeating: 0, count: tw * th)
    let cs = CGColorSpaceCreateDeviceGray()
    guard let ctx = CGContext(
        data: &pixels,
        width: tw,
        height: th,
        bitsPerComponent: 8,
        bytesPerRow: tw,
        space: cs,
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else {
        return (0, 1.0)
    }
    ctx.interpolationQuality = .high
    ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: tw, height: th))

    var gradSum = 0.0
    var gxSum = 0.0
    var gySum = 0.0
    var lapSum = 0.0
    var lapSqSum = 0.0
    var count = 0
    for y in 1..<(th - 1) {
        let row = y * tw
        let up = (y - 1) * tw
        let dn = (y + 1) * tw
        for x in 1..<(tw - 1) {
            let tl = Double(pixels[up + x - 1])
            let tc = Double(pixels[up + x])
            let tr = Double(pixels[up + x + 1])
            let ml = Double(pixels[row + x - 1])
            let mc = Double(pixels[row + x])
            let mr = Double(pixels[row + x + 1])
            let bl = Double(pixels[dn + x - 1])
            let bc = Double(pixels[dn + x])
            let br = Double(pixels[dn + x + 1])

            let gx = -tl + tr - 2.0 * ml + 2.0 * mr - bl + br
            let gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br
            let agx = abs(gx)
            let agy = abs(gy)
            gxSum += agx
            gySum += agy
            gradSum += sqrt(gx * gx + gy * gy)

            let lap = tc + bc + ml + mr - 4.0 * mc
            lapSum += lap
            lapSqSum += lap * lap
            count += 1
        }
    }
    guard count > 0 else { return (0, 1.0) }
    let meanGrad = gradSum / Double(count)
    let meanLap = lapSum / Double(count)
    let lapVar = max(0.0, lapSqSum / Double(count) - meanLap * meanLap)
    let lapStd = sqrt(lapVar)
    // Scale to match studio sharpness score range (~20..160, medium threshold ~62)
    let combined = meanGrad * 1.15 + lapStd * 1.85
    let gxMean = gxSum / Double(count)
    let gyMean = gySum / Double(count)
    let aniso = (min(gxMean, gyMean) > 0.5) ? max(gxMean / gyMean, gyMean / gxMean) : 1.0
    return (round(combined * 10.0) / 10.0, round(aniso * 100.0) / 100.0)
}

func measureExposure(_ gray: GrayBuffer, normRect: CGRect) -> (avgLuma: Double, clippedWhitePct: Double) {
    let x0 = max(0, min(gray.width - 1, Int(floor(normRect.origin.x * Double(gray.width)))))
    let y0 = max(0, min(gray.height - 1, Int(floor(normRect.origin.y * Double(gray.height)))))
    let x1 = max(x0 + 1, min(gray.width, Int(ceil((normRect.origin.x + normRect.size.width) * Double(gray.width)))))
    let y1 = max(y0 + 1, min(gray.height, Int(ceil((normRect.origin.y + normRect.size.height) * Double(gray.height)))))
    var sum = 0.0
    var clipped = 0
    var n = 0
    for y in y0..<y1 {
        let row = y * gray.width
        for x in x0..<x1 {
            let v = gray.pixels[row + x]
            sum += Double(v)
            if v >= 246 { clipped += 1 }
            n += 1
        }
    }
    guard n > 0 else { return (128.0, 0.0) }
    return (round((sum / Double(n)) * 10.0) / 10.0, round((Double(clipped) / Double(n)) * 1000.0) / 10.0)
}

func measureBackgroundSharpness(_ gray: GrayBuffer, excludeRects: [CGRect]) -> Double {
    let w = gray.width
    let h = gray.height
    guard w > 8, h > 8 else { return 0 }
    var gradSum = 0.0
    var count = 0
    let step = max(1, min(w, h) / 140)
    var y = 1
    while y < h - 1 {
        let ny = Double(y) / Double(h)
        let row = y * w
        let up = (y - 1) * w
        let dn = (y + 1) * w
        var x = 1
        while x < w - 1 {
            let nx = Double(x) / Double(w)
            var inside = false
            for r in excludeRects {
                if nx >= r.origin.x && nx <= r.origin.x + r.size.width &&
                   ny >= r.origin.y && ny <= r.origin.y + r.size.height {
                    inside = true
                    break
                }
            }
            if !inside {
                let gx = Double(gray.pixels[row + x + 1]) - Double(gray.pixels[row + x - 1])
                let gy = Double(gray.pixels[dn + x]) - Double(gray.pixels[up + x])
                gradSum += sqrt(gx * gx + gy * gy) * 2.2
                count += 1
            }
            x += step
        }
        y += step
    }
    guard count > 20 else { return 0 }
    return round((gradSum / Double(count)) * 10.0) / 10.0
}

// MARK: - Eye Aspect Ratio from Apple Vision Face Landmarks

func computeEyeEAR(_ region: VNFaceLandmarkRegion2D?, faceW: Double, faceH: Double) -> Double {
    guard let region = region, region.pointCount >= 4 else { return 0.30 }
    let pts = region.normalizedPoints.map { CGPoint(x: Double($0.x) * faceW, y: Double($0.y) * faceH) }
    // Find the two farthest points as the horizontal eye corners (rotation-invariant!)
    var pA = pts[0]
    var pB = pts[0]
    var maxD = 0.0
    for i in 0..<pts.count {
        for j in (i + 1)..<pts.count {
            let dx = pts[j].x - pts[i].x
            let dy = pts[j].y - pts[i].y
            let d = sqrt(dx * dx + dy * dy)
            if d > maxD {
                maxD = d
                pA = pts[i]
                pB = pts[j]
            }
        }
    }
    guard maxD > 1.0 else { return 0.30 }
    // Measure max perpendicular spread above & below the corner axis
    let ux = (pB.x - pA.x) / maxD
    let uy = (pB.y - pA.y) / maxD
    var maxPos = 0.0
    var maxNeg = 0.0
    for p in pts {
        let vx = p.x - pA.x
        let vy = p.y - pA.y
        let perp = -uy * vx + ux * vy
        if perp > maxPos { maxPos = perp }
        if perp < maxNeg { maxNeg = perp }
    }
    let eyeHeight = maxPos - maxNeg
    return round((eyeHeight / maxD) * 1000.0) / 1000.0
}

// MARK: - Compact 64-dim Feature Print Vector (L2-normalized)

func compactFeaturePrint(_ obs: VNFeaturePrintObservation, dims: Int = 64) -> [Double]? {
    let data = obs.data
    let count = obs.elementCount
    guard count >= dims else { return nil }
    var raw = [Float](repeating: 0, count: count)
    if obs.elementType == .float {
        _ = raw.withUnsafeMutableBytes { data.copyBytes(to: $0, count: min(data.count, count * MemoryLayout<Float>.size)) }
    } else if obs.elementType == .double {
        var dbl = [Double](repeating: 0, count: count)
        _ = dbl.withUnsafeMutableBytes { data.copyBytes(to: $0, count: min(data.count, count * MemoryLayout<Double>.size)) }
        for i in 0..<count { raw[i] = Float(dbl[i]) }
    } else {
        return nil
    }
    var out = [Double](repeating: 0, count: dims)
    let bucket = Double(count) / Double(dims)
    for d in 0..<dims {
        let s = Int(floor(Double(d) * bucket))
        let e = max(s + 1, min(count, Int(floor(Double(d + 1) * bucket))))
        var acc = 0.0
        for i in s..<e { acc += Double(raw[i]) }
        out[d] = acc / Double(e - s)
    }
    var normSq = 0.0
    for v in out { normSq += v * v }
    let norm = sqrt(normSq)
    guard norm > 1e-8 else { return nil }
    return out.map { round(($0 / norm) * 1000.0) / 1000.0 }
}

func extractFeaturePrint(for cg: CGImage) -> [Double]? {
    let req = VNGenerateImageFeaturePrintRequest()
    let handler = VNImageRequestHandler(cgImage: cg, orientation: .up, options: [:])
    do {
        try handler.perform([req])
        if let obs = req.results?.first as? VNFeaturePrintObservation {
            return compactFeaturePrint(obs, dims: 64)
        }
    } catch {}
    return nil
}

func rectIoU(_ a: CGRect, _ b: CGRect) -> Double {
    let inter = a.intersection(b)
    if inter.isNull || inter.isEmpty { return 0 }
    let ia = Double(inter.width * inter.height)
    let ua = Double(a.width * a.height + b.width * b.height) - ia
    return ua > 0 ? ia / ua : 0
}

// MARK: - Per-Image Apple Vision Pipeline

func analyzeOne(_ item: InputItem) -> ImageResult {
    guard let cg = loadUprightCGImage(path: item.path) else {
        return ImageResult(
            id: item.id, ok: false, error: "Cannot decode image",
            width: 0, height: 0, persons: [], faces: [],
            bgSharpness: 0, frameSharpness: 0, motionAnisotropy: 1.0,
            frameAvgLuma: 128, frameClippedWhitePct: 0, imageFeature: nil,
            horizonAngleDeg: nil, horizonConfidence: nil
        )
    }

    let iw = cg.width
    let ih = cg.height
    let gray = renderGrayscale(cg, maxSide: 960)

    let humanReq = VNDetectHumanRectanglesRequest()
    humanReq.upperBodyOnly = false
    let faceRectReq = VNDetectFaceRectanglesRequest()
    let faceLandmarkReq = VNDetectFaceLandmarksRequest()
    let faceQualityReq = VNDetectFaceCaptureQualityRequest()
    let imagePrintReq = VNGenerateImageFeaturePrintRequest()

    let handler = VNImageRequestHandler(cgImage: cg, orientation: .up, options: [:])
    do {
        try handler.perform([humanReq, faceRectReq, faceLandmarkReq, faceQualityReq, imagePrintReq])
    } catch {
        // Fallback: try without humanReq if OS version has any quirk
        try? handler.perform([faceRectReq, faceLandmarkReq, faceQualityReq, imagePrintReq])
    }

    // 1. Persons (convert bottom-left Vision coords -> top-left normalized coords, with NMS deduplication)
    var rawPersons: [PersonOut] = []
    if let hObs = humanReq.results {
        for o in hObs where o.confidence >= 0.35 {
            let bb = o.boundingBox
            let x = max(0, min(1, Double(bb.origin.x)))
            let y = max(0, min(1, 1.0 - Double(bb.origin.y) - Double(bb.size.height)))
            let w = max(0.01, min(1.0 - x, Double(bb.size.width)))
            let h = max(0.01, min(1.0 - y, Double(bb.size.height)))
            rawPersons.append(PersonOut(x: round(x * 10000) / 10000, y: round(y * 10000) / 10000, w: round(w * 10000) / 10000, h: round(h * 10000) / 10000, confidence: round(Double(o.confidence) * 1000) / 1000))
        }
    }
    rawPersons.sort { ($0.confidence * ($0.w * $0.h)) > ($1.confidence * ($1.w * $1.h)) }
    var persons: [PersonOut] = []
    for p in rawPersons {
        let pRect = CGRect(x: p.x, y: p.y, width: p.w, height: p.h)
        let isDup = persons.contains { existing in
            let eRect = CGRect(x: existing.x, y: existing.y, width: existing.w, height: existing.h)
            return rectIoU(pRect, eRect) >= 0.55
        }
        if !isDup { persons.append(p) }
    }

    // 2. Face quality lookup + merge FaceLandmarks & FaceRectangles (bắt thêm mặt nhỏ/nghiêng trong ảnh tiệc cưới/sự kiện)
    let qualityObs = faceQualityReq.results ?? []

    struct DetectedFaceCandidate {
        let obs: VNFaceObservation
        let topLeftRect: CGRect
        let quality: Double
        let detectedViaTile: Bool
    }

    var faceCandidates: [DetectedFaceCandidate] = []
    for f in (faceLandmarkReq.results ?? []) {
        let bb = f.boundingBox
        let x = max(0, min(1, Double(bb.origin.x)))
        let y = max(0, min(1, 1.0 - Double(bb.origin.y) - Double(bb.size.height)))
        let w = max(0.01, min(1.0 - x, Double(bb.size.width)))
        let h = max(0.01, min(1.0 - y, Double(bb.size.height)))
        let topLeftRect = CGRect(x: x, y: y, width: w, height: h)

        var qual = 0.5
        var bestIou = 0.25
        for q in qualityObs {
            let iou = rectIoU(bb, q.boundingBox)
            if iou > bestIou {
                bestIou = iou
                qual = Double(q.faceCaptureQuality ?? 0.5)
            }
        }
        faceCandidates.append(DetectedFaceCandidate(obs: f, topLeftRect: topLeftRect, quality: qual, detectedViaTile: false))
    }

    // Bổ sung các khuôn mặt VNDetectFaceRectanglesRequest tìm thấy nhưng VNDetectFaceLandmarksRequest bỏ sót (góc nghiêng/xa)
    for fr in (faceRectReq.results ?? []) {
        let bb = fr.boundingBox
        let x = max(0, min(1, Double(bb.origin.x)))
        let y = max(0, min(1, 1.0 - Double(bb.origin.y) - Double(bb.size.height)))
        let w = max(0.01, min(1.0 - x, Double(bb.size.width)))
        let h = max(0.01, min(1.0 - y, Double(bb.size.height)))
        let topLeftRect = CGRect(x: x, y: y, width: w, height: h)
        let alreadyMatched = faceCandidates.contains { rectIoU($0.topLeftRect, topLeftRect) >= 0.35 }
        if !alreadyMatched {
            var qual = 0.5
            var bestIou = 0.25
            for q in qualityObs {
                let iou = rectIoU(bb, q.boundingBox)
                if iou > bestIou {
                    bestIou = iou
                    qual = Double(q.faceCaptureQuality ?? 0.5)
                }
            }
            faceCandidates.append(DetectedFaceCandidate(obs: fr, topLeftRect: topLeftRect, quality: qual, detectedViaTile: false))
        }
    }

    // v2.5.19: 2×2 Tiled Face Detection (10% overlap) khi không phát hiện mặt nào HOẶC mặt lớn nhất < 4.5% chiều rộng ảnh
    let maxFullFaceW = faceCandidates.map { Double($0.topLeftRect.size.width) }.max() ?? 0.0
    if faceCandidates.isEmpty || maxFullFaceW < 0.045 {
        let tiles: [(Double, Double, Double, Double)] = [
            (0.0, 0.0, 0.55, 0.55),
            (0.45, 0.0, 0.55, 0.55),
            (0.0, 0.45, 0.55, 0.55),
            (0.45, 0.45, 0.55, 0.55),
        ]
        for (txN, tyN, twN, thN) in tiles {
            let px = max(0.0, floor(txN * Double(iw)))
            let py = max(0.0, floor(tyN * Double(ih)))
            let pw = min(Double(iw) - px, ceil(twN * Double(iw)))
            let ph = min(Double(ih) - py, ceil(thN * Double(ih)))
            guard pw >= 32, ph >= 32, let tileCG = cg.cropping(to: CGRect(x: px, y: py, width: pw, height: ph)) else {
                continue
            }
            let tileFaceReq = VNDetectFaceLandmarksRequest()
            let tileQualReq = VNDetectFaceCaptureQualityRequest()
            let tileHandler = VNImageRequestHandler(cgImage: tileCG, orientation: .up, options: [:])
            do {
                try tileHandler.perform([tileFaceReq, tileQualReq])
            } catch {
                try? tileHandler.perform([tileFaceReq])
            }
            let tQuals = tileQualReq.results ?? []
            let actualTxN = px / Double(iw)
            let actualTyN = py / Double(ih)
            let actualTwN = pw / Double(iw)
            let actualThN = ph / Double(ih)

            for tf in (tileFaceReq.results ?? []) {
                let bb = tf.boundingBox
                let localX = Double(bb.origin.x)
                let localY = 1.0 - Double(bb.origin.y) - Double(bb.size.height)
                let localW = Double(bb.size.width)
                let localH = Double(bb.size.height)

                let fullX = max(0.0, min(1.0, actualTxN + localX * actualTwN))
                let fullY = max(0.0, min(1.0, actualTyN + localY * actualThN))
                let fullW = max(0.008, min(1.0 - fullX, localW * actualTwN))
                let fullH = max(0.008, min(1.0 - fullY, localH * actualThN))
                let fullRect = CGRect(x: fullX, y: fullY, width: fullW, height: fullH)

                var tQual = 0.5
                var bestIou = 0.25
                for q in tQuals {
                    let iou = rectIoU(bb, q.boundingBox)
                    if iou > bestIou {
                        bestIou = iou
                        tQual = Double(q.faceCaptureQuality ?? 0.5)
                    }
                }

                // Deduplicate against existing candidates (prefer higher-res tiled landmarks if duplicate)
                var mergedIdx: Int? = nil
                for (ci, existing) in faceCandidates.enumerated() {
                    if rectIoU(existing.topLeftRect, fullRect) >= 0.35 {
                        mergedIdx = ci
                        break
                    }
                }
                let cand = DetectedFaceCandidate(obs: tf, topLeftRect: fullRect, quality: tQual, detectedViaTile: true)
                if let mi = mergedIdx {
                    if !faceCandidates[mi].detectedViaTile || tQual > faceCandidates[mi].quality {
                        faceCandidates[mi] = cand
                    }
                } else {
                    faceCandidates.append(cand)
                }
            }
        }
    }

    // 3. Faces with landmarks + yaw-compensated EAR + 1:1 eye sharpness + exposure + face feature print
    faceCandidates.sort {
        ($0.topLeftRect.width * $0.topLeftRect.height) > ($1.topLeftRect.width * $1.topLeftRect.height)
    }

    var faces: [FaceOut] = []
    var excludeRects: [CGRect] = persons.map { CGRect(x: $0.x, y: $0.y, width: $0.w, height: $0.h) }

    for (idx, cand) in faceCandidates.prefix(12).enumerated() {
        let f = cand.obs
        let topLeftRect = cand.topLeftRect
        let x = Double(topLeftRect.origin.x)
        let y = Double(topLeftRect.origin.y)
        let w = Double(topLeftRect.size.width)
        let h = Double(topLeftRect.size.height)
        excludeRects.append(topLeftRect)

        let qual = cand.quality
        let yawRad = f.yaw?.doubleValue ?? 0.0
        let yawDeg = yawRad * 180.0 / Double.pi
        let pitchDeg: Double = {
            if #available(macOS 12.0, *) {
                return (f.pitch?.doubleValue ?? 0.0) * 180.0 / Double.pi
            }
            return 0.0
        }()
        let rollDeg = (f.roll?.doubleValue ?? 0.0) * 180.0 / Double.pi

        let facePxW = w * Double(iw)
        let facePxH = h * Double(ih)
        let leftEAR = computeEyeEAR(f.landmarks?.leftEye, faceW: facePxW, faceH: facePxH)
        let rightEAR = computeEyeEAR(f.landmarks?.rightEye, faceW: facePxW, faceH: facePxH)
        let rawMinEAR = min(leftEAR, rightEAR)
        let rawMaxEAR = max(leftEAR, rightEAR)

        // v2.3.1: Bù góc quay đầu (head-yaw > 0.35 rad) khi tính blinkScore & effectiveEAR
        // Khi chủ thể quay nghiêng 3/4, con mắt phía khuất bị thu hẹp phối cảnh -> ưu tiên con mắt rõ hơn và nới lỏng ngưỡng
        let absYaw = abs(yawRad)
        let effectiveEAR: Double
        let blinkScore: Double
        if absYaw > 0.85 {
            // Quay ngang hoàn toàn (> ~48°): không báo nhắm mắt oan
            effectiveEAR = rawMaxEAR
            blinkScore = 0.0
        } else if absYaw > 0.35 {
            // Góc nghiêng 3/4 (20°..48°): nới lỏng cho mắt khuất, dựa vào mắt phía trước (nhưng nếu cả 2 mắt nhắm thật thì rawMaxEAR vẫn thấp!)
            let yawRelax = min(1.0, (absYaw - 0.35) / 0.50)
            let blended = rawMinEAR * (1.0 - yawRelax * 0.75) + rawMaxEAR * (yawRelax * 0.75)
            effectiveEAR = round(max(rawMinEAR, blended) * 1000.0) / 1000.0
            let rawBlink = max(0.0, min(1.0, (0.28 - effectiveEAR) / 0.18))
            blinkScore = round(max(0.0, rawBlink - yawRelax * 0.22) * 1000.0) / 1000.0
        } else {
            // Nhìn thẳng hoặc cúi đầu: giữ chuẩn khắt khe trên cả 2 mắt
            effectiveEAR = rawMinEAR
            blinkScore = round(max(0.0, min(1.0, (0.28 - effectiveEAR) / 0.18)) * 1000.0) / 1000.0
        }

        // v2.3.1: Chấm độ nét mắt chuẩn 1:1 (không dính nền xóa phông bokeh)
        let eyeSharp = measureEyeAndFaceSharpness1to1(
            cg,
            faceTopLeftRect: topLeftRect,
            leftEye: f.landmarks?.leftEye,
            rightEye: f.landmarks?.rightEye
        )
        let sharp = eyeSharp > 0 ? eyeSharp : measureRegionSharpness(cg, normRect: topLeftRect, normSize: 256).score
        let exp = gray != nil ? measureExposure(gray!, normRect: topLeftRect) : (128.0, 0.0)

        // Extract compact face feature print for the top 4 largest faces (for Main Character clustering)
        var faceFeat: [Double]? = nil
        if idx < 4 && w * Double(iw) >= 28 && h * Double(ih) >= 28 {
            let padX = w * 0.15
            let padY = h * 0.15
            let cx = max(0, (x - padX) * Double(iw))
            let cy = max(0, (y - padY) * Double(ih))
            let cw = min(Double(iw) - cx, (w + padX * 2) * Double(iw))
            let ch = min(Double(ih) - cy, (h + padY * 2) * Double(ih))
            if let fCrop = cg.cropping(to: CGRect(x: cx, y: cy, width: max(16, cw), height: max(16, ch))) {
                faceFeat = extractFeaturePrint(for: fCrop)
            }
        }

        faces.append(FaceOut(
            x: round(x * 10000) / 10000,
            y: round(y * 10000) / 10000,
            w: round(w * 10000) / 10000,
            h: round(h * 10000) / 10000,
            quality: round(qual * 1000) / 1000,
            yawDeg: round(yawDeg * 10) / 10,
            pitchDeg: round(pitchDeg * 10) / 10,
            rollDeg: round(rollDeg * 10) / 10,
            leftEAR: leftEAR,
            rightEAR: rightEAR,
            minEAR: effectiveEAR,
            sharpness: sharp,
            avgLuma: exp.0,
            clippedWhitePct: exp.1,
            feature: faceFeat,
            eyeSharpness: sharp,
            headYawRad: round(yawRad * 1000) / 1000,
            blinkScore: blinkScore,
            detectedViaTile: cand.detectedViaTile
        ))
    }

    // 4. Whole-frame & background sharpness / exposure
    let frameSharpRes = measureRegionSharpness(cg, normRect: CGRect(x: 0.08, y: 0.08, width: 0.84, height: 0.84), normSize: 256)
    let bgSharp = gray != nil ? measureBackgroundSharpness(gray!, excludeRects: excludeRects) : 0.0
    let frameExp = gray != nil ? measureExposure(gray!, normRect: CGRect(x: 0, y: 0, width: 1, height: 1)) : (128.0, 0.0)
    let imgFeat = (imagePrintReq.results?.first as? VNFeaturePrintObservation).flatMap { compactFeaturePrint($0, dims: 64) }

    return ImageResult(
        id: item.id,
        ok: true,
        error: nil,
        width: iw,
        height: ih,
        persons: persons,
        faces: faces,
        bgSharpness: bgSharp,
        frameSharpness: frameSharpRes.score,
        motionAnisotropy: frameSharpRes.anisotropy,
        frameAvgLuma: frameExp.0,
        frameClippedWhitePct: frameExp.1,
        imageFeature: imgFeat,
        horizonAngleDeg: nil,
        horizonConfidence: nil
    )
}

// MARK: - Main Entry (CLI args OR --horizon <path> OR stdin JSON array)

let args = Array(CommandLine.arguments.dropFirst())

// v2.5.16: On-demand single-photo horizon detection (~15ms, never blocks bulk AI/thumbnail pipeline)
if args.count >= 2 && args[0] == "--horizon" {
    let targetPath = args[1]
    struct HorizonOut: Encodable {
        let angleDeg: Double?
        let confidence: Double?
    }
    var out = HorizonOut(angleDeg: nil, confidence: nil)
    if let cg = loadUprightCGImage(path: targetPath) {
        let horizonReq = VNDetectHorizonRequest()
        let handler = VNImageRequestHandler(cgImage: cg, orientation: .up, options: [:])
        try? handler.perform([horizonReq])
        if let hObs = horizonReq.results?.first {
            let conf = Double(hObs.confidence)
            let rawDeg = Double(hObs.angle) * 180.0 / Double.pi
            if conf >= 0.72 && abs(rawDeg) >= 0.4 && abs(rawDeg) <= 8.0 {
                out = HorizonOut(
                    angleDeg: round(rawDeg * 10.0) / 10.0,
                    confidence: round(conf * 1000.0) / 1000.0
                )
            }
        }
    }
    if let d = try? JSONEncoder().encode(out), let s = String(data: d, encoding: .utf8) {
        print(s)
    } else {
        print("{}")
    }
    exit(0)
}

var inputs: [InputItem] = []
if !args.isEmpty && args[0] != "--stdin" {
    for p in args {
        inputs.append(InputItem(id: p, path: p))
    }
} else {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    if !data.isEmpty {
        if let arr = try? JSONDecoder().decode([InputItem].self, from: data) {
            inputs = arr
        }
    }
}

guard !inputs.isEmpty else {
    print("[]")
    exit(0)
}

var results = [ImageResult?](repeating: nil, count: inputs.count)
let lock = NSLock()
let workers = min(6, inputs.count)
var nextIndex = 0

DispatchQueue.concurrentPerform(iterations: workers) { _ in
    while true {
        lock.lock()
        let idx = nextIndex
        if idx >= inputs.count {
            lock.unlock()
            break
        }
        nextIndex += 1
        lock.unlock()

        let res = autoreleasepool { analyzeOne(inputs[idx]) }
        lock.lock()
        results[idx] = res
        lock.unlock()
    }
}

let finalResults = results.compactMap { $0 }
let encoder = JSONEncoder()
if let outData = try? encoder.encode(finalResults), let str = String(data: outData, encoding: .utf8) {
    print(str)
} else {
    print("[]")
}
