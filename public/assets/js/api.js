import { getGuestSessionId } from './storage.js';

export class ApiError extends Error {
  constructor(code, message, status, retryAfterSeconds = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function baseHeaders(isJson = true) {
  const headers = {
    'X-Requested-With': 'fetch',
    'X-Guest-Session-Id': getGuestSessionId(),
  };
  if (isJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

async function parseResponse(res) {
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    const err = data.error || {};
    throw new ApiError(
      err.code || 'HTTP_ERROR',
      err.message || `Request failed (${res.status})`,
      res.status,
      err.retryAfterSeconds || null
    );
  }
  return data;
}

export async function apiGet(path) {
  const res = await fetch(path, {
    method: 'GET',
    credentials: 'same-origin',
    headers: {
      'X-Guest-Session-Id': getGuestSessionId(),
    },
  });
  return parseResponse(res);
}

export async function apiPostJson(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: baseHeaders(true),
    body: JSON.stringify(body),
  });
  return parseResponse(res);
}

export async function apiPostForm(path, formData) {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: baseHeaders(false),
    body: formData,
  });
  return parseResponse(res);
}

export async function apiDelete(path) {
  const res = await fetch(path, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: baseHeaders(false),
  });
  return parseResponse(res);
}

/**
 * Calls POST /api/roadmap using SSE streaming and falls back cleanly on JSON responses.
 */
export async function streamRoadmap(body, { onStatus, onChunk } = {}) {
  const res = await fetch('/api/roadmap', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      ...baseHeaders(true),
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify(body),
  });

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('text/event-stream')) {
    return parseResponse(res);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completedPayload = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex;
    while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
      const rawBlock = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      const lines = rawBlock.split('\n');
      let eventName = 'message';
      let dataLine = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      let parsed = {};
      try {
        parsed = JSON.parse(dataLine);
      } catch {
        continue;
      }
      if (eventName === 'status' && onStatus) onStatus(parsed);
      else if (eventName === 'chunk' && onChunk) onChunk(parsed);
      else if (eventName === 'complete') completedPayload = parsed;
      else if (eventName === 'error') {
        const err = parsed.error || {};
        throw new ApiError(err.code || 'UPSTREAM_GEMINI_ERROR', err.message || 'Stream error', 500, err.retryAfterSeconds || null);
      }
    }
  }

  if (!completedPayload) {
    throw new ApiError('UPSTREAM_GEMINI_ERROR', 'Stream ended before completion.', 502);
  }
  return completedPayload;
}

export async function apiPostTts(body, options = {}) {
  const res = await fetch('/api/voice/tts', {
    method: 'POST',
    credentials: 'same-origin',
    headers: baseHeaders(true),
    body: JSON.stringify(body),
    signal: options.signal,
  });
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.startsWith('audio/')) {
    return { audioBlob: await res.blob(), fallback: null };
  }
  return parseResponse(res);
}
