import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AppProvider } from "./state";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </StrictMode>,
);

// On phones, .stack tables show each cell with its column name (see styles.css).
new MutationObserver(() => {
  for (const cell of document.querySelectorAll<HTMLTableCellElement>(".stack td:not([data-l])")) {
    cell.dataset.l = cell.closest("table")?.tHead?.rows[0]?.cells[cell.cellIndex]?.textContent ?? "";
  }
}).observe(document.body, { childList: true, subtree: true });
