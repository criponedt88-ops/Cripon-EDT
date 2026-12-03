/// <reference types="vite/client" />
declare module 'highs/runtime?url' {
  const url: string;
  export default url;
}
interface ImportMetaEnv {
  readonly VITE_DEMO_MODE?: string;
}
