const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL?.trim()
  || (import.meta.env.DEV ? 'http://localhost:4000' : '')).replace(/\/+$/, '');

function formatApiError(payload, status) {
  const message = payload.error || `Request failed (${status}).`;
  const fieldErrors = payload.details?.fieldErrors;
  const detailMessages = fieldErrors && typeof fieldErrors === 'object'
    ? Object.entries(fieldErrors)
      .flatMap(([field, errors]) => (
        Array.isArray(errors) ? errors.map((error) => `${field}: ${error}`) : []
      ))
      .slice(0, 3)
    : [];
  const formErrors = Array.isArray(payload.details?.formErrors)
    ? payload.details.formErrors.slice(0, 2)
    : [];

  return [message, ...detailMessages, ...formErrors].join(' ');
}

export async function apiRequest(path, { accessToken, method = 'GET', body, signal } = {}) {
  if (!accessToken) throw new Error('You must be signed in to access TwinVault data.');

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    signal,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const payload = await response.json().catch(() => null);
  if (!payload) throw new Error(`TwinVault API returned an unexpected response (${response.status}).`);
  if (!response.ok) {
    const error = new Error(formatApiError(payload, response.status));
    error.code = payload.code;
    throw error;
  }
  return payload;
}
