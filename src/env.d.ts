import type { NexApi } from "../electron/preload";

declare global {
  interface Window {
    nexApi: NexApi;
  }
}

export {};
