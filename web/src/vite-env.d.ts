/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ISSUES_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '*.yml' {
  const value: unknown
  export default value
}

declare module '*.yaml' {
  const value: unknown
  export default value
}
