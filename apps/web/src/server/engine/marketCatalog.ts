export interface MarketCatalogEntry {
  finnhubEnabled: boolean;
}

export function filterMarketCatalog<T extends MarketCatalogEntry>(instruments: readonly T[]): T[] {
  return instruments.filter((instrument) => instrument.finnhubEnabled);
}
