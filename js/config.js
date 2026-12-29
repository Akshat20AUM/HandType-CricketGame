// js/config.js — Central API configuration for The HandType Cricket

export const API_BASE_URL = 'https://7hrbo6x3t6.execute-api.ap-south-1.amazonaws.com';
export const REQUEST_TIMEOUT_MS = 5000;

/**
 * Ensures any non-localhost API URL uses HTTPS.
 */
export function resolveApiBaseUrl(rawUrl = API_BASE_URL) {
  const url = new URL(rawUrl);
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (!isLocal && url.protocol !== 'https:') {
    throw new Error('Insecure API URL blocked: HTTPS is required for non-localhost endpoints.');
  }
  return url.origin;
}