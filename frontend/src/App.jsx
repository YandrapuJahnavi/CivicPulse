import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { LocationProvider } from "./context/LocationContext";
import { ProtectedRoute } from "./routes/ProtectedRoute";
import { LandingPage } from "./pages/LandingPage";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { CitizenDashboardPage } from "./pages/CitizenDashboardPage";
import { ReportIssuePage } from "./pages/ReportIssuePage";
import { MyComplaintsPage } from "./pages/MyComplaintsPage";
import { NearbyMapPage } from "./pages/NearbyMapPage";
import { ComplaintDetailPage } from "./pages/ComplaintDetailPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { AuthorityDashboardPage } from "./pages/AuthorityDashboardPage";
import { AuthorityComplaintsPage } from "./pages/AuthorityComplaintsPage";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AdminUsersPage } from "./pages/AdminUsersPage";
import { AdminDepartmentsPage } from "./pages/AdminDepartmentsPage";
import { AdminCategoriesPage } from "./pages/AdminCategoriesPage";
import { AdminSLAPage } from "./pages/AdminSLAPage";
import { AdminAnalyticsPage } from "./pages/AdminAnalyticsPage";
import { AdminRewardsPage } from "./pages/AdminRewardsPage";
import { CitizenRewardsPage } from "./pages/CitizenRewardsPage";

export default function App() {
  return (
    <AuthProvider>
      <LocationProvider>
        <BrowserRouter>
        <Routes>
          {/* Public */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          {/* Shared Authenticated */}
          <Route
            path="/map"
            element={
              <ProtectedRoute>
                <NearbyMapPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/complaints/:id"
            element={
              <ProtectedRoute>
                <ComplaintDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/notifications"
            element={
              <ProtectedRoute>
                <NotificationsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <ProfilePage />
              </ProtectedRoute>
            }
          />

          {/* Citizen */}
          <Route
            path="/citizen/dashboard"
            element={
              <ProtectedRoute allowedRoles={["CITIZEN"]}>
                <CitizenDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/citizen/report"
            element={
              <ProtectedRoute allowedRoles={["CITIZEN"]}>
                <ReportIssuePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/citizen/complaints"
            element={
              <ProtectedRoute allowedRoles={["CITIZEN"]}>
                <MyComplaintsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/citizen/rewards"
            element={
              <ProtectedRoute allowedRoles={["CITIZEN"]}>
                <CitizenRewardsPage />
              </ProtectedRoute>
            }
          />

          {/* Municipal Authority */}
          <Route
            path="/authority/dashboard"
            element={
              <ProtectedRoute allowedRoles={["AUTHORITY", "ADMIN"]}>
                <AuthorityDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/authority/complaints"
            element={
              <ProtectedRoute allowedRoles={["AUTHORITY", "ADMIN"]}>
                <AuthorityComplaintsPage />
              </ProtectedRoute>
            }
          />

          {/* Super Administrator */}
          <Route
            path="/admin/dashboard"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AdminDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/complaints"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AuthorityComplaintsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/users"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AdminUsersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/departments"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AdminDepartmentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/categories"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AdminCategoriesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/sla"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AdminSLAPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/analytics"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AdminAnalyticsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/rewards"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <AdminRewardsPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </BrowserRouter>
      </LocationProvider>
    </AuthProvider>
  );
}
