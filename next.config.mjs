/** @type {import('next').NextConfig} */
const nextConfig = {
  // Self-contained server bundle for the Docker/ECS deploy (roadmap P5);
  // no effect on `next dev` / `next start` workflows.
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "puppeteer"],
  webpack: (config, { dev }) => {
    if (dev) {
      // Runtime state dirs are written DURING requests (SQLite WAL/backups,
      // resume artifacts, personal profile). Watching them makes every tailor
      // run trigger Fast Refresh rebuilds mid-flight (and can reset the SSE
      // progress stream). None of them are modules — ignore them.
      // RegExp is the most reliably-supported `ignored` form in watchpack.
      config.watchOptions = {
        ...config.watchOptions,
        ignored:
          /[\\/](node_modules|\.git|\.next|data|output|profile)[\\/]|tsconfig\.tsbuildinfo$/,
      };
    }
    return config;
  },
};

export default nextConfig;
