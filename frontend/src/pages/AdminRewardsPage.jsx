import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Coins,
  History,
  IndianRupee,
  Search,
  Settings,
  ShieldAlert,
  Users,
} from "lucide-react";
import { AppLayout } from "../components/AppLayout";
import { EmptyState, ErrorBanner, LoadingSpinner } from "../components/LoadingState";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { StatCard } from "../components/StatCard";
import { RedemptionStatusBadge } from "../components/StatusBadge";
import { getApiErrorMessage } from "../services/api";
import { adminRewardsApi } from "../services/civicService";
import { formatDateTime } from "../utils/formatters";

export function AdminRewardsPage() {
  const [activeTab, setActiveTab] = useState("redemptions");
  const [overview, setOverview] = useState(null);
  const [walletPage, setWalletPage] = useState(1);
  const [walletSearch, setWalletSearch] = useState("");

  const [redemptions, setRedemptions] = useState(null);
  const [redemptionPage, setRedemptionPage] = useState(1);
  const [redemptionStatus, setRedemptionStatus] = useState("");

  const [transactions, setTransactions] = useState(null);
  const [txPage, setTxPage] = useState(1);
  const [txType, setTxType] = useState("");

  const [auditLogs, setAuditLogs] = useState(null);
  const [auditPage, setAuditPage] = useState(1);

  const [suspicious, setSuspicious] = useState([]);
  const [configForm, setConfigForm] = useState({
    points_per_valid_complaint: 50,
    points_per_rupee: "10.00",
    minimum_redemption_points: 1000,
    redemptions_enabled: true,
    payout_mechanism_approved: true,
    payout_mechanism_name: "",
  });

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // Modals
  const [rejectModal, setRejectModal] = useState({ open: false, req: null, reason: "" });
  const [payModal, setPayModal] = useState({
    open: false,
    req: null,
    payment_reference: "",
    admin_notes: "",
  });
  const [suspendModal, setSuspendModal] = useState({
    open: false,
    wallet: null,
    suspend: true,
    reason: "",
  });
  const [reverseForm, setReverseForm] = useState({ complaintId: "", reason: "" });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const ovParams = { page: walletPage };
      if (walletSearch.trim()) ovParams.search = walletSearch.trim();

      const redParams = { page: redemptionPage };
      if (redemptionStatus) redParams.status = redemptionStatus;

      const txParams = { page: txPage };
      if (txType) txParams.transaction_type = txType;

      const [ov, reds, txs, logs, susp] = await Promise.all([
        adminRewardsApi.overview(ovParams),
        adminRewardsApi.redemptions(redParams),
        adminRewardsApi.transactions(txParams),
        adminRewardsApi.auditLogs({ page: auditPage }),
        adminRewardsApi.suspicious(),
      ]);

      setOverview(ov);
      if (ov.configuration) {
        setConfigForm({
          points_per_valid_complaint: ov.configuration.points_per_valid_complaint,
          points_per_rupee: ov.configuration.points_per_rupee,
          minimum_redemption_points: ov.configuration.minimum_redemption_points,
          redemptions_enabled: ov.configuration.redemptions_enabled,
          payout_mechanism_approved: ov.configuration.payout_mechanism_approved,
          payout_mechanism_name: ov.configuration.payout_mechanism_name || "",
        });
      }
      setRedemptions(reds);
      setTransactions(txs);
      setAuditLogs(logs);
      setSuspicious(susp.results || []);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to load reward management data."));
    } finally {
      setLoading(false);
    }
  }, [walletPage, walletSearch, redemptionPage, redemptionStatus, txPage, txType, auditPage]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const runAction = async (fn, msg) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
      setMessage(msg);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = (e) => {
    e.preventDefault();
    runAction(
      () =>
        adminRewardsApi.updateConfig({
          points_per_valid_complaint: Number(configForm.points_per_valid_complaint),
          points_per_rupee: configForm.points_per_rupee,
          minimum_redemption_points: Number(configForm.minimum_redemption_points),
          redemptions_enabled: configForm.redemptions_enabled,
          payout_mechanism_approved: configForm.payout_mechanism_approved,
          payout_mechanism_name: configForm.payout_mechanism_name,
        }),
      "Green Points reward configuration updated and logged."
    );
  };

  const handleRejectSubmit = async (e) => {
    e.preventDefault();
    await runAction(
      () =>
        adminRewardsApi.rejectRedemption(rejectModal.req.id, {
          reason: rejectModal.reason,
        }),
      `Redemption ${rejectModal.req.reference_id} rejected and points restored.`
    );
    setRejectModal({ open: false, req: null, reason: "" });
  };

  const handleMarkPaidSubmit = async (e) => {
    e.preventDefault();
    await runAction(
      () =>
        adminRewardsApi.markPaid(payModal.req.id, {
          payment_reference: payModal.payment_reference,
          admin_notes: payModal.admin_notes,
        }),
      `Redemption ${payModal.req.reference_id} marked as PAID.`
    );
    setPayModal({ open: false, req: null, payment_reference: "", admin_notes: "" });
  };

  const handleSuspendSubmit = async (e) => {
    e.preventDefault();
    await runAction(
      () =>
        adminRewardsApi.suspendWallet(suspendModal.wallet.id, {
          suspend: suspendModal.suspend,
          reason: suspendModal.reason,
        }),
      suspendModal.suspend
        ? `Wallet for ${suspendModal.wallet.citizen_username} suspended.`
        : `Wallet for ${suspendModal.wallet.citizen_username} restored.`
    );
    setSuspendModal({ open: false, wallet: null, suspend: true, reason: "" });
  };

  const handleReverseSubmit = async (e) => {
    e.preventDefault();
    await runAction(
      () =>
        adminRewardsApi.reverseComplaintReward(Number(reverseForm.complaintId), {
          reason: reverseForm.reason,
        }),
      `Reward reversed for complaint ID #${reverseForm.complaintId}.`
    );
    setReverseForm({ complaintId: "", reason: "" });
  };

  const summary = overview?.summary || {};

  return (
    <AppLayout
      title="Reward Management — Green Points & Payouts"
      subtitle="Configure Green Points rates, review monetary redemptions, monitor fraud alerts, and audit ledger transactions"
    >
      <ErrorBanner message={error} onRetry={loadData} />
      {message && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {/* Summary Stats */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Total GP Issued"
          value={(summary.total_points_issued ?? 0).toLocaleString()}
          subtitle={`${summary.total_valid_complaints ?? 0} verified genuine reports`}
          icon={Award}
          tone="green"
        />
        <StatCard
          title="Total GP Redeemed"
          value={(summary.total_points_redeemed ?? 0).toLocaleString()}
          subtitle={`${(summary.total_points_reserved ?? 0).toLocaleString()} GP in active review`}
          icon={Coins}
          tone="blue"
        />
        <StatCard
          title="Pending Redemptions"
          value={summary.pending_redemptions_count ?? 0}
          subtitle={`${summary.approved_redemptions_count ?? 0} approved / processing`}
          icon={AlertTriangle}
          tone="orange"
        />
        <StatCard
          title="Total Payouts Disbursed"
          value={`₹${summary.total_monetary_paid ?? "0.00"}`}
          subtitle={`${summary.suspended_wallets ?? 0} suspended wallet(s)`}
          icon={IndianRupee}
          tone="navy"
        />
      </div>

      {/* Tabs */}
      <div className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: "redemptions", label: "Redemption Requests", icon: IndianRupee },
          { id: "configuration", label: "Reward Configuration", icon: Settings },
          { id: "wallets", label: "Citizen Wallets & Fraud", icon: Users },
          { id: "ledger", label: "Ledger & Audit Trail", icon: History },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                activeTab === t.id
                  ? "bg-civic-navy text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading && !overview ? (
        <LoadingSpinner />
      ) : (
        <>
          {/* Tab 1: Redemption Requests */}
          {activeTab === "redemptions" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  value={redemptionStatus}
                  onChange={(e) => {
                    setRedemptionPage(1);
                    setRedemptionStatus(e.target.value);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">All Redemption Statuses</option>
                  <option value="PENDING">Pending Review</option>
                  <option value="APPROVED">Approved</option>
                  <option value="PROCESSING">Processing</option>
                  <option value="PAID">Paid</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              </div>

              {!redemptions?.results?.length ? (
                <EmptyState
                  title="No redemption requests"
                  description="Citizen monetary redemption requests will appear here for review."
                />
              ) : (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Request</th>
                          <th className="px-4 py-3">Citizen</th>
                          <th className="px-4 py-3">Points / Value</th>
                          <th className="px-4 py-3">Method &amp; Note</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {redemptions.results.map((r) => (
                          <tr key={r.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3">
                              <p className="font-mono text-xs font-semibold text-civic-navy">
                                {r.reference_id}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {formatDateTime(r.created_at)}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-medium text-slate-900">{r.citizen_name}</p>
                              <p className="text-xs text-slate-500">{r.citizen_username}</p>
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-mono text-xs font-semibold text-slate-800">
                                {r.points_redeemed.toLocaleString()} GP
                              </p>
                              <p className="text-xs font-bold text-emerald-700">
                                ₹{r.monetary_amount}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              <p>{r.payout_method_display}</p>
                              {r.citizen_note && (
                                <p className="text-[11px] text-slate-500">Note: {r.citizen_note}</p>
                              )}
                              {r.payment_reference && (
                                <p className="text-[11px] text-emerald-700">
                                  Ref: {r.payment_reference}
                                </p>
                              )}
                              {r.rejection_reason && (
                                <p className="text-[11px] text-rose-700">
                                  Rejected: {r.rejection_reason}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <RedemptionStatusBadge status={r.status} />
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="flex flex-wrap justify-end gap-1.5">
                                {r.status === "PENDING" && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      runAction(
                                        () => adminRewardsApi.approveRedemption(r.id),
                                        `Redemption ${r.reference_id} approved.`
                                      )
                                    }
                                    className="rounded bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700"
                                  >
                                    Approve
                                  </button>
                                )}
                                {r.status === "APPROVED" && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      runAction(
                                        () => adminRewardsApi.markProcessing(r.id),
                                        `Redemption ${r.reference_id} marked Processing.`
                                      )
                                    }
                                    className="rounded border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                                  >
                                    Processing
                                  </button>
                                )}
                                {(r.status === "APPROVED" || r.status === "PROCESSING") && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      setPayModal({
                                        open: true,
                                        req: r,
                                        payment_reference: "",
                                        admin_notes: "",
                                      })
                                    }
                                    className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                  >
                                    Mark Paid
                                  </button>
                                )}
                                {["PENDING", "APPROVED", "PROCESSING"].includes(r.status) && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      setRejectModal({ open: true, req: r, reason: "" })
                                    }
                                    className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                                  >
                                    Reject
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={redemptions.current_page}
                    totalPages={redemptions.total_pages}
                    totalCount={redemptions.count}
                    onPageChange={setRedemptionPage}
                  />
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Reward Configuration */}
          {activeTab === "configuration" && (
            <form
              onSubmit={handleSaveConfig}
              className="max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5"
            >
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Green Points Earning &amp; Redemption Rules
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  All configuration changes are recorded in the administrative audit trail.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    GP per Valid Complaint
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={configForm.points_per_valid_complaint}
                    onChange={(e) =>
                      setConfigForm({
                        ...configForm,
                        points_per_valid_complaint: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    GP per ₹1 (Rate)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={configForm.points_per_rupee}
                    onChange={(e) =>
                      setConfigForm({ ...configForm, points_per_rupee: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Min Redemption (GP)
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={configForm.minimum_redemption_points}
                    onChange={(e) =>
                      setConfigForm({
                        ...configForm,
                        minimum_redemption_points: e.target.value,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
                Preview: {configForm.points_per_valid_complaint} GP per verified complaint ·{" "}
                {configForm.points_per_rupee} GP = ₹1 · Minimum{" "}
                {configForm.minimum_redemption_points} GP = ₹
                {Number(configForm.points_per_rupee) > 0
                  ? (
                      Number(configForm.minimum_redemption_points) /
                      Number(configForm.points_per_rupee)
                    ).toFixed(2)
                  : "0.00"}
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Approved Payout Mechanism Description
                </label>
                <input
                  type="text"
                  value={configForm.payout_mechanism_name}
                  onChange={(e) =>
                    setConfigForm({ ...configForm, payout_mechanism_name: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={configForm.redemptions_enabled}
                    onChange={(e) =>
                      setConfigForm({ ...configForm, redemptions_enabled: e.target.checked })
                    }
                  />
                  Allow citizens to submit monetary redemption requests
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={configForm.payout_mechanism_approved}
                    onChange={(e) =>
                      setConfigForm({
                        ...configForm,
                        payout_mechanism_approved: e.target.checked,
                      })
                    }
                  />
                  Approve configured payout mechanism (required before marking requests Paid)
                </label>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-civic-navy px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                Save Reward Configuration
              </button>
            </form>
          )}

          {/* Tab 3: Citizen Wallets & Fraud Review */}
          {activeTab === "wallets" && (
            <div className="space-y-6">
              {/* Suspicious Activity */}
              <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-5 shadow-sm">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                  <ShieldAlert className="h-4 w-4 text-amber-600" />
                  Suspicious Activity &amp; Anti-Abuse Monitor ({suspicious.length})
                </h2>
                {suspicious.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-600">
                    No suspicious reward activity detected across citizen accounts.
                  </p>
                ) : (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {suspicious.map((s) => (
                      <div
                        key={s.citizen_id}
                        className="rounded-lg border border-amber-200 bg-white p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-900">
                            {s.full_name} ({s.username})
                          </span>
                          <span className="font-mono text-slate-600">
                            {s.available_points} GP
                          </span>
                        </div>
                        <p className="text-rose-700 font-medium">
                          Flags: {s.risk_reasons.join(" · ")}
                        </p>
                        <p className="text-slate-500">
                          Total: {s.total_reports} · Invalid: {s.invalid_reports} · Duplicates:{" "}
                          {s.duplicate_reports} · Reversed: {s.reversed_rewards}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Manual Reward Reversal for Fraudulent Complaint */}
              <form
                onSubmit={handleReverseSubmit}
                className="rounded-xl border border-rose-200 bg-white p-5 shadow-sm space-y-3"
              >
                <h3 className="text-sm font-semibold text-rose-900">
                  Reverse Credited Reward for Fraudulent Complaint
                </h3>
                <div className="grid gap-3 sm:grid-cols-3">
                  <input
                    type="number"
                    min={1}
                    required
                    placeholder="Complaint ID (numeric)"
                    value={reverseForm.complaintId}
                    onChange={(e) =>
                      setReverseForm({ ...reverseForm, complaintId: e.target.value })
                    }
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    minLength={5}
                    required
                    placeholder="Audit justification for reversal..."
                    value={reverseForm.reason}
                    onChange={(e) =>
                      setReverseForm({ ...reverseForm, reason: e.target.value })
                    }
                    className="sm:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Create Reversal Transaction
                </button>
              </form>

              {/* Citizen Wallets Table */}
              <div className="space-y-3">
                <div className="relative max-w-sm">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={walletSearch}
                    onChange={(e) => {
                      setWalletPage(1);
                      setWalletSearch(e.target.value);
                    }}
                    placeholder="Search citizen username, name, email..."
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
                  />
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Citizen</th>
                          <th className="px-4 py-3">Available</th>
                          <th className="px-4 py-3">Pending</th>
                          <th className="px-4 py-3">Earned / Redeemed</th>
                          <th className="px-4 py-3">Paid (₹)</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(overview?.results || []).map((w) => (
                          <tr key={w.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3">
                              <p className="font-medium text-slate-900">{w.citizen_name}</p>
                              <p className="text-xs text-slate-500">
                                {w.citizen_username} · {w.valid_complaints_count} valid reports
                              </p>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs font-bold text-emerald-700">
                              {w.available_points.toLocaleString()} GP
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-amber-700">
                              {w.pending_points.toLocaleString()} GP
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-slate-600">
                              {w.total_earned.toLocaleString()} / {w.redeemed_points.toLocaleString()} GP
                            </td>
                            <td className="px-4 py-3 text-xs font-semibold text-slate-800">
                              ₹{w.total_monetary_received}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                  w.is_suspended
                                    ? "bg-rose-50 text-rose-700"
                                    : "bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {w.is_suspended ? "Suspended" : "Active"}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setSuspendModal({
                                    open: true,
                                    wallet: w,
                                    suspend: !w.is_suspended,
                                    reason: "",
                                  })
                                }
                                className={`rounded px-2.5 py-1 text-xs font-semibold ${
                                  w.is_suspended
                                    ? "border border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                                    : "border border-rose-300 text-rose-700 hover:bg-rose-50"
                                }`}
                              >
                                {w.is_suspended ? "Restore" : "Suspend"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={overview?.current_page}
                    totalPages={overview?.total_pages}
                    totalCount={overview?.count}
                    onPageChange={setWalletPage}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Tab 4: Ledger & Audit Trail */}
          {activeTab === "ledger" && (
            <div className="space-y-6">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-semibold text-slate-900">
                    Reward Transaction Ledger (Immutable)
                  </h2>
                  <select
                    value={txType}
                    onChange={(e) => {
                      setTxPage(1);
                      setTxType(e.target.value);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  >
                    <option value="">All Types</option>
                    <option value="COMPLAINT_REWARD">COMPLAINT_REWARD</option>
                    <option value="REWARD_REDEMPTION">REWARD_REDEMPTION</option>
                    <option value="ADMIN_ADJUSTMENT">ADMIN_ADJUSTMENT</option>
                    <option value="REWARD_REVERSAL">REWARD_REVERSAL</option>
                  </select>
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-3">TXN ID</th>
                          <th className="px-4 py-3">Citizen</th>
                          <th className="px-4 py-3">Type</th>
                          <th className="px-4 py-3">Reference</th>
                          <th className="px-4 py-3">Points</th>
                          <th className="px-4 py-3">Description</th>
                          <th className="px-4 py-3">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(transactions?.results || []).map((tx) => (
                          <tr key={tx.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-mono text-xs font-semibold text-civic-navy">
                              {tx.transaction_id}
                            </td>
                            <td className="px-4 py-3 text-xs font-medium text-slate-800">
                              {tx.citizen_username}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                              {tx.transaction_type}
                            </td>
                            <td className="px-4 py-3 text-xs">
                              {tx.complaint ? (
                                <Link
                                  to={`/complaints/${tx.complaint}`}
                                  className="font-mono text-civic-blue hover:underline"
                                >
                                  {tx.complaint_reference}
                                </Link>
                              ) : (
                                tx.redemption_reference || "—"
                              )}
                            </td>
                            <td
                              className={`px-4 py-3 font-mono text-xs font-bold ${
                                tx.points >= 0 ? "text-emerald-700" : "text-rose-700"
                              }`}
                            >
                              {tx.points >= 0 ? `+${tx.points}` : tx.points} GP
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600 max-w-xs">
                              {tx.description}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500">
                              {formatDateTime(tx.created_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={transactions?.current_page}
                    totalPages={transactions?.total_pages}
                    totalCount={transactions?.count}
                    onPageChange={setTxPage}
                  />
                </div>
              </div>

              <div className="space-y-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Reward Audit Trail
                </h2>
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Action</th>
                          <th className="px-4 py-3">Actor</th>
                          <th className="px-4 py-3">Target</th>
                          <th className="px-4 py-3">Details</th>
                          <th className="px-4 py-3">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(auditLogs?.results || []).map((log) => (
                          <tr key={log.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3 font-mono text-xs font-semibold text-civic-navy">
                              {log.action}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-700">
                              {log.actor_username || "System"}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              {log.target_username || log.complaint_reference || log.redemption_reference || "—"}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-slate-500 max-w-sm truncate">
                              {JSON.stringify(log.details)}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500">
                              {formatDateTime(log.created_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={auditLogs?.current_page}
                    totalPages={auditLogs?.total_pages}
                    totalCount={auditLogs?.count}
                    onPageChange={setAuditPage}
                  />
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Reject Redemption Modal */}
      <Modal
        open={rejectModal.open}
        title={`Reject Redemption ${rejectModal.req?.reference_id || ""}`}
        onClose={() => setRejectModal({ open: false, req: null, reason: "" })}
      >
        <form onSubmit={handleRejectSubmit} className="space-y-4">
          <p className="text-xs text-slate-600">
            Rejecting this request will restore {rejectModal.req?.points_redeemed} GP to the
            citizen&apos;s wallet via an auditable refund ledger entry.
          </p>
          <textarea
            rows={3}
            required
            minLength={5}
            value={rejectModal.reason}
            onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })}
            placeholder="Required rejection reason (min 5 characters)..."
            className="w-full rounded-lg border border-slate-300 p-3 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700"
          >
            Confirm Rejection &amp; Refund Points
          </button>
        </form>
      </Modal>

      {/* Mark Paid Modal */}
      <Modal
        open={payModal.open}
        title={`Complete Payout: ${payModal.req?.reference_id || ""}`}
        onClose={() =>
          setPayModal({ open: false, req: null, payment_reference: "", admin_notes: "" })
        }
      >
        <form onSubmit={handleMarkPaidSubmit} className="space-y-4">
          <p className="text-xs text-slate-600">
            Confirm that ₹{payModal.req?.monetary_amount} ({payModal.req?.points_redeemed} GP) has
            been disbursed to {payModal.req?.citizen_name}.
          </p>
          <input
            type="text"
            value={payModal.payment_reference}
            onChange={(e) =>
              setPayModal({ ...payModal, payment_reference: e.target.value })
            }
            placeholder="Payment receipt / transaction reference (optional)"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <textarea
            rows={2}
            value={payModal.admin_notes}
            onChange={(e) => setPayModal({ ...payModal, admin_notes: e.target.value })}
            placeholder="Internal payout verification notes (optional)"
            className="w-full rounded-lg border border-slate-300 p-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Mark as Paid
          </button>
        </form>
      </Modal>

      {/* Suspend / Restore Wallet Modal */}
      <Modal
        open={suspendModal.open}
        title={
          suspendModal.suspend
            ? `Suspend Rewards: ${suspendModal.wallet?.citizen_username || ""}`
            : `Restore Rewards: ${suspendModal.wallet?.citizen_username || ""}`
        }
        onClose={() =>
          setSuspendModal({ open: false, wallet: null, suspend: true, reason: "" })
        }
      >
        <form onSubmit={handleSuspendSubmit} className="space-y-4">
          <textarea
            rows={3}
            required={suspendModal.suspend}
            minLength={suspendModal.suspend ? 5 : 0}
            value={suspendModal.reason}
            onChange={(e) => setSuspendModal({ ...suspendModal, reason: e.target.value })}
            placeholder={
              suspendModal.suspend
                ? "Provide justification for suspending reward eligibility..."
                : "Optional note for restoring eligibility..."
            }
            className="w-full rounded-lg border border-slate-300 p-3 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className={`w-full rounded-lg px-4 py-2 text-sm font-semibold text-white ${
              suspendModal.suspend
                ? "bg-rose-600 hover:bg-rose-700"
                : "bg-emerald-600 hover:bg-emerald-700"
            }`}
          >
            {suspendModal.suspend ? "Suspend Reward Eligibility" : "Restore Reward Eligibility"}
          </button>
        </form>
      </Modal>
    </AppLayout>
  );
}
