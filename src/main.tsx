import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
// Original Gorge Reborn engine (BSP map + TF2 props) with a typed bridge for the explorer systems.
import "./main.js";
import { startRuntime } from "./systems/runtime";
import App from "./App";

startRuntime();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
