const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const normalizedConfiguredApiBaseUrl = configuredApiBaseUrl
  ?.replace(/\/+$/, '')
  .replace(/\/api$/i, '');

export const API_BASE_URL = (
  normalizedConfiguredApiBaseUrl ||
  `${window.location.protocol}//${window.location.hostname}:8000`
).replace(/\/+$/, '');
