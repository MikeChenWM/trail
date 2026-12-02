import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, setHost } from "@trail/views";
import "@trail/views/styles.css";
import "./desktop.css";
import { desktopHost } from "./host";
import { subscribeOpen } from "./links";

setHost(desktopHost);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App subscribeOpen={subscribeOpen} />
  </StrictMode>,
);
