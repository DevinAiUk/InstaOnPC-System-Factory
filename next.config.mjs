/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: false,
  // vinext owns .next/types; native Next validators require a different shape.
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next-native',
  typescript: {
    ignoreBuildErrors: false,
  },
};

export default nextConfig;