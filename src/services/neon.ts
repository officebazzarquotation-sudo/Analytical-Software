export interface NeonServiceCheck {
  configured: boolean
  ok: boolean
  detail: string
  meta?: Record<string, string | number | boolean | null>
}

export interface NeonStatus {
  mode?: "demo"
  configured?: boolean
  branch?: string | null
  branchId?: string | null
  services?: {
    postgres: NeonServiceCheck
    auth: NeonServiceCheck
    functions: NeonServiceCheck
    aiGateway: NeonServiceCheck
    realtime: NeonServiceCheck
  }
}

export async function fetchNeonStatus(): Promise<NeonStatus> {
  const response = await fetch("/__ob/neon/status", { cache: "no-store" })
  if (!response.ok) throw new Error("Unable to check Neon services.")
  return response.json() as Promise<NeonStatus>
}

export async function sealNeonCoverageQuery(): Promise<{ url: string; sealedQuery: unknown }> {
  const response = await fetch("/__ob/neon/realtime/seal", { method: "POST", cache: "no-store" })
  if (!response.ok) throw new Error("Unable to seal Realtime query.")
  return response.json() as Promise<{ url: string; sealedQuery: unknown }>
}

export async function fetchNeonAuthConfig(): Promise<{ baseUrl: string }> {
  const response = await fetch("/__ob/neon/auth/config", { cache: "no-store" })
  if (!response.ok) throw new Error("Unable to load Neon Auth config.")
  return response.json() as Promise<{ baseUrl: string }>
}
