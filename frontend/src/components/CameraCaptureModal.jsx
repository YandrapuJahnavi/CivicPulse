import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crosshair,
  MapPin,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  X,
} from "lucide-react";
import { complaintsApi } from "../services/civicService";

export const GPS_ACCURACY_THRESHOLD_METERS = 30;

function stopStreamTracks(stream) {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // ignore track stop errors
    }
  });
}

export function CameraCaptureModal({ open, onClose, onCaptureComplete }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);

  const [facingMode, setFacingMode] = useState("environment");
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [cameraState, setCameraState] = useState("idle"); // idle | starting | live | captured | error
  const [cameraError, setCameraError] = useState("");

  const [capturedImageUrl, setCapturedImageUrl] = useState("");
  const [capturedFile, setCapturedFile] = useState(null);

  const [gpsState, setGpsState] = useState("idle"); // idle | detecting | verified | low_accuracy | denied | unavailable | error
  const [gpsMessage, setGpsMessage] = useState("");
  const [gpsData, setGpsData] = useState(null);
  const [busyCapture, setBusyCapture] = useState(false);

  const cleanupCamera = useCallback(() => {
    if (streamRef.current) {
      stopStreamTracks(streamRef.current);
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupCamera();
      if (capturedImageUrl) {
        URL.revokeObjectURL(capturedImageUrl);
      }
    };
  }, [cleanupCamera, capturedImageUrl]);

  const startCamera = useCallback(
    async (requestedFacing = facingMode) => {
      cleanupCamera();
      setCameraError("");

      if (!window.isSecureContext && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
        setCameraState("error");
        setCameraError(
          "Camera and GPS capture require a secure HTTPS connection (except localhost)."
        );
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraState("error");
        setCameraError("Camera API is not supported in this browser or device.");
        return;
      }

      setCameraState("starting");
      try {
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: requestedFacing },
              width: { ideal: 1280 },
              height: { ideal: 960 },
            },
            audio: false,
          });
        } catch {
          // Fallback to default camera if ideal facingMode fails on desktop/emulators
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState("live");

        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === "videoinput");
          setHasMultipleCameras(videoInputs.length > 1);
        }
      } catch (err) {
        setCameraState("error");
        if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
          setCameraError("Camera permission is required to capture complaint evidence.");
        } else if (err?.name === "NotFoundError" || err?.name === "DevicesNotFoundError") {
          setCameraError("No camera device was found on this device.");
        } else {
          setCameraError(
            "Unable to access the device camera. Check browser permissions and close other apps using the camera."
          );
        }
      }
    },
    [cleanupCamera, facingMode]
  );

  useEffect(() => {
    if (open) {
      setCapturedFile(null);
      setGpsData(null);
      setGpsState("idle");
      setGpsMessage("");
      if (capturedImageUrl) {
        URL.revokeObjectURL(capturedImageUrl);
        setCapturedImageUrl("");
      }
      startCamera(facingMode);
    } else {
      cleanupCamera();
      setCameraState("idle");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const captureGpsAndReverseGeocode = useCallback(async () => {
    if (!navigator.geolocation) {
      setGpsState("unavailable");
      setGpsMessage(
        "GPS is unavailable on this browser/device. Cannot verify photo capture location."
      );
      return null;
    }

    setGpsState("detecting");
    setGpsMessage("Detecting your current location...");

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const latitude = Number(pos.coords.latitude.toFixed(6));
          const longitude = Number(pos.coords.longitude.toFixed(6));
          const accuracy = Math.round(pos.coords.accuracy || 0);
          const capturedAt = new Date().toISOString();

          let geo = null;
          let sessionRes = null;
          try {
            const [g, s] = await Promise.all([
              complaintsApi.reverseGeocode(latitude, longitude).catch(() => null),
              complaintsApi.createCaptureSession().catch(() => null),
            ]);
            geo = g;
            sessionRes = s;
          } catch {
            // handled cleanly below
          }

          const payload = {
            latitude,
            longitude,
            accuracy,
            capturedAt,
            address: geo?.display_name || `Lat ${latitude.toFixed(6)}, Lng ${longitude.toFixed(6)}`,
            shortLabel: geo?.short_label || geo?.city || "",
            city: geo?.city || "",
            captureSessionId: sessionRes?.capture_session_id || "",
          };

          setGpsData(payload);
          if (accuracy > GPS_ACCURACY_THRESHOLD_METERS) {
            setGpsState("low_accuracy");
            setGpsMessage("Location accuracy is low. Please retry before submitting.");
          } else {
            setGpsState("verified");
            setGpsMessage("Photo location captured successfully.");
          }
          resolve(payload);
        },
        (geoErr) => {
          setGpsData(null);
          if (geoErr?.code === 1) {
            setGpsState("denied");
            setGpsMessage(
              "Location permission is required to capture a GPS-associated complaint photo. Please enable location access and try again."
            );
          } else if (geoErr?.code === 2) {
            setGpsState("unavailable");
            setGpsMessage("GPS signal is unavailable. Move outdoors or retry location detection.");
          } else {
            setGpsState("error");
            setGpsMessage("Location detection timed out. Please retry location detection.");
          }
          resolve(null);
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0,
        }
      );
    });
  }, []);

  const handleCapturePhoto = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || busyCapture) return;

    setBusyCapture(true);
    try {
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(video, 0, 0, width, height);

      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.9)
      );
      if (!blob) {
        setCameraError("Failed to capture image frame. Please try again.");
        setBusyCapture(false);
        return;
      }

      const file = new File([blob], `civic_issue_${Date.now()}.jpg`, {
        type: "image/jpeg",
      });
      if (capturedImageUrl) {
        URL.revokeObjectURL(capturedImageUrl);
      }
      const previewUrl = URL.createObjectURL(blob);
      setCapturedFile(file);
      setCapturedImageUrl(previewUrl);
      cleanupCamera();
      setCameraState("captured");

      // Capture GPS coordinates synchronously at photo capture time
      await captureGpsAndReverseGeocode();
    } finally {
      setBusyCapture(false);
    }
  };

  const handleRetake = () => {
    if (capturedImageUrl) {
      URL.revokeObjectURL(capturedImageUrl);
      setCapturedImageUrl("");
    }
    setCapturedFile(null);
    setGpsData(null);
    setGpsState("idle");
    setGpsMessage("");
    startCamera(facingMode);
  };

  const handleSwitchCamera = () => {
    const next = facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);
    startCamera(next);
  };

  const handleContinue = () => {
    if (!capturedFile || !gpsData) return;
    cleanupCamera();
    onCaptureComplete({
      file: capturedFile,
      previewUrl: capturedImageUrl,
      latitude: gpsData.latitude,
      longitude: gpsData.longitude,
      accuracy: gpsData.accuracy,
      capturedAt: gpsData.capturedAt,
      address: gpsData.address,
      shortLabel: gpsData.shortLabel,
      city: gpsData.city,
      captureSessionId: gpsData.captureSessionId,
      isLowAccuracy: gpsState === "low_accuracy",
    });
  };

  const handleClose = () => {
    cleanupCamera();
    onClose();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-civic-blue" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                Capture Civic Issue Evidence
              </h2>
              <p className="text-[11px] text-slate-500">
                GPS coordinates &amp; timestamp are captured when you press Capture Photo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            aria-label="Close camera"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Live Camera Preview or Error or Captured Photo */}
          {cameraState === "error" ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center space-y-3">
              <AlertTriangle className="mx-auto h-8 w-8 text-rose-600" />
              <p className="text-sm font-semibold text-rose-900">{cameraError}</p>
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-civic-navy px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Camera Access
              </button>
            </div>
          ) : cameraState === "captured" && capturedImageUrl ? (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
              <img
                src={capturedImageUrl}
                alt="Captured civic issue preview"
                className="max-h-[340px] w-full object-contain"
              />
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="max-h-[360px] w-full object-cover"
              />
              {cameraState === "starting" && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-900/70 text-xs font-medium text-white">
                  Starting camera ({facingMode === "environment" ? "Rear" : "Front"})...
                </div>
              )}
              {cameraState === "live" && (
                <div className="absolute left-3 top-3 rounded-full bg-slate-900/75 px-2.5 py-1 text-[11px] font-medium text-white">
                  {facingMode === "environment" ? "Rear Camera" : "Front Camera"}
                </div>
              )}
            </div>
          )}

          <canvas ref={canvasRef} className="hidden" />

          {/* GPS Status & Location Telemetry */}
          {cameraState === "captured" && (
            <div
              className={`rounded-xl border p-4 text-xs space-y-2 ${
                gpsState === "verified"
                  ? "border-emerald-200 bg-emerald-50"
                  : gpsState === "low_accuracy"
                  ? "border-amber-200 bg-amber-50"
                  : gpsState === "detecting"
                  ? "border-blue-200 bg-blue-50"
                  : "border-rose-200 bg-rose-50"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  {gpsState === "verified" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : gpsState === "detecting" ? (
                    <Crosshair className="h-4 w-4 animate-pulse text-civic-blue" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                  )}
                  {gpsMessage}
                </span>

                {gpsState === "verified" && (
                  <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold uppercase text-white">
                    Photo Location Verified
                  </span>
                )}
              </div>

              {gpsData && (
                <div className="grid gap-1.5 rounded-lg border border-white/80 bg-white/80 p-3 text-xs text-slate-700 sm:grid-cols-2">
                  <div className="sm:col-span-2 flex items-start gap-1.5">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-civic-blue" />
                    <span>
                      <strong>Detected Address:</strong> {gpsData.address}
                    </span>
                  </div>
                  <div>
                    <strong>Latitude:</strong>{" "}
                    <span className="font-mono">{gpsData.latitude}</span>
                  </div>
                  <div>
                    <strong>Longitude:</strong>{" "}
                    <span className="font-mono">{gpsData.longitude}</span>
                  </div>
                  <div>
                    <strong>GPS Accuracy:</strong>{" "}
                    <span
                      className={`font-mono font-semibold ${
                        gpsData.accuracy <= GPS_ACCURACY_THRESHOLD_METERS
                          ? "text-emerald-700"
                          : "text-amber-700"
                      }`}
                    >
                      ±{gpsData.accuracy} m
                    </span>
                  </div>
                  <div>
                    <strong>Captured At:</strong>{" "}
                    {new Date(gpsData.capturedAt).toLocaleString()}
                  </div>
                </div>
              )}

              {gpsState !== "detecting" && gpsState !== "verified" && (
                <button
                  type="button"
                  onClick={captureGpsAndReverseGeocode}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-civic-blue" />
                  Retry Location Detection
                </button>
              )}
            </div>
          )}

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
            {cameraState === "live" || cameraState === "starting" ? (
              <>
                <div>
                  {hasMultipleCameras && (
                    <button
                      type="button"
                      onClick={handleSwitchCamera}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <SwitchCamera className="h-4 w-4" />
                      Switch Camera
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={cameraState !== "live" || busyCapture}
                    onClick={handleCapturePhoto}
                    className="inline-flex items-center gap-2 rounded-lg bg-civic-navy px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Camera className="h-4 w-4" />
                    {busyCapture ? "Capturing..." : "Capture Photo"}
                  </button>
                </div>
              </>
            ) : cameraState === "captured" ? (
              <>
                <button
                  type="button"
                  onClick={handleRetake}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  Retake
                </button>
                <div className="flex items-center gap-2">
                  {gpsData && gpsState === "low_accuracy" && (
                    <button
                      type="button"
                      onClick={captureGpsAndReverseGeocode}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Retry GPS
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!gpsData || gpsState === "detecting"}
                    onClick={handleContinue}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Continue
                  </button>
                </div>
              </>
            ) : (
              <div className="ml-auto">
                <button
                  type="button"
                  onClick={handleClose}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
