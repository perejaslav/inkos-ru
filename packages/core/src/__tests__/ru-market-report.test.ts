import { describe, expect, it } from "vitest";
import { validateRussianMarketReport } from "../agents/ru-market-report.js";

const facts = {
  timestamp: "2026-10-25T10:30:45.123Z",
  data: [
    { source: "litmarket", status: "ok", items: [{ genre: "Фантастика", booksCount: 50379, metric: "published_books", url: "https://litmarket.ru/books/genres/fantasy" }] },
    { source: "author-today", status: "ok", items: [{ title: "Война и мир 1984", author: "Автор", rank: 1, metric: "listing_position", url: "https://author.today/work/123" }] },
  ],
};

describe("Russian market AI report grounding", () => {
  it.each([
    "Дата: 2026-10-25T10:30:45.123Z. Фэнтези: 50379.",
    "Снимок от 25.10.2026 в 10:30.",
    "Продажи неизвестны, в каталоге Фэнтези 50 379 произведений.",
    "Это предложение, не продажи; 50 379 произведений.",
    "### 2. Ограничения",
    "**2.** Пункт",
    "- 2. Пункт",
    "Дата: 25 октября 2026. Позиции не являются продажами. Позиция 1 — не продажи.",
    "Факты: опубликовано 50 379 книг, 1984 в названии. Источник: https://litmarket.ru/books/genres/fantasy.\n1. https://author.today/work/123",
  ])("accepts grounded report: %s", (report) => {
    expect(validateRussianMarketReport(report, facts)).toBe(report.trim());
  });

  it.each([null, "", "   ", 5])("rejects missing report %s", (report) => {
    expect(() => validateRussianMarketReport(report, facts)).toThrow();
  });

  it.each([
    "https://litmarket.ru/books/genres/unknown",
    "https://evil.example/",
  ])("rejects fabricated link %s", (report) => {
    expect(() => validateRussianMarketReport(report, facts)).toThrow("ссылку");
  });

  it.each([
    "Тираж составил 5000 экземпляров",
    "Автор получил 100 рублей",
    "Книгу скачали 2000 раз",
    "50 379 продаж",
    "спрос вырос на 30%",
    "Выручка: 50 000 рублей",
    "200 читателей",
    "Просмотры — 3000",
    "В каталоге 50 380 произведений",
    "Рост составил 37%",
    "Дата: 01.01.2020",
  ])("rejects unsupported quantitative claim: %s", (report) => {
    expect(() => validateRussianMarketReport(report, facts)).toThrow("неподтверждённые");
  });

  it("accepts hypotheses without invented numeric demand", () => {
    expect(validateRussianMarketReport("Гипотеза: спрос может быть выше. Доказательств нет.", facts)).toContain("Гипотеза");
  });
});
