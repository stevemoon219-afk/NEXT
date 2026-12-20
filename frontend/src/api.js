/**
 * Backend base URL for the HUD.
 *  - Vite dev server (5174): talk to the FastAPI backend on 8000.
 *  - Built and served by FastAPI at /hud/: same origin, so it also works
 *    over Tailscale or any other hostname.
 */
export const API = import.meta.env.DEV ? "http://localhost:8000" : window.location.origin;
export const WS  = API.replace(/^http/, "ws") + "/ws";
