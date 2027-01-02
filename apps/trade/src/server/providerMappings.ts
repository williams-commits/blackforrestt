import { prisma } from "./db";

export interface ProviderMapping {
  symbol: string;
  provider: string;
  externalSymbol: string;
  endpoint: string | null;
  enabled: boolean;
  priority: number;
}

export async function providerMappingsForProvider(provider: string): Promise<ProviderMapping[]> {
  return prisma.instrumentProviderMapping.findMany({
    where: { provider, enabled: true },
    orderBy: [{ priority: "asc" }, { symbol: "asc" }],
    select: {
      symbol: true,
      provider: true,
      externalSymbol: true,
      endpoint: true,
      enabled: true,
      priority: true,
    },
  });
}

export async function providerMappingFor(symbol: string, provider: string): Promise<ProviderMapping | null> {
  return prisma.instrumentProviderMapping.findUnique({
    where: { symbol_provider: { symbol: symbol.toUpperCase(), provider } },
    select: {
      symbol: true,
      provider: true,
      externalSymbol: true,
      endpoint: true,
      enabled: true,
      priority: true,
    },
  });
}
