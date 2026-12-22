export interface PluginService {
  [version: `v${number}`]: {
    [method: string]: (...args: unknown[]) => Promise<unknown>
  }
}
