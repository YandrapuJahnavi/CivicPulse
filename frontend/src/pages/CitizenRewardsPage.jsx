import React, { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  History,
  IndianRupee,
  Leaf,
  Lock,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { AppLayout } from "../components/AppLayout";
import { EmptyState, ErrorBanner, LoadingSpinner } from "../components/LoadingState";
import { Pagination } from "../components/Pagination";
import { RedemptionStatusBadge } from "../components/StatusBadge";
import { getApiErrorMessage } from "../services/api";
import { rewardsApi } from "../services/civicService";
import { formatDateTime } from "../utils/formatters";

const TX_TYPE_LABELS = {
  COMPLAINT_REWARD: {
    label: "Complaint Reward",
    badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  REWARD_REDEMPTION: {
    label: "Redemption Debit",
    badge: "bg-blue-50 text-blue-700 border-blue-200",
  },
  ADMIN_ADJUSTMENT: {
    label: "Adjustment / Refund",
    badge: "bg-slate-100 text-slate-700 border-slate-200",
  },
  REWARD_REVERSAL: {
    label: "Reward Reversal",
    badge: "bg-rose-50 text-rose-700 border-rose-200",
  },
};

export function CitizenRewardsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "wallet";
  const [activeTab, setActiveTab] = useState(
    ["wallet", "redeem", "history"].includes(initialTab) ? initialTab : "wallet"
  );

  const [wallet, setWallet] = useState(null);
  const [config, setConfig] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [redemptionsData, setRedemptionsData] = useState(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [txTypeFilter, setTxTypeFilter] = useState("");
  const [redemptionPage, setRedemptionPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Redemption form state
  const [redeemPoints, setRedeemPoints] = useState("");
  const [payoutMethod, setPayoutMethod] = useState("UPI_MANUAL");
  const [citizenNote, setCitizenNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t && ["wallet", "redeem", "history"].includes(t) && t !== activeTab) {
      setActiveTab(t);
    }
  }, [searchParams]);

  const switchTab = (tab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const histParams = { page: historyPage };
      if (txTypeFilter) histParams.transaction_type = txTypeFilter;

      const [w, cfg, hist, reds] = await Promise.all([
        rewardsApi.getWallet(),
        rewardsApi.getConfig(),
        rewardsApi.getHistory(histParams),
        rewardsApi.getRedemptions({ page: redemptionPage }),
      ]);
      setWallet(w);
      setConfig(cfg);
      setHistoryData(hist);
      setRedemptionsData(reds);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to load Green Points wallet."));
    } finally {
      setLoading(false);
    }
  }, [historyPage, txTypeFilter, redemptionPage]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const pointsPerRupee = Number(config?.points_per_rupee || 10);
  const minPoints = Number(config?.minimum_redemption_points || 1000);
  const availablePoints = Number(wallet?.available_points || 0);
  const numericRedeemPoints = Number(redeemPoints || 0);
  const previewRupees =
    numericRedeemPoints > 0 && pointsPerRupee > 0
      ? (numericRedeemPoints / pointsPerRupee).toFixed(2)
      : "0.00";

  const progressPercent = Math.min(
    100,
    minPoints > 0 ? Math.round((Math.max(0, availablePoints) / minPoints) * 100) : 0
  );

  const handleRedeemSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSuccessMsg("");
    setSubmitting(true);
    try {
      const created = await rewardsApi.redeem({
        points: Number(redeemPoints),
        payout_method: payoutMethod,
        citizen_note: citizenNote.trim(),
      });
      setSuccessMsg(
        `Redemption request ${created.reference_id} submitted for ${created.points_redeemed} GP (₹${created.monetary_amount}). Pending administrator review.`
      );
      setRedeemPoints("");
      setCitizenNote("");
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, "Unable to submit redemption request."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppLayout
      title="Green Points Wallet & Civic Rewards"
      subtitle="Earn Green Points for genuine verified civic reports and track monetary redemptions"
    >
      <ErrorBanner message={error} onRetry={loadAll} />

      {successMsg && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {wallet?.is_suspended && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">Reward Eligibility Suspended</p>
            <p className="mt-0.5 text-xs text-rose-800">
              Your Green Points earning and redemption privileges are currently suspended.
              {wallet.suspension_reason ? ` Reason: ${wallet.suspension_reason}` : ""}
            </p>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => switchTab("wallet")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "wallet"
              ? "bg-emerald-600 text-white"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Wallet className="h-4 w-4" />
          Wallet Overview
        </button>
        <button
          type="button"
          onClick={() => switchTab("redeem")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "redeem"
              ? "bg-emerald-600 text-white"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <IndianRupee className="h-4 w-4" />
          Redeem Points
        </button>
        <button
          type="button"
          onClick={() => switchTab("history")}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === "history"
              ? "bg-emerald-600 text-white"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <History className="h-4 w-4" />
          Reward History
        </button>
      </div>

      {loading && !wallet ? (
        <LoadingSpinner />
      ) : (
        <>
          {/* Wallet Overview Tab */}
          {activeTab === "wallet" && wallet && (
            <div className="space-y-6">
              <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/90 via-white to-white p-6 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                      <Leaf className="h-3.5 w-3.5" />
                      Green Points Wallet
                    </div>
                    <div className="mt-3 flex items-baseline gap-2">
                      <span className="text-4xl font-bold tabular-nums text-slate-900">
                        {availablePoints.toLocaleString()} GP
                      </span>
                      <span className="text-sm font-medium text-emerald-700">
                        (≈ ₹{wallet.estimated_redeemable_value})
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      Conversion rate: {pointsPerRupee} GP = ₹1 · Minimum redemption:{" "}
                      {minPoints.toLocaleString()} GP (₹{wallet.minimum_redemption_value})
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => switchTab("redeem")}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Redeem Points
                    </button>
                    <button
                      type="button"
                      onClick={() => switchTab("history")}
                      className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      View Ledger
                    </button>
                  </div>
                </div>

                {/* Progress bar toward minimum redemption */}
                <div className="mt-5">
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Minimum Redemption Progress</span>
                    <span className="font-semibold text-emerald-700">
                      {Math.max(0, availablePoints).toLocaleString()} /{" "}
                      {minPoints.toLocaleString()} GP ({progressPercent}%)
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-emerald-100">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Available Balance
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-700">
                    {availablePoints.toLocaleString()} GP
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Estimated value: ₹{wallet.estimated_redeemable_value}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Pending Points
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-amber-600">
                    {(wallet.pending_points ?? 0).toLocaleString()} GP
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    From {wallet.pending_complaints_count ?? 0} report(s) awaiting verification
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Total Earned
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                    {(wallet.total_earned ?? 0).toLocaleString()} GP
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Across {wallet.valid_complaints_count ?? 0} verified valid complaint(s)
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Total Redeemed
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                    {(wallet.redeemed_points ?? 0).toLocaleString()} GP
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {(wallet.reserved_points ?? 0).toLocaleString()} GP currently in review/payout
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Monetary Rewards Received
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-emerald-700">
                    ₹{wallet.total_monetary_received ?? "0.00"}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Completed &amp; paid disbursements
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Valid Rewarded Reports
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-civic-navy">
                    {wallet.valid_complaints_count ?? 0}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {config?.points_per_valid_complaint ?? 50} GP per verified new report
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">
                  How Green Points Work
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
                  <li>
                    • Submit genuine civic complaints with accurate location and evidence. Points are
                    held as <strong>Pending</strong> until an authorized municipal authority verifies
                    the issue is genuine and non-duplicate.
                  </li>
                  <li>
                    • Duplicate, invalid, fabricated, or spam complaints earn{" "}
                    <strong>0 GP</strong>.
                  </li>
                  <li>
                    • Once you reach at least{" "}
                    <strong>{minPoints.toLocaleString()} GP</strong>, you can submit a monetary
                    redemption request for administrator review.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* Redeem Points Tab */}
          {activeTab === "redeem" && wallet && (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
                  <div className="flex items-center gap-2">
                    <Coins className="h-5 w-5 text-emerald-600" />
                    <h2 className="text-base font-semibold text-slate-900">
                      Request Monetary Redemption
                    </h2>
                  </div>

                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Redeemable Balance:</span>
                      <span className="font-bold text-emerald-800">
                        {availablePoints.toLocaleString()} GP (₹
                        {wallet.estimated_redeemable_value})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Conversion Rate:</span>
                      <span className="font-semibold text-slate-900">
                        {pointsPerRupee} GP = ₹1
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Minimum Threshold:</span>
                      <span className="font-semibold text-slate-900">
                        {minPoints.toLocaleString()} GP (₹{wallet.minimum_redemption_value})
                      </span>
                    </div>
                  </div>

                  <form onSubmit={handleRedeemSubmit} className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-600">
                        Green Points to Redeem
                      </label>
                      <input
                        type="number"
                        required
                        min={minPoints}
                        max={Math.max(minPoints, availablePoints)}
                        step={1}
                        value={redeemPoints}
                        onChange={(e) => setRedeemPoints(e.target.value)}
                        placeholder={`Min ${minPoints} GP`}
                        disabled={!wallet.can_redeem || submitting}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm focus:border-emerald-600 focus:outline-none disabled:bg-slate-100"
                      />
                      <p className="mt-1 text-xs font-medium text-emerald-700">
                        Equivalent Monetary Value: ₹{previewRupees}
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-600">
                        Preferred Payout Method
                      </label>
                      <select
                        value={payoutMethod}
                        onChange={(e) => setPayoutMethod(e.target.value)}
                        disabled={!wallet.can_redeem || submitting}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="UPI_MANUAL">UPI Disbursement (Admin Reviewed)</option>
                        <option value="BANK_TRANSFER_MANUAL">
                          Bank Transfer (Admin Reviewed)
                        </option>
                        <option value="MUNICIPAL_VOUCHER">
                          Municipal Civic Credit Voucher
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-600">
                        Optional Note
                      </label>
                      <input
                        type="text"
                        maxLength={250}
                        value={citizenNote}
                        onChange={(e) => setCitizenNote(e.target.value)}
                        placeholder="Preferred contact or payout remark (optional)"
                        disabled={!wallet.can_redeem || submitting}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm"
                      />
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-500">
                        <Lock className="h-3 w-3" />
                        Never enter bank passwords, UPI PINs, or sensitive payment credentials.
                      </p>
                    </div>

                    {!wallet.can_redeem && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>
                          {wallet.is_suspended
                            ? "Your wallet is suspended."
                            : !wallet.redemptions_enabled
                            ? "Monetary redemptions are currently paused by the administrator."
                            : `You need at least ${minPoints.toLocaleString()} available GP to submit a redemption request.`}
                        </span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={!wallet.can_redeem || submitting || !redeemPoints}
                      className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {submitting ? "Submitting Request..." : "Submit Redemption Request"}
                    </button>
                  </form>

                  <p className="text-[11px] text-slate-500">
                    All redemption requests undergo administrator verification before any monetary
                    disbursement is approved and marked paid.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="border-b border-slate-200 px-5 py-4">
                    <h2 className="text-base font-semibold text-slate-900">
                      My Redemption Requests
                    </h2>
                  </div>
                  {!redemptionsData?.results?.length ? (
                    <div className="p-6">
                      <EmptyState
                        title="No redemption requests yet"
                        description="Once you reach the minimum threshold, submit a request to track its approval and payout status here."
                      />
                    </div>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                            <tr>
                              <th className="px-4 py-3">Request ID</th>
                              <th className="px-4 py-3">Points</th>
                              <th className="px-4 py-3">Amount</th>
                              <th className="px-4 py-3">Status</th>
                              <th className="px-4 py-3">Date &amp; Details</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {redemptionsData.results.map((r) => (
                              <tr key={r.id} className="hover:bg-slate-50">
                                <td className="px-4 py-3 font-mono text-xs font-semibold text-civic-navy">
                                  {r.reference_id}
                                </td>
                                <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-800">
                                  {r.points_redeemed.toLocaleString()} GP
                                </td>
                                <td className="px-4 py-3 font-semibold text-emerald-700">
                                  ₹{r.monetary_amount}
                                </td>
                                <td className="px-4 py-3">
                                  <RedemptionStatusBadge status={r.status} />
                                </td>
                                <td className="px-4 py-3 text-xs text-slate-600">
                                  <p>{formatDateTime(r.created_at)}</p>
                                  {r.rejection_reason && (
                                    <p className="mt-0.5 text-rose-700">
                                      Rejected: {r.rejection_reason}
                                    </p>
                                  )}
                                  {r.payment_reference && (
                                    <p className="mt-0.5 text-emerald-700">
                                      Payment Ref: {r.payment_reference}
                                    </p>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <Pagination
                        page={redemptionsData.current_page}
                        totalPages={redemptionsData.total_pages}
                        totalCount={redemptionsData.count}
                        onPageChange={setRedemptionPage}
                      />
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Reward Transaction History Tab */}
          {activeTab === "history" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  value={txTypeFilter}
                  onChange={(e) => {
                    setHistoryPage(1);
                    setTxTypeFilter(e.target.value);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">All Transaction Types</option>
                  <option value="COMPLAINT_REWARD">Complaint Rewards</option>
                  <option value="REWARD_REDEMPTION">Reward Redemptions</option>
                  <option value="ADMIN_ADJUSTMENT">Adjustments &amp; Refunds</option>
                  <option value="REWARD_REVERSAL">Reward Reversals</option>
                </select>
                <span className="text-xs text-slate-500">
                  Immutable ledger — historical entries cannot be altered
                </span>
              </div>

              {!historyData?.results?.length ? (
                <EmptyState
                  title="No reward transactions found"
                  description="Your verified complaint rewards, redemptions, and adjustments will appear here."
                />
              ) : (
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Transaction ID</th>
                          <th className="px-4 py-3">Type</th>
                          <th className="px-4 py-3">Related Complaint</th>
                          <th className="px-4 py-3">Description</th>
                          <th className="px-4 py-3">Points</th>
                          <th className="px-4 py-3">Balance After</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {historyData.results.map((tx) => {
                          const meta =
                            TX_TYPE_LABELS[tx.transaction_type] ||
                            TX_TYPE_LABELS.ADMIN_ADJUSTMENT;
                          return (
                            <tr key={tx.id} className="hover:bg-slate-50">
                              <td className="px-4 py-3 font-mono text-xs font-semibold text-civic-navy">
                                {tx.transaction_id}
                              </td>
                              <td className="px-4 py-3">
                                <span
                                  className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${meta.badge}`}
                                >
                                  {meta.label}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-xs">
                                {tx.complaint ? (
                                  <Link
                                    to={`/complaints/${tx.complaint}`}
                                    className="font-mono font-semibold text-civic-blue hover:underline"
                                  >
                                    {tx.complaint_reference}
                                  </Link>
                                ) : (
                                  <span className="text-slate-400">
                                    {tx.redemption_reference || "—"}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-xs text-slate-700 max-w-xs">
                                {tx.description}
                              </td>
                              <td
                                className={`px-4 py-3 font-mono text-xs font-bold ${
                                  tx.points >= 0 ? "text-emerald-700" : "text-rose-700"
                                }`}
                              >
                                {tx.points >= 0 ? `+${tx.points}` : tx.points} GP
                              </td>
                              <td className="px-4 py-3 font-mono text-xs text-slate-600">
                                {tx.balance_after.toLocaleString()} GP
                              </td>
                              <td className="px-4 py-3 text-xs font-medium text-slate-700">
                                {tx.status}
                              </td>
                              <td className="px-4 py-3 text-xs text-slate-500">
                                {formatDateTime(tx.created_at)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={historyData.current_page}
                    totalPages={historyData.total_pages}
                    totalCount={historyData.count}
                    onPageChange={setHistoryPage}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </AppLayout>
  );
}
