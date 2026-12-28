export const SERVER_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:9000";
export const CAMERA_BASE = import.meta.env.VITE_CAMERA_AI_BASE || "http://127.0.0.1:9001";
export const API_BASE = `${SERVER_BASE}/api/v1`;

export async function apiFetch(endpoint, options = {}) {
  const { timeoutMs, ...requestOptions } = options;
  const controller = timeoutMs ? new AbortController() : null;
  const timeoutId = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  const token = localStorage.getItem("pms_token");
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...requestOptions.headers,
  };

  let response;
  try {
    response = await fetch(`${API_BASE}${endpoint}`, {
      ...requestOptions,
      headers,
      ...(controller && !requestOptions.signal ? { signal: controller.signal } : {}),
    });
  } catch (error) {
    if (controller?.signal.aborted) throw new Error("The server took too long to respond. Please try again.");
    throw error;
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let errorDetail = "Request failed";
    try {
      const errJson = await response.json();
      errorDetail = errJson.detail || errJson.message || errorDetail;
    } catch {
      // Non-JSON error body; keep the generic message.
    }
    // Session expired or revoked (logout elsewhere, password/role change): return to sign-in.
    if (response.status === 401 && token && !["/auth/login", "/auth/change-password", "/auth/mfa/verify"].includes(endpoint)) {
      localStorage.removeItem("pms_token");
      window.dispatchEvent(new CustomEvent("pms:session-ended"));
    }
    if (response.status === 403 && errorDetail === "MFA_SETUP_REQUIRED") {
      window.dispatchEvent(new CustomEvent("pms:mfa-setup-required"));
      errorDetail = "You must set up two-factor authentication before continuing.";
    }
    if (response.status === 403 && errorDetail === "PASSWORD_CHANGE_REQUIRED") {
      window.dispatchEvent(new CustomEvent("pms:password-change-required"));
      errorDetail = "You must change your password before continuing.";
    }
    throw new Error(typeof errorDetail === "string" ? errorDetail : "Request failed");
  }

  // If response is a file download (like CSV)
  const contentType = response.headers.get("content-type");
  if (contentType && contentType.includes("text/csv")) {
    return response.blob();
  }

  return response.json();
}

// Auth APIs
export const login = (username, password) =>
  apiFetch("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });

export const getCurrentUser = () => apiFetch("/auth/me");
export const verifyMfa = (mfa_token, code) =>
  apiFetch("/auth/mfa/verify", { method: "POST", body: JSON.stringify({ mfa_token, code }) });
export const mfaSetup = () => apiFetch("/auth/mfa/setup", { method: "POST" });
export const mfaEnable = code => apiFetch("/auth/mfa/enable", { method: "POST", body: JSON.stringify({ code }) });
export const changePassword = (current_password, new_password) =>
  apiFetch("/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ current_password, new_password }),
  });

// Media access (ISO 27001 A.8.3): streams, frames, snapshots and the live feed need a
// short-lived signed token in the URL because <img> and WebSocket cannot send headers.
let mediaToken = null;
let mediaRefreshTimer = null;

export async function refreshMediaToken() {
  const result = await apiFetch("/auth/media-token");
  mediaToken = result.media_token;
  return result;
}

export async function startMediaTokenRefresh() {
  stopMediaTokenRefresh();
  const result = await refreshMediaToken();
  const everyMs = Math.max(60, Math.floor((result.expires_in || 900) * 0.6)) * 1000;
  mediaRefreshTimer = window.setInterval(() => {
    refreshMediaToken().catch(error => console.warn("Media token refresh failed", error));
  }, everyMs);
}

export function stopMediaTokenRefresh() {
  if (mediaRefreshTimer) window.clearInterval(mediaRefreshTimer);
  mediaRefreshTimer = null;
  mediaToken = null;
}

export function mediaUrl(url) {
  if (!url || !mediaToken) return url;
  return `${url}${url.includes("?") ? "&" : "?"}mt=${encodeURIComponent(mediaToken)}`;
}

// Snapshot evidence stored by this system is served by the API and needs the media token.
export function evidenceUrl(path) {
  if (!path) return path;
  return path.startsWith("http") ? path : mediaUrl(`${SERVER_BASE}${path}`);
}
export const logout = () => apiFetch("/auth/logout", { method: "POST" });
export const getRoles = () => apiFetch("/roles");

// Company APIs
export const getCompanies = () => apiFetch("/companies");

// Sites APIs
export const getSites = () => apiFetch("/sites");
export const syncSitesFromPMS = () =>
  apiFetch("/sites/sync-pms", { method: "POST" });
export const createSite = (data) =>
  apiFetch("/sites", { method: "POST", body: JSON.stringify(data) });
export const updateSite = (id, data) =>
  apiFetch(`/sites/${id}`, { method: "PUT", body: JSON.stringify(data) });

// Cameras APIs
export const getCameras = (siteId) =>
  apiFetch(siteId ? `/cameras?site_id=${siteId}` : "/cameras");
export const registerCamera = (data) =>
  apiFetch("/cameras", { method: "POST", body: JSON.stringify(data) });
export const updateCamera = (id, data) =>
  apiFetch(`/cameras/${id}`, { method: "PUT", body: JSON.stringify(data) });
export const testCamera = (id) =>
  apiFetch(`/cameras/${id}/test`, { method: "POST" });
export const startCamera = (id) =>
  apiFetch(`/cameras/${id}/start`, { method: "POST" });
export const stopCamera = (id) =>
  apiFetch(`/cameras/${id}/stop`, { method: "POST" });
export const restartCamera = (id) =>
  apiFetch(`/cameras/${id}/restart`, { method: "POST" });
export const deleteCamera = (id) =>
  apiFetch(`/cameras/${id}`, { method: "DELETE" });
export const getCameraHealth = (id) => apiFetch(`/cameras/${id}/health`);

// AI Configuration APIs
export const getCameraConfigs = (cameraId) =>
  apiFetch(`/cameras/${cameraId}/configurations`);
export const createConfigDraft = (cameraId, data) =>
  apiFetch(`/cameras/${cameraId}/configurations`, {
    method: "POST",
    body: JSON.stringify(data),
  });
export const publishConfig = (configId) =>
  apiFetch(`/configurations/${configId}/publish`, { method: "POST" });
export const rollbackConfig = (configId) =>
  apiFetch(`/configurations/${configId}/rollback`, { method: "POST" });
export const testConfig = (configId) =>
  apiFetch(`/configurations/${configId}/test`, { method: "POST" });

// Monitoring APIs
export const getMonitoringSummary = (siteId) =>
  apiFetch(siteId ? `/monitoring/summary?site_id=${siteId}` : "/monitoring/summary");

// Vehicle Events APIs
export const getEvents = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiFetch(`/events?${query}`);
};
export const getEventDetails = (id) => apiFetch(`/events/${id}`);
export const reviewEvent = (id, data) =>
  apiFetch(`/events/${id}/review`, {
    method: "PUT",
    body: JSON.stringify(data),
  });

// Set the true vehicle type: reprices the unpaid ticket and keeps the image for training.
export const correctEventType = (id, vehicleType) =>
  apiFetch(`/events/${id}/correct-type`, {
    method: "POST",
    body: JSON.stringify({ vehicle_type: vehicleType }),
  });
export const correctTicketType = (id, vehicleType) =>
  apiFetch(`/tickets/${id}/correct-type`, {
    method: "POST",
    body: JSON.stringify({ vehicle_type: vehicleType }),
  });

export const getTypeRefinerStatus = () => apiFetch("/type-refiner");

// Tickets & Reconciliation APIs
export const getTickets = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiFetch(`/tickets?${query}`);
};
export const syncTickets = (siteId) =>
  apiFetch(siteId ? `/tickets/sync?site_id=${siteId}` : "/tickets/sync", {
    method: "POST",
  });
// The AI check covers a date range (local dates, both inclusive; the server
// defaults to today) so it stays fast as the ticket history grows.
const reconciliationQuery = (siteId, startDate, endDate) => {
  const params = new URLSearchParams();
  if (siteId) params.set("site_id", siteId);
  if (startDate) params.set("start_date", startDate);
  if (endDate) params.set("end_date", endDate);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
};
export const getReconciliation = (siteId, startDate, endDate) =>
  apiFetch(`/reconciliation${reconciliationQuery(siteId, startDate, endDate)}`);
export const runReconciliation = (siteId, startDate, endDate) =>
  apiFetch(`/reconciliation/run${reconciliationQuery(siteId, startDate, endDate)}`, {
    method: "POST",
  });

// Reports APIs
export const getReports = (siteId, date) => {
  const params = new URLSearchParams({ start_date: date, end_date: date });
  if (siteId) params.set("site_id", siteId);
  return apiFetch(`/reports/vehicles?${params}`);
};
export const exportReportCsv = (siteId, date) => {
  const params = new URLSearchParams({ format: "csv", start_date: date, end_date: date });
  if (siteId) params.set("site_id", siteId);
  return apiFetch(`/reports/export?${params}`);
};
export const getCustomReportSchema = () => apiFetch("/reports/custom/schema", { timeoutMs: 15000 });
export const runCustomReport = data => apiFetch("/reports/custom/query", {
  method: "POST",
  body: JSON.stringify(data),
});
export const getSavedReportFormats = () => apiFetch("/reports/custom/saved");
export const saveReportFormat = data => apiFetch("/reports/custom/saved", {
  method: "POST",
  body: JSON.stringify(data),
});
export const deleteReportFormat = id => apiFetch(`/reports/custom/saved/${id}`, { method: "DELETE" });

// Alerts APIs
export const getAlerts = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiFetch(`/alerts?${query}`);
};
export const acknowledgeAlert = (id) =>
  apiFetch(`/alerts/${id}/acknowledge`, { method: "POST" });
export const resolveAlert = (id, notes) =>
  apiFetch(`/alerts/${id}/resolve`, {
    method: "POST",
    body: JSON.stringify({ notes }),
  });

// Audit Logs APIs
export const getAuditLogs = (params = {}) => {
  const query = new URLSearchParams(params).toString();
  return apiFetch(`/audit-logs?${query}`);
};

// Users APIs
export const getUsers = () => apiFetch("/users");
export const createUser = (data) =>
  apiFetch("/users", { method: "POST", body: JSON.stringify(data) });
export const updateUser = (id, data) =>
  apiFetch(`/users/${id}`, { method: "PUT", body: JSON.stringify(data) });
export const resetUserPassword = (id, new_password) =>
  apiFetch(`/users/${id}/reset-password`, { method: "POST", body: JSON.stringify({ new_password }) });
export const unlockUser = id => apiFetch(`/users/${id}/unlock`, { method: "POST" });
export const resetUserMfa = id => apiFetch(`/users/${id}/reset-mfa`, { method: "POST" });

// WebSocket Helper
export function connectWebSocket(onMessage, onOpen, onClose) {
  const wsBase = CAMERA_BASE.replace(/^http/, "ws");
  const ws = new WebSocket(mediaUrl(`${wsBase}/ws`));
  ws.onopen = () => {
    if (onOpen) onOpen();
  };
  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (onMessage) onMessage(data);
    } catch (e) {
      console.error("WS Parse error", e);
    }
  };
  ws.onclose = () => {
    if (onClose) onClose();
  };
  return ws;
}
