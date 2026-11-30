import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // pg 用到 Node 原生模組，不要讓 bundler 打包它。
  serverExternalPackages: ['pg'],
};

export default nextConfig;
