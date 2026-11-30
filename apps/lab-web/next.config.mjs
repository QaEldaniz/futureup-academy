/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lint is not part of the lab-web build yet (typecheck still runs).
  eslint: { ignoreDuringBuilds: true },
  poweredByHeader: false,
  async rewrites() {
    // Dev / no-nginx fallback: the browser calls same-origin /api/lab/*, Next proxies to lab-api.
    // In prod nginx routes /api/lab/ straight to lab-api (see docs/qa-lab/ARCHITECTURE.md).
    const api = (process.env.LAB_API_URL || 'http://localhost:4100').replace(/\/$/, '');
    return [{ source: '/api/lab/:path*', destination: `${api}/api/lab/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
