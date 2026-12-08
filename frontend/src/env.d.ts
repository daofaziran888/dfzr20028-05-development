/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string
  readonly VITE_APP_NAME?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** 手机核验页是无框架浏览器 ESM，测试中按相对路径加载，仅做副作用（DOM 渲染与监听）。 */
declare module '*/public/desk/spray/spray.js' {
  const page: Record<string, never>
  export default page
}
