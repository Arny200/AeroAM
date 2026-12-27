"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const stocks = require("./aviationStocks");

test("publicly traded aviation companies use their exchange tickers", () => {
  for (const id of ["boeing", "airbus", "embraer", "ryanair"]) {
    assert.equal(stocks.getCompany(id).listed, true);
  }
  assert.equal(stocks.getCompany("embraer").ticker, "EMBJ3.SA");
});

test("non-listed airline prices are deterministic and explicitly separate from market data", () => {
  const aerLingus = stocks.getCompany("aer-lingus");
  const first = stocks.createSimulatedPrices(aerLingus.id, Date.UTC(2026, 11, 27));
  const second = stocks.createSimulatedPrices(aerLingus.id, Date.UTC(2026, 11, 27));
  assert.equal(aerLingus.listed, false);
  assert.equal(aerLingus.currency, null);
  assert.equal(first.length, 180);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, stocks.createSimulatedPrices("etihad", Date.UTC(2026, 11, 27)));
});

test("Yahoo chart parsing omits missing closes and rejects insufficient history", () => {
  const timestamps = Array.from({ length: 36 }, (_entry, index) => 1_700_000_000 + index * 86_400);
  const closes = timestamps.map((_timestamp, index) => 100 + index);
  closes[4] = null;
  const prices = stocks.parseYahooChart({
    chart: { result: [{ timestamp: timestamps, indicators: { quote: [{ close: closes }] } }] }
  });
  assert.equal(prices.length, 35);
  assert.equal(prices.at(-1).close, 135);
  assert.throws(() => stocks.parseYahooChart({ chart: { result: [] } }), /no historical prices/);
  assert.throws(() => stocks.parseYahooChart({
    chart: { result: [{ timestamp: [1], indicators: { quote: [{ close: [100] }] } }] }
  }), /too few historical prices/);
});
