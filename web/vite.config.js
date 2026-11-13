import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // 监听所有网卡（等价 0.0.0.0），启动日志会列出本机各网卡的访问地址。
    host: true,
    port: 5173,
    // 端口被占用时自动顺延到下一个可用端口（默认行为），不再强制报错退出
    // strictPort: true,
    // 前端只打同源：/v1 与 /health 交给 Vite 转给本地 API。
    // 这样不受后端 CORS 白名单限制（dev 端口顺延到 5199 也不会掉），cookie 按 host 仍然生效。
    proxy: {
      '/v1': { target: 'http://127.0.0.1:8100', changeOrigin: false },
      '/health': { target: 'http://127.0.0.1:8100', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // 稳定不变的大依赖单独成块：业务代码改动时这两块还能吃缓存
        manualChunks: {
          react: ['react', 'react-dom', 'react-dom/client'],
          echarts: ['echarts/core', 'echarts/charts', 'echarts/components', 'echarts/renderers'],
        },
      },
    },
  },
});
