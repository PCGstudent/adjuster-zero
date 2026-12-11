const demoAgent = process.env.ADJUSTER_DEMO_AGENT_URL;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  distDir: process.env.ADJUSTER_NEXT_DIST || ".next",
  // Keep the API address stable for open demo tabs when the agent process changes.
  ...(demoAgent && {
    env: { NEXT_PUBLIC_AGENT_URL: "" },
    experimental: { proxyTimeout: 180_000 },
    async rewrites() {
      return [{ source: "/api/:path*", destination: `${demoAgent}/api/:path*` }];
    },
  }),
};

export default nextConfig;
