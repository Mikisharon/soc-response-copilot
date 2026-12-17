import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// GitHub Pages serves the app from /soc-response-copilot/; the hash router keeps page refreshes working there.
export default defineConfig({
  base: "/soc-response-copilot/",
  plugins: [react()],
  server: { port: 5173, strictPort: true },
});
