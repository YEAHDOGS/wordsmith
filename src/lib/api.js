// Fetch wrapper for the wordsmith API. The web app uses its HttpOnly session cookie; native apps send a bearer token.
import { isTauri } from '@tauri-apps/api/core';
import { TRIAL_ENDED } from './models.js';

// Native bundles have no same-origin API, so they are built with VITE_API_BASE=https://wordsmith.dogs.red.
const API_BASE = import.meta.env.VITE_API_BASE || '';
const TOKEN_KEY = 'ws_session_token';
const DEMO_KEY = 'ws_demo';
const NO_CONTENT = 204;
const DEMO_STATUS = 403;
export const DEMO_CODE = 'demo';
const DEMO_MESSAGE = 'This is the demo: nothing is sent to the server. Sign in to use this.';

export const IS_NATIVE = isTauri();
const PAYMENT_REQUIRED = 402;
/** Called when the server says the free trial is over (auth.svelte.js shows the paywall). @type {() => void} */
let onTrialEnded = () => {};
/** @param {() => void} handler */
export function whenTrialEnds(handler) {
  onTrialEnded = handler;
}

/** API error with the HTTP status, the server's code when it sent one (src/lib/models.js), and the whole answer. */
export class ApiError extends Error {
  /** @param {number} status @param {string} message @param {string} [code] @param {any} [data] */
  constructor(status, message, code, data) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

/** Session token for native apps (web relies on the cookie). */
export const sessionToken = {
  get: () => localStorage.getItem(TOKEN_KEY),
  /** @param {string | null} token */
  set: (token) => (token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY)),
};

/** Demo mode: the app runs on sample data in memory and no request ever leaves the device. */
export const demoMode = {
  get: () => localStorage.getItem(DEMO_KEY) === '1',
  /** @param {boolean} on */
  set: (on) => (on ? localStorage.setItem(DEMO_KEY, '1') : localStorage.removeItem(DEMO_KEY)),
};

/** Refuses a request in demo mode, before anything reaches the network. */
function refuseInDemo() {
  if (demoMode.get()) throw new ApiError(DEMO_STATUS, DEMO_MESSAGE, DEMO_CODE);
}

/**
 * Calls the API and returns parsed JSON (null for 204).
 * @param {string} path
 * @param {{ method?: string, body?: any, signal?: AbortSignal }} [options] `signal` gives the request up early
 */
export async function api(path, { method = 'GET', body, signal } = {}) {
  refuseInDemo();
  /** @type {Record<string, string>} */
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = sessionToken.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(API_BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: API_BASE ? 'omit' : 'same-origin',
    signal,
  });
  if (response.status === NO_CONTENT) return null;
  const data = await response.json().catch(() => ({}));
  // Only the trial's own refusal locks the app, never some other payment-required answer passed along.
  if (response.status === PAYMENT_REQUIRED && data.code === TRIAL_ENDED) onTrialEnded();
  if (!response.ok && response.status !== 202) throw new ApiError(response.status, data.error || `Request failed (${response.status})`, data.code, data);
  return data;
}

/**
 * Uploads a file as the raw request body, reporting progress (fetch can't report upload progress, XHR can).
 * @param {string} path
 * @param {File} file
 * @param {(fraction: number) => void} onProgress
 * @param {Record<string, string>} [headers] more request headers (a tape's X-Tape)
 * @returns {Promise<any>}
 */
export function uploadFile(path, file, onProgress, headers = {}) {
  refuseInDemo();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', API_BASE + path);
    xhr.withCredentials = !API_BASE;
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    const token = sessionToken.get();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    xhr.onload = () => {
      // A gateway error page (502, 524) isn't JSON: it still has to settle the upload, or the import queue waits forever.
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || '{}') ?? {};
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data.error || `Upload failed (${xhr.status})`, data.code));
    };
    xhr.onerror = () => reject(new TypeError('Network error during upload'));
    xhr.onabort = () => reject(new TypeError('Upload was stopped'));
    xhr.ontimeout = () => reject(new TypeError('Upload timed out'));
    xhr.send(file);
  });
}

/**
 * URL an <img> or <video> can load. Same-origin web uses the cookie directly (and keeps video Range seeking);
 * bearer-token clients (native apps) fetch the file once into a blob URL.
 * @param {string} path
 */
export async function mediaUrl(path) {
  refuseInDemo();
  const token = sessionToken.get();
  if (!token && !API_BASE) return path;
  const response = await fetch(API_BASE + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) throw new ApiError(response.status, 'Could not load attachment');
  return URL.createObjectURL(await response.blob());
}

/** Absolute URL of an API path, for links the browser opens directly. @param {string} path */
export function apiUrl(path) {
  return (API_BASE || location.origin) + path;
}
