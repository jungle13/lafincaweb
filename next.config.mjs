/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      {
        source: '/chat_bot',
        destination: '/chat-bot',
        permanent: true,
      },
      {
        source: '/torre-de-control',
        destination: '/admin-pos',
        permanent: false,
      },
      {
        source: '/monitoreo',
        destination: '/admin-pos',
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
