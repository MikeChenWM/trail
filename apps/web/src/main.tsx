import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, setHost } from "@trail/views";
import "@trail/views/styles.css";
import { endSignIns, webHost } from "./host";

setHost(webHost);
void endSignIns();
window.addEventListener("online", () => void endSignIns());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
