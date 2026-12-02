import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    // Lokal gegen die deployte App: VITE_API_PROXY=https://<cloudfront-domain> npm run dev
    proxy: Object.fromEntries(
      ["/api", "/config.json"].map((path) => [
        path,
        { target: process.env.VITE_API_PROXY ?? "http://localhost:3000", changeOrigin: true },
      ]),
    ),
  },
  test: {
    coverage: { provider: "v8", reporter: ["text", "lcov"], include: ["src/**/*.ts"], exclude: ["src/**/*.test.ts"] },
  },
});
