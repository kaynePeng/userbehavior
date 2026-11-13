import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    // 端口被占用时自动顺延到下一个可用端口（默认行为），不再强制报错退出
    // strictPort: true,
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
