import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStudioServer } from "../api/server.js";

const CONFIG = {
  name: "fixture",
  version: "0.1.0",
  language: "ru",
  llm: {
    service: "custom",
    provider: "openai",
    configSource: "studio",
    defaultModel: "fixture-model",
    model: "fixture-model",
    services: [{
      service: "custom",
      name: "fixture",
      baseUrl: "http://127.0.0.1:9/v1",
      apiFormat: "chat",
      stream: false,
      models: ["fixture-model"],
    }],
    apiKey: "fixture",
    baseUrl: "http://127.0.0.1:9/v1",
    apiFormat: "chat",
    stream: false,
  },
};

const sourceItems = [
  { source: "litmarket", status: "ok", items: [{ genre: "Фантастика", booksCount: 50379, metric: "published_books", url: "https://litmarket.ru/books/genres/fantasy" }] },
  { source: "litnet", status: "ok", items: [{ title: "Книга", author: "Автор", rank: 3, metric: "listing_position", url: "https://litnet.com/ru/book/a-b1" }] },
  { source: "author-today", status: "ok", items: [] },
];

describe("Russian radar routes", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "radar-ru-"));
    await writeFile(join(root, "inkos.json"), JSON.stringify(CONFIG), "utf-8");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    await rm(root, { recursive: true, force: true });
  });

  it("analyzes the newest valid snapshot with data, skipping broken newer files", async () => {
    const dir = join(root, "radar", "ru");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "snapshot-2026-10-24T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-24T00:00:00.000Z", market: "ru", sources: sourceItems }), "utf-8");
    await writeFile(join(dir, "snapshot-2026-10-25T00-00-00-000Z.json"), "{broken", "utf-8");
    await writeFile(join(dir, "snapshot-2026-10-26T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-26T00:00:00.000Z", bad: true }), "utf-8");
    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(JSON.stringify({
        choices: [{ message: { content: "Каталог: 50 379 произведений, дата 24.10.2026. Источник: https://litmarket.ru/books/genres/fantasy." } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const app = createStudioServer({} as never, root);
    const res = await app.request("/api/v1/radar/ru/analyze", { method: "POST" });
    expect(res.status).toBe(200);
    const body = await res.json() as { report: string; timestamp: string };
    expect(body.timestamp).toBe("2026-10-24T00:00:00.000Z");
    expect(body.report).toContain("50 379");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("includes genre dynamics from the nearest older litmarket snapshot in the prompt", async () => {
    const dir = join(root, "radar", "ru");
    await mkdir(dir, { recursive: true });
    const love = (booksCount: number) => ({ source: "litmarket", status: "ok", items: [{ source: "litmarket", genre: "Любовные романы", booksCount, metric: "published_books", url: "https://litmarket.ru/books/genres/love" }] });
    await writeFile(join(dir, "snapshot-2026-10-23T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-23T00:00:00.000Z", market: "ru", sources: [love(53734)] }), "utf-8");
    await writeFile(join(dir, "snapshot-2026-10-25T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-25T00:00:00.000Z", market: "ru", sources: [love(58811)] }), "utf-8");
    let prompt = "";
    vi.stubGlobal("fetch", vi.fn(async (_input: unknown, init?: RequestInit) => {
      prompt = JSON.parse(String(init?.body)).messages[0].content;
      return new Response(JSON.stringify({
        choices: [{ message: { content: "Любовные романы: 53 734 → 58 811 (+5077; 9,45%). Дата: 25.10.2026. Источник: https://litmarket.ru/books/genres/love." } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const app = createStudioServer({} as never, root);
    const res = await app.request("/api/v1/radar/ru/analyze", { method: "POST" });
    expect(res.status).toBe(200);
    expect(prompt).toContain("Дата снимка: 25.10.2026.");
    expect(prompt).toContain("снимком от 23.10.2026");
    expect(prompt).toContain("Любовные романы: 53734 → 58811 (+5077; 9,45%)");
    expect(prompt).toContain("изменение числа произведений в каталоге");
    expect(prompt).not.toMatch(/JSON|status|published_books|listing_position|UTC|ISO|\bok\b/);
  });

  it("omits dynamics and forbids it when there is no previous snapshot", async () => {
    const dir = join(root, "radar", "ru");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "snapshot-2026-10-25T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-25T00:00:00.000Z", market: "ru", sources: sourceItems }), "utf-8");
    let prompt = "";
    vi.stubGlobal("fetch", vi.fn(async (_input: unknown, init?: RequestInit) => {
      prompt = JSON.parse(String(init?.body)).messages[0].content;
      return new Response(JSON.stringify({
        choices: [{ message: { content: "Каталог: 50 379 произведений, дата 25.10.2026. Источник: https://litmarket.ru/books/genres/fantasy." } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const app = createStudioServer({} as never, root);
    const res = await app.request("/api/v1/radar/ru/analyze", { method: "POST" });
    expect(res.status).toBe(200);
    expect(prompt).toContain("Динамики нет: не выдумывай динамику");
    expect(prompt).not.toContain("Динамика по сравнению");
  });

  it("skips corrupted and non-litmarket snapshots when finding the previous snapshot", async () => {
    const dir = join(root, "radar", "ru");
    await mkdir(dir, { recursive: true });
    const love = (booksCount: number) => ({ source: "litmarket", status: "ok", items: [{ source: "litmarket", genre: "Любовные романы", booksCount, metric: "published_books", url: "https://litmarket.ru/books/genres/love" }] });
    await writeFile(join(dir, "snapshot-2026-10-23T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-23T00:00:00.000Z", market: "ru", sources: [love(53734)] }), "utf-8");
    await writeFile(join(dir, "snapshot-2026-10-24T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-24T00:00:00.000Z", market: "ru", sources: [{ source: "litnet", status: "ok", items: [{ title: "Книга", rank: 1, url: "https://litnet.com/ru/book/a-b1" }] }, { source: "litmarket", status: "error", items: [] }] }), "utf-8");
    await writeFile(join(dir, "snapshot-2026-10-25T00-00-00-000Z.json"), "{broken", "utf-8");
    await writeFile(join(dir, "snapshot-2026-10-26T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-26T00:00:00.000Z", market: "ru", sources: [love(58811)] }), "utf-8");
    let prompt = "";
    vi.stubGlobal("fetch", vi.fn(async (_input: unknown, init?: RequestInit) => {
      prompt = JSON.parse(String(init?.body)).messages[0].content;
      return new Response(JSON.stringify({
        choices: [{ message: { content: "Любовные романы: 53 734 → 58 811 (+5077; 9,45%). Источник: https://litmarket.ru/books/genres/love." } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const app = createStudioServer({} as never, root);
    const res = await app.request("/api/v1/radar/ru/analyze", { method: "POST" });
    expect(res.status).toBe(200);
    expect(prompt).toContain("снимком от 23.10.2026");
    expect(prompt).toContain("Любовные романы: 53734 → 58811 (+5077; 9,45%)");
  });

  it("returns 422 when every snapshot is invalid or has no data, 400 without files", async () => {
    const app = createStudioServer({} as never, root);
    expect((await app.request("/api/v1/radar/ru/analyze", { method: "POST" })).status).toBe(400);
    const dir = join(root, "radar", "ru");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "snapshot-2026-10-25T00-00-00-000Z.json"), "{broken", "utf-8");
    await writeFile(join(dir, "snapshot-2026-10-24T00-00-00-000Z.json"), JSON.stringify({
      timestamp: "2026-10-24T00:00:00.000Z", market: "ru",
      sources: [{ source: "litmarket", status: "error", items: [], error: "fail" }],
    }), "utf-8");
    expect((await app.request("/api/v1/radar/ru/analyze", { method: "POST" })).status).toBe(422);
  });

  it("writes snapshots atomically via a non-snapshot temp file", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("litmarket.ru")) {
        const html = `<script type="application/ld+json">${JSON.stringify({
          "@type": "ItemList",
          itemListElement: [{ item: { name: "Фантастика", url: "https://litmarket.ru/books/genres/fantasy", description: "50 379 произведений" } }],
        })}</script>`;
        return new Response(html, { status: 200 });
      }
      if (url.includes("litnet.com")) {
        return new Response("<div class=\"book-item\"><h4 class=\"book-title\"><a href=\"/ru/book/a-b1\">Книга</a></h4><a class=\"author\">Автор</a></div>", { status: 200 });
      }
      return new Response("<div><a href=\"/work/1\">Книга</a></div>", { status: 200 });
    }));
    const app = createStudioServer({} as never, root);
    const res = await app.request("/api/v1/radar/ru/snapshot", { method: "POST" });
    expect(res.status).toBe(200);
    const dir = join(root, "radar", "ru");
    const names = await readdir(dir);
    expect(names.filter((name) => /^snapshot-[\dTZ-]+\.json$/.test(name))).toHaveLength(1);
    expect(names.some((name) => name.endsWith(".tmp"))).toBe(false);
    const saved = JSON.parse(await readFile(join(dir, names[0]!), "utf-8"));
    expect(saved.market).toBe("ru");
  });

  it("aborts the LLM request when the 90s analysis timeout fires", async () => {
    const dir = join(root, "radar", "ru");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "snapshot-2026-10-25T00-00-00-000Z.json"), JSON.stringify({ timestamp: "2026-10-25T00:00:00.000Z", market: "ru", sources: sourceItems }), "utf-8");
    vi.useFakeTimers();
    let seenSignal: AbortSignal | undefined;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const fetchMock = vi.fn((_input: unknown, init?: RequestInit) => {
      seenSignal = init?.signal ?? undefined;
      markStarted();
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")), { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const app = createStudioServer({} as never, root);
    const pending = app.request("/api/v1/radar/ru/analyze", { method: "POST" });
    await started;
    await vi.advanceTimersByTimeAsync(90_000);
    const res = await pending;
    expect(res.status).toBe(502);
    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(seenSignal?.aborted).toBe(true);
  });
});
