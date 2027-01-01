import { describe, expect, it, vi } from "vitest";
import { fetchLitmarketGenres, parseLitmarketGenres, parseLitnetPopular, fetchLitnetPopular, parseAuthorTodayMonthly, fetchAuthorTodayMonthly } from "../agents/ru-market-sources.js";

const fixture = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"ItemList","itemListElement":[{"item":{"name":"Фэнтези","url":"https://litmarket.ru/books/genres/fantasy","description":"Книги в жанре Фэнтези — 50379 произведений"}},{"item":{"name":"Фэнтези","url":"https://litmarket.ru/books/genres/fantasy","description":"50379 произведений"}},{"item":{"name":"Подмена","url":"https://example.com/books/genres/foo","description":"999 произведений"}}]}</script>`;

describe("Russian market sources", () => {
  it("parses Author.Today monthly listing without inventing sales", () => {
    const html = `<div class="book-row"><div class="book-title"><a data-pjax href="/work/123">Тест</a></div><div class="book-author"><a href="/u/a">Автор</a></div></div>`;
    expect(parseAuthorTodayMonthly(html, "date")).toEqual([{ source: "author-today", title: "Тест", author: "Автор", rank: 1, metric: "listing_position", period: "month", url: "https://author.today/work/123", collectedAt: "date" }]);
  });
  it("rejects Author.Today pages without books", async () => {
    const mock = vi.fn().mockResolvedValue({ ok: true, text: async () => "<html></html>" });
    await expect(fetchAuthorTodayMonthly(mock as unknown as typeof fetch)).rejects.toThrow("произведения не найдены");
  });
  it("parses Litnet book cards into ranking position without inventing sales", () => {
    const html = `<div class="row book-item" data-bookItemId="123"><h4 class="book-title"><a href="/ru/book/test-b123"><span>Тестовая книга</span></a></h4><p><a class="author" href="/ru/example">Автор</a></p></div>`;
    expect(parseLitnetPopular(html, "date")).toEqual([{ source: "litnet", title: "Тестовая книга", author: "Автор", rank: 1, metric: "listing_position", url: "https://litnet.com/ru/book/test-b123", collectedAt: "date" }]);
  });
  it("rejects a Litnet page without ranking cards", async () => {
    const mock = vi.fn().mockResolvedValue({ ok: true, text: async () => "<html></html>" });
    await expect(fetchLitnetPopular(mock as unknown as typeof fetch)).rejects.toThrow("карточки книг недоступны");
  });
  it("reads public genre supply counts without duplicates or external links", () => {
    expect(parseLitmarketGenres(fixture, "2026-10-25T00:00:00Z")).toEqual([{
      source: "litmarket", genre: "Фэнтези", booksCount: 50379, metric: "published_books",
      url: "https://litmarket.ru/books/genres/fantasy", collectedAt: "2026-10-25T00:00:00Z",
    }]);
  });
  it("rejects missing structured data", () => {
    expect(parseLitmarketGenres("<html></html>", "now")).toEqual([]);
  });
  it("reports failures rather than inventing results", async () => {
    const mock = vi.fn().mockResolvedValue({ ok: true, text: async () => "<html></html>" });
    await expect(fetchLitmarketGenres(mock as unknown as typeof fetch)).rejects.toThrow("данные о жанрах не найдены");
  });
  it("reports HTTP failures for every source", async () => {
    const mock = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    await expect(fetchLitmarketGenres(mock as unknown as typeof fetch)).rejects.toThrow("HTTP 503");
    await expect(fetchLitnetPopular(mock as unknown as typeof fetch)).rejects.toThrow("HTTP 503");
    await expect(fetchAuthorTodayMonthly(mock as unknown as typeof fetch)).rejects.toThrow("HTTP 503");
  });
  it("propagates network timeouts rather than returning invented data", async () => {
    const mock = vi.fn().mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    await expect(fetchLitmarketGenres(mock as unknown as typeof fetch)).rejects.toThrow("timeout");
    await expect(fetchLitnetPopular(mock as unknown as typeof fetch)).rejects.toThrow("timeout");
    await expect(fetchAuthorTodayMonthly(mock as unknown as typeof fetch)).rejects.toThrow("timeout");
  });
  it("keeps source listing positions when Author.Today cards are malformed or duplicated", () => {
    const card = (id: string, title = `Книга ${id}`) =>
      `<div class="book-row"><div class="book-title"><a href="/work/${id}">${title}</a></div><div class="book-author">Автор</div></div>`;
    const html = [
      card("101"),
      `<div class="book-row"><div class="book-title">Без ссылки</div></div>`,
      card("102"),
      card("101"),
      card("103"),
    ].join("");
    const parsed = parseAuthorTodayMonthly(html, "date");
    expect(parsed.map((item) => [item.title, item.rank])).toEqual([
      ["Книга 101", 1], ["Книга 102", 3], ["Книга 103", 5],
    ]);
    const many = Array.from({ length: 55 }, (_, index) => card(String(200 + index))).join("");
    expect(parseAuthorTodayMonthly(many, "date")).toHaveLength(50);
  });
  it("keeps source listing positions when Litnet cards are malformed or duplicated", () => {
    const card = (id: string, title = `Книга ${id}`) =>
      `<div class="row book-item"><h4 class="book-title"><a href="/ru/book/kniga-${id}-b${id}">${title}</a></h4><a class="author">Автор</a></div>`;
    const html = [
      card("1"),
      `<div class="row book-item"><h4 class="book-title">Без ссылки</h4></div>`,
      card("2"),
      card("1"),
      card("3"),
    ].join("");
    const parsed = parseLitnetPopular(html, "date");
    expect(parsed.map((item) => [item.title, item.rank])).toEqual([
      ["Книга 1", 1], ["Книга 2", 3], ["Книга 3", 5],
    ]);
  });
  it("decodes common, decimal and hex HTML entities once and survives invalid code points", () => {
    const title = "&lt;b&gt; &apos;Тест&apos; &laquo;Книга&raquo; &mdash; &ndash; &hellip; &quot;да&quot; &amp;lt; &#1050;&#x43E;&#x434; &nbsp; &#x1F600; &#x110000; &#xD800; &unknown;";
    const html = `<div class="book-row"><div class="book-title"><a href="/work/123">${title}</a></div></div>`;
    expect(parseAuthorTodayMonthly(html, "date")[0]?.title)
      .toBe("<b> 'Тест' «Книга» — – … \"да\" &lt; Код \u{1F600} &#x110000; &#xD800; &unknown;");
  });
});
