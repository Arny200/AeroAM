"use strict";

const companies = Object.freeze([
  { id: "boeing", name: "Boeing", ticker: "BA", exchange: "NYSE", currency: "USD", yahooSymbol: "BA", listed: true },
  { id: "airbus", name: "Airbus", ticker: "AIR.PA", exchange: "Euronext Paris", currency: "EUR", yahooSymbol: "AIR.PA", listed: true },
  { id: "embraer", name: "Embraer", ticker: "EMBJ3.SA", exchange: "B3", currency: "BRL", yahooSymbol: "EMBJ3.SA", listed: true },
  { id: "ryanair", name: "Ryanair", ticker: "RYAAY", exchange: "NASDAQ ADR", currency: "USD", yahooSymbol: "RYAAY", listed: true },
  { id: "aer-lingus", name: "Aer Lingus", ticker: "SIM", exchange: "Simulated", currency: null, yahooSymbol: null, listed: false },
  { id: "etihad", name: "Etihad Airways", ticker: "SIM", exchange: "Simulated", currency: null, yahooSymbol: null, listed: false },
  { id: "emirates", name: "Emirates", ticker: "SIM", exchange: "Simulated", currency: null, yahooSymbol: null, listed: false },
  { id: "qatar-airways", name: "Qatar Airways", ticker: "SIM", exchange: "Simulated", currency: null, yahooSymbol: null, listed: false },
  { id: "air-india", name: "Air India", ticker: "SIM", exchange: "Simulated", currency: null, yahooSymbol: null, listed: false }
]);

function getCompany(id) {
  return companies.find((company) => company.id === id);
}

function parseYahooChart(payload) {
  const result = payload?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(timestamps) || !Array.isArray(closes)) {
    throw new Error("The market data provider returned no historical prices.");
  }
  const prices = timestamps.flatMap((timestamp, index) => {
    const close = closes[index];
    if (!Number.isFinite(timestamp) || !Number.isFinite(close) || close <= 0) return [];
    return [{ date: new Date(timestamp * 1000).toISOString().slice(0, 10), close }];
  }).slice(-260);
  if (prices.length < 34) throw new Error("The market data provider returned too few historical prices.");
  return prices;
}

function createSimulatedPrices(companyId, now = Date.now()) {
  const company = getCompany(companyId);
  if (!company || company.listed) throw new Error("Simulated prices are only available for non-listed companies.");
  let seed = 2166136261;
  for (const character of company.id) seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4_294_967_296;
  };
  let value = 70 + random() * 60;
  const startTime = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate() - 179
  );
  return Array.from({ length: 180 }, (_entry, index) => {
    const dailyChange = (random() - 0.49) * 0.035;
    value = Math.max(12, value * (1 + dailyChange));
    return {
      date: new Date(startTime + index * 86_400_000).toISOString().slice(0, 10),
      close: Number(value.toFixed(2))
    };
  });
}

module.exports = { companies, getCompany, parseYahooChart, createSimulatedPrices };
