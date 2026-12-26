import UIKit
import AVFoundation
import Vision
import ExpoModulesCore

public class DeriveFaceCaptureView: ExpoView, AVCaptureVideoDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate {
  private let captureSession = AVCaptureSession()
  private let videoOutput = AVCaptureVideoDataOutput()
  private let photoOutput = AVCapturePhotoOutput()
  private var previewLayer: AVCaptureVideoPreviewLayer?

  private let sessionQueue = DispatchQueue(label: "derive.face.sessionQueue")
  private let analysisQueue = DispatchQueue(label: "derive.face.analysisQueue")
  private let promiseQueue = DispatchQueue(label: "derive.face.promiseQueue")

  private var isSessionConfigured = false
  private var lastAnalysisTimestamp: CFTimeInterval = 0
  private let analysisThrottleInterval: CFTimeInterval = 0.12 // ~8 Hz

  private var pendingPhotoPromise: Promise?

  let onFrameMetrics = EventDispatcher()
  let onPhotoCaptured = EventDispatcher()

  private var isActive: Bool = true

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    setupView()
  }

  private func setupView() {
    backgroundColor = .black
    configureSession()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer?.frame = bounds
  }

  public func setTargetAngle(_ angle: String) {
  }

  public func setIsActive(_ active: Bool) {
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      self.isActive = active
      if !self.isSessionConfigured { return }
      if active && !self.captureSession.isRunning {
        self.captureSession.startRunning()
      } else if !active && self.captureSession.isRunning {
        self.captureSession.stopRunning()
      }
    }
  }

  private func configureSession() {
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      if self.isSessionConfigured { return }

      self.captureSession.beginConfiguration()
      self.captureSession.sessionPreset = .high

      // Add front-facing camera
      guard let frontCamera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front),
            let videoInput = try? AVCaptureDeviceInput(device: frontCamera),
            self.captureSession.canAddInput(videoInput) else {
        self.captureSession.commitConfiguration()
        return
      }
      self.captureSession.addInput(videoInput)

      // Add video data output for Vision frame analysis
      self.videoOutput.alwaysDiscardsLateVideoFrames = true
      self.videoOutput.videoSettings = [
        kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)
      ]
      self.videoOutput.setSampleBufferDelegate(self, queue: self.analysisQueue)

      if self.captureSession.canAddOutput(self.videoOutput) {
        self.captureSession.addOutput(self.videoOutput)
        if let connection = self.videoOutput.connection(with: .video) {
          connection.videoOrientation = .portrait
          connection.isVideoMirrored = true
        }
      }

      // Add photo output for still captures
      if self.captureSession.canAddOutput(self.photoOutput) {
        self.captureSession.addOutput(self.photoOutput)
      }

      self.captureSession.commitConfiguration()
      self.isSessionConfigured = true

      DispatchQueue.main.async {
        let layer = AVCaptureVideoPreviewLayer(session: self.captureSession)
        layer.videoGravity = .resizeAspectFill
        layer.frame = self.bounds
        if let connection = layer.connection {
          if connection.isVideoOrientationSupported {
            connection.videoOrientation = .portrait
          }
        }
        self.layer.addSublayer(layer)
        self.previewLayer = layer
      }

      if self.isActive {
        self.captureSession.startRunning()
      }
    }
  }

  // MARK: - AVCaptureVideoDataOutputSampleBufferDelegate
  public func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    let now = CACurrentMediaTime()
    guard now - lastAnalysisTimestamp >= analysisThrottleInterval else {
      return
    }
    lastAnalysisTimestamp = now

    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
      return
    }

    // Revision 3 reports continuous roll/yaw/pitch. Pitch: positive = nodding down.
    let faceRectRequest = VNDetectFaceRectanglesRequest()
    faceRectRequest.revision = VNDetectFaceRectanglesRequestRevision3
    let faceQualityRequest = VNDetectFaceCaptureQualityRequest()

    let handler = VNImageRequestHandler(cvPixelBuffer: pixelBuffer, orientation: .up, options: [:])

    do {
      try handler.perform([faceRectRequest, faceQualityRequest])

      guard let results = faceRectRequest.results, let face = results.first else {
        // No face detected in frame
        DispatchQueue.main.async { [weak self] in
          self?.onFrameMetrics([
            "hasFace": false
          ])
        }
        return
      }

      let bbox = face.boundingBox
      let centerX = bbox.midX
      let centerY = 1.0 - bbox.midY // Flip Y to match standard UI coordinate space
      let faceWidthRatio = bbox.width

      // Angles in degrees
      let yaw = (face.yaw?.doubleValue ?? 0.0) * 180.0 / .pi
      let roll = (face.roll?.doubleValue ?? 0.0) * 180.0 / .pi
      let pitch = (face.pitch?.doubleValue ?? 0.0) * 180.0 / .pi

      var quality = 0.5
      if let qualityResults = faceQualityRequest.results, let qFace = qualityResults.first {
        quality = Double(qFace.faceCaptureQuality ?? 0.5)
      }

      DispatchQueue.main.async { [weak self] in
        self?.onFrameMetrics([
          "hasFace": true,
          "yaw": yaw,
          "roll": roll,
          "pitch": pitch,
          "centerX": centerX,
          "centerY": centerY,
          "faceWidthRatio": faceWidthRatio,
          "captureQuality": quality
        ])
      }
    } catch {
      // Vision request failed gracefully
    }
  }

  // MARK: - Photo Capture
  private func reservePendingPhotoPromise(_ promise: Promise) -> Bool {
    return promiseQueue.sync {
      guard pendingPhotoPromise == nil else { return false }
      pendingPhotoPromise = promise
      return true
    }
  }

  private func takePendingPhotoPromise() -> Promise? {
    return promiseQueue.sync {
      let promise = pendingPhotoPromise
      pendingPhotoPromise = nil
      return promise
    }
  }

  public func takePhoto(promise: Promise) {
    sessionQueue.async { [weak self] in
      guard let self = self else {
        promise.reject("CAMERA_UNAVAILABLE", "Camera view is no longer active")
        return
      }
      guard self.isSessionConfigured,
            self.captureSession.isRunning,
            let connection = self.photoOutput.connection(with: .video),
            connection.isEnabled,
            connection.isActive else {
        promise.reject("NOT_READY", "Camera session is not ready to capture a photo")
        return
      }
      guard self.reservePendingPhotoPromise(promise) else {
        promise.reject("BUSY", "Photo capture already in progress")
        return
      }
      if connection.isVideoOrientationSupported {
        connection.videoOrientation = .portrait
      }
      if connection.isVideoMirroringSupported {
        connection.isVideoMirrored = true
      }
      let settings = AVCapturePhotoSettings()
      self.photoOutput.capturePhoto(with: settings, delegate: self)
    }
  }

  public func photoOutput(
    _ output: AVCapturePhotoOutput,
    didFinishProcessingPhoto photo: AVCapturePhoto,
    error: Error?
  ) {
    let promise = takePendingPhotoPromise()

    if let error = error {
      promise?.reject("CAPTURE_FAILED", error.localizedDescription)
      return
    }

    guard let photoData = photo.fileDataRepresentation() else {
      promise?.reject("NO_DATA", "Failed to retrieve photo file data")
      return
    }

    let fileName = "derive_face_\(UUID().uuidString).jpg"
    let tempDir = FileManager.default.temporaryDirectory
    let fileURL = tempDir.appendingPathComponent(fileName)

    do {
      try photoData.write(to: fileURL)
      let uriString = fileURL.absoluteString

      promise?.resolve(["uri": uriString])

      onPhotoCaptured(["uri": uriString])
    } catch {
      promise?.reject("WRITE_FAILED", error.localizedDescription)
    }
  }

  public override func removeFromSuperview() {
    super.removeFromSuperview()
    sessionQueue.async { [weak self] in
      guard let self = self else { return }
      if self.captureSession.isRunning {
        self.captureSession.stopRunning()
      }
    }
  }

  deinit {
    let session = captureSession
    sessionQueue.async {
      if session.isRunning {
        session.stopRunning()
      }
    }
  }
}
