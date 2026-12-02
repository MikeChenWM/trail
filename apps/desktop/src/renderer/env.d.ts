import type { TrailBridge } from "../preload/index";

declare global {
  interface Window {
    trail: TrailBridge;
  }
}
