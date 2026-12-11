// The e2e stack's ports, in one place for playwright.config.ts and support/stack.ts.
// None of them is a port the developer's own servers use (5173/5174, 8000/8001, 8010).
export const API_PORT = 8100;
export const COLLAB_PORT = 8110;
export const WEB_PORT = 5273;
export const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;
