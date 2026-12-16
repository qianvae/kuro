import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // 打包后 Electron 通过 file 协议加载 dist/index.html。资源路径相对于入口文件解析，应用移动后仍能找到脚本和样式。
  base: './',
  build: {
    chunkSizeWarningLimit: 850,
    // 把 Three.js 放进独立产物，方便区分渲染库和业务代码的体积。这只控制拆包，不会自动延迟加载。
    rollupOptions: {
      output: { manualChunks: { three: ['three'] } },
    },
  },
})
