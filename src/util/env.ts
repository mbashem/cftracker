const backendApiBaseUrl = import.meta.env.VITE_BACKEND_API_URL?.replace(/\/+$/, "");
export const BACKEND_API_URL = backendApiBaseUrl ? `${backendApiBaseUrl}/v1` : undefined;
export const IS_DEBUG_MODE = import.meta.env.VITE_DEBUG_MODE === "true";
