import React, { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ExternalLink,
  Leaf,
  Link2,
  Lock,
  MapPin,
  RotateCcw,
  Sparkles,
  Unlock,
  Upload,
} from "lucide-react";
import { AppLayout } from "../components/AppLayout";
import {
  CameraCaptureModal,
  GPS_ACCURACY_THRESHOLD_METERS,
} from "../components/CameraCaptureModal";
import { CivicMap } from "../components/CivicMap";
import { ErrorBanner } from "../components/LoadingState";
import { Modal } from "../components/Modal";
import { PriorityBadge, StatusBadge } from "../components/StatusBadge";
import { getApiErrorMessage } from "../services/api";
import { complaintsApi, metaApi } from "../services/civicService";

const DRAFT_STORAGE_KEY = "civicpulse_complaint_draft";

export function ReportIssuePage() {
  const navigate = useNavigate();
  const routeLocation = useLocation();

  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState(() => {
    try {
      const saved = sessionStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore storage errors
    }
    return {
      title: "",
      description: "",
      category: "",
      suggested_address: "",
      ward: "",
      location_type: "RESIDENTIAL",
      near_sensitive_zone: false,
      duplicate_of: "",
    };
  });

  const [capturedEvidence, setCapturedEvidence] = useState(
    () => routeLocation.state?.capturedEvidence || null
  );
  const [manualOverride, setManualOverride] = useState(null);
  const [allowManualAdjust, setAllowManualAdjust] = useState(false);

  const [extraFiles, setExtraFiles] = useState([]);
  const [aiResult, setAiResult] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);

  const [duplicates, setDuplicates] = useState([]);
  const [duplicatePopupOpen, setDuplicatePopupOpen] = useState(false);
  const [checkingDups, setCheckingDups] = useState(false);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(form));
    } catch {
      // ignore
    }
  }, [form]);

  useEffect(() => {
    metaApi
      .getCategories()
      .then((cats) => {
        setCategories(cats);
        if (cats.length && !form.category) {
          setForm((prev) => ({ ...prev, category: String(cats[0].id) }));
        }
      })
      .catch((err) => setError(getApiErrorMessage(err, "Failed to load issue categories.")));
  }, []);

  const activeLat = manualOverride ? manualOverride.latitude : capturedEvidence?.latitude;
  const activeLng = manualOverride ? manualOverride.longitude : capturedEvidence?.longitude;

  const runDuplicateCheck = useCallback(
    async (categoryId, lat, lng, openPopupOnMatch = true) => {
      if (!categoryId || lat == null || lng == null) return;
      setCheckingDups(true);
      try {
        const res = await complaintsApi.checkDuplicates({
          category: Number(categoryId),
          photo_latitude: Number(lat),
          photo_longitude: Number(lng),
        });
        const matches = res.matches || [];
        setDuplicates(matches);
        if (matches.length > 0 && openPopupOnMatch) {
          setDuplicatePopupOpen(true);
        }
      } catch {
        // non-blocking
      } finally {
        setCheckingDups(false);
      }
    },
    []
  );

  useEffect(() => {
    if (capturedEvidence && form.category) {
      runDuplicateCheck(form.category, activeLat, activeLng, true);
    }
  }, [capturedEvidence, form.category, activeLat, activeLng, runDuplicateCheck]);

  const handleCaptureComplete = (evidence) => {
    setCapturedEvidence(evidence);
    setManualOverride(null);
    setAllowManualAdjust(false);
    setCameraOpen(false);
    if (!form.ward && evidence.shortLabel) {
      setForm((prev) => ({ ...prev, ward: evidence.shortLabel }));
    }
  };

  const handleAiAnalyze = async () => {
    if (!form.title.trim() && !form.description.trim()) {
      setError("Enter a title or description before running AI classification.");
      return;
    }
    setError("");
    setAnalyzing(true);
    try {
      const res = await complaintsApi.analyze({
        title: form.title,
        description: form.description,
      });
      setAiResult(res);
      if (res.suggested_category_id) {
        setForm((prev) => ({
          ...prev,
          category: String(res.suggested_category_id),
        }));
      }
    } catch (err) {
      setError(getApiErrorMessage(err, "Classification suggestion failed."));
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!capturedEvidence?.file || activeLat == null || activeLng == null) {
      setError(
        "Please capture a GPS-verified photograph at the civic issue location before submitting."
      );
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("title", form.title.trim());
      fd.append("description", form.description.trim());
      fd.append("category", form.category);
      fd.append("require_gps_photo", "true");
      fd.append("photo_latitude", String(activeLat));
      fd.append("photo_longitude", String(activeLng));
      fd.append("latitude", String(activeLat));
      fd.append("longitude", String(activeLng));
      if (capturedEvidence.accuracy != null) {
        fd.append("gps_accuracy", String(capturedEvidence.accuracy));
      }
      if (capturedEvidence.capturedAt) {
        fd.append("photo_captured_at", capturedEvidence.capturedAt);
      }
      if (capturedEvidence.captureSessionId) {
        fd.append("capture_session_id", capturedEvidence.captureSessionId);
      }
      if (!manualOverride && capturedEvidence.address) {
        fd.append("address", capturedEvidence.address);
      }
      if (form.suggested_address.trim()) {
        fd.append("suggested_address", form.suggested_address.trim());
      }
      if (manualOverride) {
        fd.append("manually_adjusted", "true");
      }
      fd.append("ward", form.ward.trim());
      fd.append("location_type", form.location_type);
      fd.append("near_sensitive_zone", form.near_sensitive_zone ? "true" : "false");
      if (form.duplicate_of) {
        fd.append("duplicate_of", form.duplicate_of);
      }

      fd.append("primary_image", capturedEvidence.file);
      extraFiles.forEach((f) => fd.append("uploaded_images", f));

      const created = await complaintsApi.create(fd);
      sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      navigate(`/complaints/${created.id}`);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to submit complaint."));
    } finally {
      setSubmitting(false);
    }
  };

  const isVerifiedPhotoLoc =
    capturedEvidence &&
    !manualOverride &&
    (capturedEvidence.accuracy == null ||
      capturedEvidence.accuracy <= GPS_ACCURACY_THRESHOLD_METERS);

  return (
    <AppLayout
      title="Report a Civic Issue"
      subtitle="Enter issue details from anywhere, then capture a GPS-verified photograph at the actual problem location"
    >
      <div className="mb-4 space-y-3">
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
          <Leaf className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>
            <strong>Green Points &amp; Location Policy:</strong> Your complaint details are saved
            as a draft while you travel to the site. A supporting photograph captured with live GPS
            at the issue location is required to submit. Duplicate, invalid, or spam submissions
            earn <strong>0 GP</strong>.
          </span>
        </div>
        <ErrorBanner message={error} />
      </div>

      <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-12">
        {/* Left: Step 1 — Complaint Details (fillable from anywhere) */}
        <div className="space-y-5 lg:col-span-7">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                1. Issue Details (Enter From Anywhere)
              </h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                Draft auto-saved
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600">
                Issue Title
              </label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Open manhole near City School crossing"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-civic-blue focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600">
                Detailed Description
              </label>
              <textarea
                rows={4}
                required
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Describe severity, hazards, traffic/pedestrian exposure, and landmarks..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-civic-blue focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleAiAnalyze}
                disabled={analyzing}
                className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-civic-blue hover:bg-blue-100 disabled:opacity-60"
              >
                <Sparkles className="h-4 w-4" />
                {analyzing ? "Analyzing..." : "Suggest Category & Department"}
              </button>
              <span className="text-xs text-slate-500">
                Uses Gemini API when configured, or deterministic rule engine fallback.
              </span>
            </div>

            {aiResult && (
              <div className="rounded-lg border border-blue-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-civic-navy">
                    Recommended: {aiResult.suggested_category_name} →{" "}
                    {aiResult.suggested_department_name}
                  </span>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 border border-slate-200">
                    Source: {aiResult.analysis_source}
                  </span>
                </div>
                <p className="text-slate-600">{aiResult.explanation}</p>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Issue Category
                </label>
                <select
                  required
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name} ({cat.department_name})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Exposure Zone Type
                </label>
                <select
                  value={form.location_type}
                  onChange={(e) => setForm({ ...form, location_type: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="RESIDENTIAL">Residential Area</option>
                  <option value="MAIN_ROAD">Main Road / Arterial Junction</option>
                  <option value="SCHOOL_HOSPITAL">Near School / Hospital</option>
                  <option value="COMMERCIAL">Commercial / Market Zone</option>
                  <option value="INDUSTRIAL">Industrial Zone</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Suggested Landmark / Address Note (Optional)
                </label>
                <input
                  type="text"
                  value={form.suggested_address}
                  onChange={(e) =>
                    setForm({ ...form, suggested_address: e.target.value })
                  }
                  placeholder="e.g. Opposite Metro Pillar 42"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Stored separately; does not override verified photo GPS coordinates.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Municipal Ward / Zone (Optional)
                </label>
                <input
                  type="text"
                  value={form.ward}
                  onChange={(e) => setForm({ ...form, ward: e.target.value })}
                  placeholder="Auto-filled from photo GPS or enter ward"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={form.near_sensitive_zone}
                onChange={(e) =>
                  setForm({ ...form, near_sensitive_zone: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-300 text-civic-blue"
              />
              Located near a school, hospital, transit hub, or high-footfall crossing
            </label>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Additional Supporting Angles (Optional)
            </h2>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-center hover:border-civic-blue">
              <Upload className="h-5 w-5 text-slate-400" />
              <span className="mt-1.5 text-xs font-medium text-slate-700">
                Attach extra context photos (primary GPS-verified camera photo is required on the right)
              </span>
              <input
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp"
                onChange={(e) => setExtraFiles(Array.from(e.target.files || []))}
                className="hidden"
              />
            </label>
            {extraFiles.length > 0 && (
              <ul className="space-y-1 text-xs text-slate-600">
                {extraFiles.map((f, i) => (
                  <li key={i}>
                    • {f.name} ({(f.size / 1024).toFixed(0)} KB)
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Right: Step 2 — At-Site In-App Camera & GPS Verification */}
        <div className="space-y-5 lg:col-span-5">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                2. Capture Photo at Issue Location
              </h2>
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Camera className="h-4 w-4" />
                {capturedEvidence ? "Retake Camera Photo" : "Open In-App Camera"}
              </button>
            </div>

            {!capturedEvidence ? (
              <div className="rounded-xl border-2 border-dashed border-emerald-200 bg-emerald-50/40 p-6 text-center space-y-3">
                <Camera className="mx-auto h-9 w-9 text-emerald-600" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    GPS-Verified Photo Required
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Travel to the actual civic issue site and open the in-app camera. GPS
                    coordinates, accuracy, and capture timestamp are recorded automatically when you
                    take the photo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-civic-navy px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Camera className="h-4 w-4" />
                  Capture Civic Issue Photo
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
                  <img
                    src={capturedEvidence.previewUrl}
                    alt="Captured complaint evidence"
                    className="max-h-56 w-full object-contain"
                  />
                </div>

                <div
                  className={`rounded-xl border p-4 text-xs space-y-2 ${
                    manualOverride
                      ? "border-amber-300 bg-amber-50"
                      : isVerifiedPhotoLoc
                      ? "border-emerald-200 bg-emerald-50"
                      : "border-amber-200 bg-amber-50"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                      {manualOverride ? (
                        <>
                          <AlertTriangle className="h-4 w-4 text-amber-600" />
                          Manually Adjusted (Unverified)
                        </>
                      ) : isVerifiedPhotoLoc ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          Photo Location Verified
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="h-4 w-4 text-amber-600" />
                          Low GPS Accuracy Warning
                        </>
                      )}
                    </span>

                    <button
                      type="button"
                      onClick={() => setCameraOpen(true)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Retry Capture
                    </button>
                  </div>

                  <div className="space-y-1 text-slate-700">
                    <p>
                      <strong>Detected Address:</strong>{" "}
                      {manualOverride
                        ? "Adjusted manually on map (unverified)"
                        : capturedEvidence.address}
                    </p>
                    <p className="font-mono">
                      <strong>Coordinates:</strong> {activeLat}, {activeLng}
                    </p>
                    <p>
                      <strong>GPS Accuracy:</strong>{" "}
                      {capturedEvidence.accuracy != null
                        ? `±${capturedEvidence.accuracy} m`
                        : "Unavailable"}
                      {" · "}
                      <strong>Captured:</strong>{" "}
                      {new Date(capturedEvidence.capturedAt).toLocaleString()}
                    </p>
                  </div>

                  {!isVerifiedPhotoLoc && !manualOverride && (
                    <p className="text-[11px] font-medium text-amber-900">
                      Location accuracy is low (±{capturedEvidence.accuracy}m &gt;{" "}
                      {GPS_ACCURACY_THRESHOLD_METERS}m). Consider retrying capture outdoors for
                      verified accuracy.
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1 font-semibold text-slate-700">
                      {allowManualAdjust ? (
                        <Unlock className="h-3.5 w-3.5 text-amber-600" />
                      ) : (
                        <Lock className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                      Issue Pin on Map
                    </span>
                    <button
                      type="button"
                      onClick={() => setAllowManualAdjust((v) => !v)}
                      className="text-[11px] font-semibold text-civic-blue hover:underline"
                    >
                      {allowManualAdjust
                        ? "Lock to Photo GPS"
                        : "Adjust Pin Manually (Marks Unverified)"}
                    </button>
                  </div>

                  <CivicMap
                    height="220px"
                    selectable={allowManualAdjust}
                    selectedPosition={[Number(activeLat), Number(activeLng)]}
                    onSelectLocation={(lat, lng) => {
                      if (!allowManualAdjust) return;
                      setManualOverride({ latitude: lat, longitude: lng });
                    }}
                  />
                </div>
              </div>
            )}

            {checkingDups && (
              <p className="text-xs text-slate-500">
                Checking nearby complaints using Haversine duplicate detection...
              </p>
            )}

            {duplicates.length > 0 && (
              <div className="space-y-2 rounded-lg border border-orange-200 bg-orange-50 p-3">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-orange-900">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" />
                    The problem already exists ({duplicates.length} nearby match)
                  </span>
                </div>
                {duplicates.map((d) => (
                  <div
                    key={d.id}
                    className="rounded border border-orange-200 bg-white p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-civic-navy">
                        {d.reference_id} ({d.distance_meters}m away)
                      </span>
                      <PriorityBadge level={d.priority_level} />
                    </div>
                    <p className="font-medium text-slate-900">{d.title}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <StatusBadge status={d.status} />
                      <div className="flex items-center gap-2">
                        <Link
                          to={`/complaints/${d.id}`}
                          className="inline-flex items-center gap-1 font-semibold text-civic-blue hover:underline"
                        >
                          View / Support <ExternalLink className="h-3 w-3" />
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              duplicate_of:
                                prev.duplicate_of === String(d.id) ? "" : String(d.id),
                            }))
                          }
                          className={`inline-flex items-center gap-1 rounded px-2 py-1 font-semibold ${
                            form.duplicate_of === String(d.id)
                              ? "bg-civic-navy text-white"
                              : "border border-slate-300 bg-slate-50 text-slate-700"
                          }`}
                        >
                          <Link2 className="h-3 w-3" />
                          {form.duplicate_of === String(d.id) ? "Linked" : "Link Duplicate"}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !capturedEvidence}
              className="w-full rounded-lg bg-civic-navy px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "Submitting Verified Complaint..." : "Confirm & Submit Complaint"}
            </button>
          </div>
        </div>
      </form>

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCaptureComplete={handleCaptureComplete}
      />

      <Modal
        open={duplicatePopupOpen}
        title="The problem already exists."
        onClose={() => setDuplicatePopupOpen(false)}
      >
        <div className="space-y-3 text-xs">
          <p className="text-slate-600">
            An existing unresolved complaint in the same category was found near your captured
            photo location. You can view and verify/support the existing issue instead of creating a
            duplicate report (duplicate reports earn 0 Green Points).
          </p>
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {duplicates.map((d) => (
              <div
                key={d.id}
                className="rounded-lg border border-orange-200 bg-orange-50/50 p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-civic-navy">
                    {d.reference_id} · {d.distance_meters}m away
                  </span>
                  <StatusBadge status={d.status} />
                </div>
                <p className="text-sm font-semibold text-slate-900">{d.title}</p>
                <p className="text-slate-600 flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  {d.address}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link
                    to={`/complaints/${d.id}`}
                    className="rounded-lg bg-civic-blue px-3 py-1.5 font-semibold text-white hover:bg-blue-700"
                  >
                    View &amp; Support Existing Issue
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setForm((prev) => ({ ...prev, duplicate_of: String(d.id) }));
                      setDuplicatePopupOpen(false);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Link &amp; Continue
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-end border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={() => setDuplicatePopupOpen(false)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-600 hover:bg-slate-50"
            >
              Dismiss
            </button>
          </div>
        </div>
      </Modal>
    </AppLayout>
  );
}
