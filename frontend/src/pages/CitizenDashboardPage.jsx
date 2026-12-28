import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  FilePlus2,
  History,
  IndianRupee,
  Leaf,
  MapPin,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { AppLayout } from "../components/AppLayout";
import { CameraCaptureModal } from "../components/CameraCaptureModal";
import { ErrorBanner, LoadingSpinner } from "../components/LoadingState";
import { StatCard } from "../components/StatCard";
import { PriorityBadge, StatusBadge } from "../components/StatusBadge";
import { useUserLocation } from "../context/LocationContext";
import { getApiErrorMessage } from "../services/api";
import { analyticsApi } from "../services/civicService";
import { formatDateTime } from "../utils/formatters";

export function CitizenDashboardPage() {
  const navigate = useNavigate();
  const { location: userLocation } = useUserLocation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await analyticsApi.citizenDashboard();
      setData(res);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to load citizen dashboard."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const summary = data?.summary || {};
  const rewards = data?.rewards || {};

  return (
    <AppLayout
      title="Citizen Accountability Dashboard"
      subtitle={
        userLocation?.shortLabel
          ? `Active location: ${userLocation.shortLabel} · Track your submitted civic issues, resolution confirmations, and Green Points`
          : "Track your submitted civic issues, resolution confirmations, and community impact"
      }
    >
      <div className="mb-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => setCameraOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
        >
          <Camera className="h-4 w-4" />
          Capture Civic Issue
        </button>
        <Link
          to="/citizen/report"
          className="inline-flex items-center gap-2 rounded-lg bg-civic-navy px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <FilePlus2 className="h-4 w-4" />
          Report a Complaint
        </Link>
        <Link
          to="/map"
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <MapPin className="h-4 w-4 text-civic-blue" />
          Verify Nearby Issues
        </Link>
      </div>

      <ErrorBanner message={error} onRetry={load} />

      {loading ? (
        <LoadingSpinner />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              title="Total Submitted"
              value={summary.total_complaints ?? 0}
              subtitle={`${summary.open_complaints ?? 0} currently active`}
              icon={ClipboardList}
              tone="navy"
            />
            <StatCard
              title="Awaiting Your Confirmation"
              value={data?.awaiting_confirmation ?? 0}
              subtitle="Review authority resolution evidence"
              icon={ShieldCheck}
              tone="orange"
            />
            <StatCard
              title="Closed & Confirmed"
              value={summary.closed_complaints ?? 0}
              subtitle={`${summary.resolution_rate_percent ?? 0}% resolution rate`}
              icon={CheckCircle2}
              tone="green"
            />
            <StatCard
              title="Community Verifications"
              value={data?.community_verifications_given ?? 0}
              subtitle="Neighborhood issues corroborated"
              icon={AlertTriangle}
              tone="blue"
            />
          </div>

          {/* Green Points Civic Rewards Summary */}
          <div className="mt-6 rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 via-white to-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                  <Leaf className="h-3.5 w-3.5" />
                  Green Points Rewards
                </div>
                <p className="text-xs text-slate-600">
                  Your contribution makes your neighbourhood better. Keep reporting genuine civic
                  issues and earn Green Points!
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  to="/citizen/rewards?tab=wallet"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  View Wallet
                </Link>
                <Link
                  to="/citizen/rewards?tab=history"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                >
                  <History className="h-3.5 w-3.5" />
                  Reward History
                </Link>
                <Link
                  to="/citizen/rewards?tab=redeem"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <IndianRupee className="h-3.5 w-3.5" />
                  Redeem Points
                </Link>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-emerald-100 bg-white p-3">
                <p className="text-[11px] font-semibold uppercase text-slate-500">
                  Green Points Balance
                </p>
                <p className="mt-1 text-xl font-bold tabular-nums text-emerald-700">
                  {(rewards.available_points ?? 0).toLocaleString()} GP
                </p>
              </div>
              <div className="rounded-lg border border-emerald-100 bg-white p-3">
                <p className="text-[11px] font-semibold uppercase text-slate-500">
                  Pending Points
                </p>
                <p className="mt-1 text-xl font-bold tabular-nums text-amber-600">
                  {(rewards.pending_points ?? 0).toLocaleString()} GP
                </p>
              </div>
              <div className="rounded-lg border border-emerald-100 bg-white p-3">
                <p className="text-[11px] font-semibold uppercase text-slate-500">
                  Estimated Redeemable
                </p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">
                  ₹{rewards.estimated_redeemable_value ?? "0.00"}
                </p>
              </div>
              <div className="rounded-lg border border-emerald-100 bg-white p-3">
                <p className="text-[11px] font-semibold uppercase text-slate-500">
                  Rewarded Reports
                </p>
                <p className="mt-1 text-xl font-bold tabular-nums text-civic-navy">
                  {rewards.valid_complaints_count ?? 0}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-8 rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">
                Recent Submissions
              </h2>
              <Link
                to="/citizen/complaints"
                className="text-xs font-semibold text-civic-blue hover:underline"
              >
                View All →
              </Link>
            </div>

            {!data?.recent_complaints?.length ? (
              <div className="p-8 text-center text-sm text-slate-500">
                You have not submitted any complaints yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Reference</th>
                      <th className="px-5 py-3">Issue Title</th>
                      <th className="px-5 py-3">Category</th>
                      <th className="px-5 py-3">Priority</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3">Submitted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recent_complaints.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-civic-navy">
                          <Link
                            to={`/complaints/${c.id}`}
                            className="hover:underline"
                          >
                            {c.reference_id}
                          </Link>
                        </td>
                        <td className="px-5 py-3 font-medium text-slate-900">
                          <Link
                            to={`/complaints/${c.id}`}
                            className="hover:text-civic-blue"
                          >
                            {c.title}
                          </Link>
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600">
                          {c.category__name}
                        </td>
                        <td className="px-5 py-3">
                          <PriorityBadge
                            level={c.priority_level}
                            score={c.priority_score}
                          />
                        </td>
                        <td className="px-5 py-3">
                          <StatusBadge status={c.status} />
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5" />
                            {formatDateTime(c.created_at)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCaptureComplete={(evidence) => {
          setCameraOpen(false);
          navigate("/citizen/report", { state: { capturedEvidence: evidence } });
        }}
      />
    </AppLayout>
  );
}
