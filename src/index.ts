/**
 * Root entry point: `@vesa-gg/core`, for Node consumers (scrim-bot).
 * Re-exports the runtime-neutral surface plus the Node-only services.
 * Code that must run in a Cloudflare Worker imports `@vesa-gg/core/web`.
 */
export * from "./web";

// Node-only services
export * from "./services/mmr";
export * from "./services/hugging-face";
