import api from "./api";

export const authApi = {
  login: (payload) => api.post("/auth/login/", payload).then((r) => r.data),
  register: (payload) => api.post("/auth/register/", payload).then((r) => r.data),
  getProfile: () => api.get("/auth/profile/").then((r) => r.data),
  updateProfile: (payload) => {
    const headers = payload instanceof FormData ? { "Content-Type": "multipart/form-data" } : {};
    return api.patch("/auth/profile/", payload, { headers }).then((r) => r.data);
  },
};

export const metaApi = {
  getDepartments: () => api.get("/departments/").then((r) => r.data),
  createDepartment: (payload) => api.post("/departments/", payload).then((r) => r.data),
  updateDepartment: (id, payload) => api.patch(`/departments/${id}/`, payload).then((r) => r.data),
  deleteDepartment: (id) => api.delete(`/departments/${id}/`).then((r) => r.data),

  getCategories: (params) => api.get("/categories/", { params }).then((r) => r.data),
  createCategory: (payload) => api.post("/categories/", payload).then((r) => r.data),
  updateCategory: (id, payload) => api.patch(`/categories/${id}/`, payload).then((r) => r.data),
  deleteCategory: (id) => api.delete(`/categories/${id}/`).then((r) => r.data),

  getAuthorities: (params) => api.get("/authorities/", { params }).then((r) => r.data),

  getSLAConfigs: () => api.get("/sla/").then((r) => r.data),
  updateSLAConfig: (id, payload) => api.patch(`/sla/${id}/`, payload).then((r) => r.data),
};

export const complaintsApi = {
  list: (params) => api.get("/complaints/", { params }).then((r) => r.data),
  get: (id) => api.get(`/complaints/${id}/`).then((r) => r.data),
  create: (formData) =>
    api
      .post("/complaints/", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      .then((r) => r.data),
  analyze: (payload) => api.post("/complaints/analyze/", payload).then((r) => r.data),
  checkDuplicates: (payload) =>
    api.post("/complaints/check-duplicates/", payload).then((r) => r.data),
  nearby: (params) => api.get("/complaints/nearby/", { params }).then((r) => r.data),
  overdue: () => api.get("/complaints/overdue/").then((r) => r.data),
  runSlaCheck: () => api.post("/complaints/run-sla-check/").then((r) => r.data),

  updateStatus: (id, formData) =>
    api
      .patch(`/complaints/${id}/status/`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      .then((r) => r.data),
  assign: (id, payload) => api.post(`/complaints/${id}/assign/`, payload).then((r) => r.data),
  verify: (id, formData) =>
    api
      .post(`/complaints/${id}/verify/`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      })
      .then((r) => r.data),
  confirmResolution: (id, payload) =>
    api.post(`/complaints/${id}/confirm-resolution/`, payload).then((r) => r.data),
  reopen: (id, payload) => api.post(`/complaints/${id}/reopen/`, payload).then((r) => r.data),
  respond: (id, payload) => api.post(`/complaints/${id}/respond/`, payload).then((r) => r.data),
  overridePriority: (id, payload) =>
    api.post(`/complaints/${id}/override-priority/`, payload).then((r) => r.data),
  verifyValidity: (id, payload) =>
    api.post(`/complaints/${id}/verify-validity/`, payload).then((r) => r.data),
  createCaptureSession: () =>
    api.post("/complaints/capture-session/").then((r) => r.data),
  reverseGeocode: (latitude, longitude) =>
    api.post("/complaints/reverse-geocode/", { latitude, longitude }).then((r) => r.data),
  searchLocation: (q) =>
    api.get("/complaints/search-location/", { params: { q } }).then((r) => r.data),
};

export const analyticsApi = {
  citizenDashboard: () => api.get("/dashboard/citizen/").then((r) => r.data),
  authorityDashboard: () => api.get("/dashboard/authority/").then((r) => r.data),
  adminDashboard: (params) => api.get("/dashboard/admin/", { params }).then((r) => r.data),
  categories: (params) => api.get("/analytics/categories/", { params }).then((r) => r.data),
  departments: (params) => api.get("/analytics/departments/", { params }).then((r) => r.data),
  trends: (params) => api.get("/analytics/trends/", { params }).then((r) => r.data),
  wards: (params) => api.get("/analytics/wards/", { params }).then((r) => r.data),
};

export const notificationsApi = {
  list: (params) => api.get("/notifications/", { params }).then((r) => r.data),
  markRead: (id) => api.patch(`/notifications/${id}/read/`).then((r) => r.data),
  markAllRead: () => api.post("/notifications/read-all/").then((r) => r.data),
};

export const adminUsersApi = {
  list: (params) => api.get("/admin/users/", { params }).then((r) => r.data),
  create: (payload) => api.post("/admin/users/", payload).then((r) => r.data),
  update: (id, payload) => api.patch(`/admin/users/${id}/`, payload).then((r) => r.data),
  delete: (id) => api.delete(`/admin/users/${id}/`).then((r) => r.data),
  auditLogs: (params) => api.get("/admin/audit-logs/", { params }).then((r) => r.data),
};

export const rewardsApi = {
  getWallet: () => api.get("/rewards/wallet/").then((r) => r.data),
  getHistory: (params) => api.get("/rewards/history/", { params }).then((r) => r.data),
  getConfig: () => api.get("/rewards/configuration/").then((r) => r.data),
  redeem: (payload) => api.post("/rewards/redeem/", payload).then((r) => r.data),
  getRedemptions: (params) => api.get("/rewards/redemptions/", { params }).then((r) => r.data),
};

export const adminRewardsApi = {
  overview: (params) => api.get("/admin/rewards/", { params }).then((r) => r.data),
  getConfig: () => api.get("/admin/rewards/configuration/").then((r) => r.data),
  updateConfig: (payload) => api.patch("/admin/rewards/configuration/", payload).then((r) => r.data),
  transactions: (params) => api.get("/admin/rewards/transactions/", { params }).then((r) => r.data),
  redemptions: (params) => api.get("/admin/rewards/redemptions/", { params }).then((r) => r.data),
  approveRedemption: (id, payload = {}) =>
    api.post(`/admin/rewards/redemptions/${id}/approve/`, payload).then((r) => r.data),
  markProcessing: (id, payload = {}) =>
    api.post(`/admin/rewards/redemptions/${id}/mark-processing/`, payload).then((r) => r.data),
  rejectRedemption: (id, payload) =>
    api.post(`/admin/rewards/redemptions/${id}/reject/`, payload).then((r) => r.data),
  markPaid: (id, payload = {}) =>
    api.post(`/admin/rewards/redemptions/${id}/mark-paid/`, payload).then((r) => r.data),
  suspendWallet: (id, payload) =>
    api.post(`/admin/rewards/wallets/${id}/suspend/`, payload).then((r) => r.data),
  reverseComplaintReward: (id, payload) =>
    api.post(`/admin/rewards/complaints/${id}/reverse/`, payload).then((r) => r.data),
  auditLogs: (params) => api.get("/admin/rewards/audit-logs/", { params }).then((r) => r.data),
  suspicious: () => api.get("/admin/rewards/suspicious/").then((r) => r.data),
};
