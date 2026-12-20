// js/api.js — Lightweight zero-dependency client for The HandType Cricket API

const API_BASE = "http://127.0.0.1:8000";
const TOKEN_KEY = "handtype_api_token";
const PLAYER_KEY = "handtype_player_profile";

function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

function getPlayerProfile() {
  try {
    return JSON.parse(localStorage.getItem(PLAYER_KEY));
  } catch {
    return null;
  }
}

async function apiRequest(path, { method = "GET", body = null, auth = false } = {}) {
  const headers = { "Content-Type": "application/json" };

  if (auth) {
    const token = getToken();
    if (!token) throw new Error("No player token found. Call ensurePlayer() first.");
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null,
  });

  if (res.status === 204) return null;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `Request failed (${res.status})`);
  }
  return data;
}

/**
 * Ensures an anonymous player exists and stores the bearer token in localStorage.
 * Call this once on app boot (safe to call multiple times).
 */
export async function ensurePlayer(nickname = null) {
  const existingToken = getToken();
  if (existingToken) {
    return getPlayerProfile();
  }

  const payload = nickname ? { nickname } : {};
  const data = await apiRequest("/players", { method: "POST", body: payload });

  localStorage.setItem(TOKEN_KEY, data.token);
  const profile = { player_id: data.player_id, nickname: data.nickname };
  localStorage.setItem(PLAYER_KEY, JSON.stringify(profile));
  return profile;
}

/**
 * Updates the player's nickname (3-16 chars, alphanumeric/space/underscore).
 */
export async function updateNickname(nickname) {
  const data = await apiRequest("/players/me", {
    method: "PATCH",
    body: { nickname },
    auth: true,
  });
  localStorage.setItem(PLAYER_KEY, JSON.stringify({
    player_id: data.player_id,
    nickname: data.nickname,
  }));
  return data;
}

/**
 * Uploads a completed match record to the backend (idempotent).
 * Returns { accepted, duplicate, ... }.
 */
export async function uploadMatch(matchRecord) {
  await ensurePlayer();
  return apiRequest("/matches", {
    method: "POST",
    body: matchRecord,
    auth: true,
  });
}

/**
 * Fetches the player's latest 10 matches with ball-by-ball history.
 */
export async function fetchMyMatches() {
  await ensurePlayer();
  return apiRequest("/matches/me", { auth: true });
}

/**
 * Fetches the player's lifetime stats.
 */
export async function fetchMyStats() {
  await ensurePlayer();
  return apiRequest("/stats/me", { auth: true });
}

/**
 * Fetches the Top 20 leaderboard for a mode ("classic" | "timed" | "superover")
 * and period ("all" | "week"). Includes myRank if the player has a token.
 */
export async function fetchLeaderboard(mode = "classic", period = "all") {
  const token = getToken();
  return apiRequest(`/leaderboard?mode=${encodeURIComponent(mode)}&period=${encodeURIComponent(period)}`, {
    auth: Boolean(token),
  });
}

/**
 * Deletes the anonymous player and all server-side matches/stats.
 */
export async function deleteAccount() {
  await apiRequest("/players/me", { method: "DELETE", auth: true });
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(PLAYER_KEY);
}