const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();

export const API_BASE_URL = (
  configuredApiBaseUrl ||
  `${window.location.protocol}//${window.location.hostname}:8000`
).replace(/\/+$/, '');
