import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardList,
  ShieldAlert,
  Users,
} from "lucide-react";
import { AppLayout } from "../components/AppLayout";
import { ErrorBanner, LoadingSpinner } from "../components/LoadingState";
import { StatCard } from "../components/StatCard";
import { getApiErrorMessage } from "../services/api";
import { analyticsApi } from "../services/civicService";

export function AdminDashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await analyticsApi.adminDashboard();
      setData(res);
    } catch (err) {
      setError(getApiErrorMessage(err, "Failed to load admin dashboard."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const summary = data?.summary || {};
  const users = data?.users_summary || {};

  return (
    <AppLayout
      title="City Super Administrator Dashboard"
      subtitle="City-wide civic governance, authority performance, and SLA accountability"
    >
      <ErrorBanner message={error} onRetry={load} />

      {loading ? (
        <LoadingSpinner />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              title="Total City Complaints"
              value={summary.total_complaints ?? 0}
              subtitle={`${summary.open_complaints ?? 0} active · ${summary.closed_complaints ?? 0} closed`}
              icon={ClipboardList}
              tone="navy"
            />
            <StatCard
              title="Critical & Overdue"
              value={`${summary.critical_complaints ?? 0} / ${summary.overdue_complaints ?? 0}`}
              subtitle={`${summary.disputed_complaints ?? 0} disputed resolution(s)`}
              icon={AlertTriangle}
              tone="red"
            />
            <StatCard
              title="Resolution Rate"
              value={`${summary.resolution_rate_percent ?? 0}%`}
              subtitle={`Avg ${summary.average_resolution_hours ?? 0}h turnaround`}
              icon={CheckCircle2}
              tone="green"
            />
            <StatCard
              title="Registered Stakeholders"
              value={users.total_users ?? 0}
              subtitle={`${users.citizens ?? 0} citizens · ${users.authorities ?? 0} officers · ${users.departments ?? 0} depts`}
              icon={Users}
              tone="blue"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Link
              to="/admin/analytics"
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-civic-blue"
            >
              <p className="text-sm font-semibold text-civic-navy">City Hotspot Analytics →</p>
              <p className="mt-1 text-xs text-slate-500">Charts by ward, category, department, and month</p>
            </Link>
            <Link
              to="/admin/users"
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-civic-blue"
            >
              <p className="text-sm font-semibold text-civic-navy">Manage Accounts →</p>
              <p className="mt-1 text-xs text-slate-500">Create authorities and assign departments</p>
            </Link>
            <Link
              to="/admin/sla"
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-civic-blue"
            >
              <p className="text-sm font-semibold text-civic-navy">SLA &amp; Duplicate Radius →</p>
              <p className="mt-1 text-xs text-slate-500">Configure escalation windows and 100m radius</p>
            </Link>
            <Link
              to="/admin/complaints"
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-civic-blue"
            >
              <p className="text-sm font-semibold text-civic-navy">Override &amp; Disputed Issues →</p>
              <p className="mt-1 text-xs text-slate-500">Review priority overrides and reopened disputes</p>
            </Link>
            <Link
              to="/admin/rewards"
              className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-sm hover:border-emerald-500 sm:col-span-2 lg:col-span-4"
            >
              <p className="text-sm font-semibold text-emerald-900">
                Reward Management — Green Points &amp; Monetary Redemptions →
              </p>
              <p className="mt-1 text-xs text-emerald-800/80">
                Configure Green Points rates, review redemption requests, monitor fraud flags, and audit transactions
              </p>
            </Link>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-civic-blue" />
                <h2 className="text-base font-semibold text-slate-900">
                  Municipal Authority Performance
                </h2>
              </div>
              {summary.disputed_complaints > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {summary.disputed_complaints} disputed resolution(s)
                </span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Officer</th>
                    <th className="px-5 py-3">Department</th>
                    <th className="px-5 py-3">Assigned</th>
                    <th className="px-5 py-3">Resolved</th>
                    <th className="px-5 py-3">Overdue</th>
                    <th className="px-5 py-3">Avg Resolution Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.authority_performance || []).map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-medium text-slate-900">{a.name}</td>
                      <td className="px-5 py-3 text-xs text-slate-600">{a.department}</td>
                      <td className="px-5 py-3 font-mono text-xs">{a.assigned_count}</td>
                      <td className="px-5 py-3 font-mono text-xs text-emerald-700">
                        {a.resolved_count}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-red-700">
                        {a.overdue_count}
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-600">
                        {a.avg_resolution_hours} hrs
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
