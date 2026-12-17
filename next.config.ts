import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The portfolio PDF route reads its fonts and logo from disk, so they ship with it on Vercel
  outputFileTracingIncludes: {
    "/student/export/*": ["src/app/assets/fonts/**/*", "src/app/assets/logo.png"],
  },
  cacheComponents: true,
  images: {
    // 75 is the default; 90 is for photos (the homepage "Made by" photo)
    qualities: [75, 90],
  },
  partialPrefetching: true,
  experimental: {
    agentUpgrade: "security",
  },
};

export default nextConfig;
