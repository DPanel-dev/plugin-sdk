// Isolated app contract for type checks only.
export interface PluginService {
  v1: {
    getContainerList(option?: { image?: string; siteTitle?: string }): Promise<{
      list: { Id: string; Names: string[]; Image: string; State: string; Status: string }[]
    }>
  }
}
