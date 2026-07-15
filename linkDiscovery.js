const puppeteer = require("puppeteer");
const { getBrowserProfileDir } = require("./browserProfile");

function decodePathSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizePathIndex(value) {
  const pathIndex = Number(value);
  if (!Number.isInteger(pathIndex) || pathIndex < -1) {
    throw Object.assign(new Error("주소 레벨은 0 이상의 정수 또는 마지막을 뜻하는 -1이어야 함"), {
      statusCode: 400
    });
  }
  return pathIndex;
}

function matchesPrefix(parsed, prefix) {
  const value = String(prefix || "").trim();
  if (!value) return true;
  if (/^https?:\/\//i.test(value)) return parsed.href.startsWith(value);

  const pathValue = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  return value.startsWith("/") ? pathValue.startsWith(value) : pathValue.slice(1).startsWith(value);
}

function normalizeMinValue(value) {
  if (value === undefined || value === null || value === "") return null;
  const minValue = Number(value);
  if (!Number.isFinite(minValue)) {
    throw Object.assign(new Error("min 주소값은 숫자여야 함"), { statusCode: 400 });
  }
  return minValue;
}

function normalizeWaitAfterLoadMs(value) {
  if (value === undefined || value === null || value === "") return 2000;
  const waitAfterLoadMs = Number(value);
  if (!Number.isFinite(waitAfterLoadMs) || waitAfterLoadMs < 0 || waitAfterLoadMs > 60000) {
    throw Object.assign(new Error("접속 후 대기 시간은 0~60000ms 숫자여야 함"), { statusCode: 400 });
  }
  return waitAfterLoadMs;
}

function analyzeDynamicLinks(rawUrls, { baseUrl, pathIndex, prefix = "", minValue = null }) {
  const selectedPathIndex = normalizePathIndex(pathIndex);
  const selectedMinValue = normalizeMinValue(minValue);
  const seen = new Set();
  const records = [];
  const rejected = { prefix: 0, pathIndex: 0, minValue: 0 };

  for (const rawUrl of Array.isArray(rawUrls) ? rawUrls : []) {
    let parsed;
    try {
      parsed = new URL(rawUrl, baseUrl);
    } catch {
      continue;
    }
    if (!["http:", "https:"].includes(parsed.protocol) || seen.has(parsed.href)) continue;
    if (!matchesPrefix(parsed, prefix)) {
      rejected.prefix++;
      continue;
    }

    const segments = parsed.pathname.split("/").filter(Boolean);
    const index = selectedPathIndex === -1 ? segments.length - 1 : selectedPathIndex;
    if (index < 0 || index >= segments.length) {
      rejected.pathIndex++;
      continue;
    }

    const n = decodePathSegment(segments[index]);
    const numericN = Number(n);
    if (selectedMinValue !== null && Number.isFinite(numericN) && numericN < selectedMinValue) {
      rejected.minValue++;
      continue;
    }

    seen.add(parsed.href);
    records.push({
      url: parsed.href,
      parsed,
      segments,
      index,
      n
    });
  }

  if (records.length === 0) {
    return { pattern: "", values: [], targets: [], found: 0, rejected };
  }

  let patternSegments;
  const sameLength = records.every((record) => record.segments.length === records[0].segments.length);
  const sameIndex = records.every((record) => record.index === records[0].index);

  if (sameLength && sameIndex) {
    patternSegments = records[0].segments.map((segment, index) => {
      if (index === records[0].index) return ":n";
      return records.every((record) => record.segments[index] === segment) ? segment : "*";
    });
  } else if (selectedPathIndex === -1) {
    const prefixes = records.map((record) => record.segments.slice(0, -1));
    const commonPrefix = [];
    const shortest = Math.min(...prefixes.map((segments) => segments.length));
    for (let index = 0; index < shortest; index++) {
      const segment = prefixes[0][index];
      if (!prefixes.every((segments) => segments[index] === segment)) break;
      commonPrefix.push(segment);
    }
    const hasDifferentMiddle = prefixes.some((segments) => segments.length !== commonPrefix.length);
    patternSegments = [...commonPrefix, ...(hasDifferentMiddle ? ["*"] : []), ":n"];
  } else {
    const maxLength = Math.max(...records.map((record) => record.segments.length));
    patternSegments = [];
    for (let index = 0; index < maxLength; index++) {
      if (index === selectedPathIndex) {
        patternSegments.push(":n");
        continue;
      }
      const segment = records[0].segments[index];
      const isSame = segment !== undefined && records.every((record) => record.segments[index] === segment);
      patternSegments.push(isSame ? segment : "*");
    }
  }

  patternSegments = patternSegments.filter((segment, index, all) => segment !== "*" || all[index - 1] !== "*");

  const origins = Array.from(new Set(records.map((record) => record.parsed.origin)));
  let baseOrigin = null;
  let originPrefix = "";
  try {
    baseOrigin = new URL(baseUrl).origin;
    if (origins.length === 1 && origins[0] !== baseOrigin) originPrefix = origins[0];
    if (origins.length > 1) originPrefix = "*";
  } catch {
    originPrefix = origins.length === 1 ? origins[0] : "*";
  }

  const suffixes = records.map((record) => `${record.parsed.search}${record.parsed.hash}`);
  const sameSuffix = suffixes.every((suffix) => suffix === suffixes[0]);
  const suffix = sameSuffix ? suffixes[0] : suffixes.some(Boolean) ? "*" : "";
  const pattern = `${originPrefix}/${patternSegments.join("/")}${suffix}`;
  const orderedRecords = records.every((record) => Number.isFinite(Number(record.n)))
    ? [...records].sort((a, b) => Number(a.n) - Number(b.n))
    : records;
  const values = Array.from(new Set(orderedRecords.map((record) => record.n)));
  const targets = orderedRecords.map((record) => ({
    url:
      baseOrigin && record.parsed.origin === baseOrigin
        ? `${record.parsed.pathname}${record.parsed.search}${record.parsed.hash}`
        : record.url,
    n: record.n
  }));

  return { pattern, values, targets, found: targets.length, rejected };
}

async function discoverDynamicLinks({
  sourceUrl,
  selector,
  pathIndex,
  prefix = "",
  minValue = null,
  waitAfterLoadMs = 2000
}) {
  if (typeof sourceUrl !== "string" || !sourceUrl.trim()) {
    throw Object.assign(new Error("주소를 가져올 원본 URL이 필요함"), { statusCode: 400 });
  }
  if (typeof selector !== "string" || !selector.trim()) {
    throw Object.assign(new Error("링크 목록의 DOM selector가 필요함"), { statusCode: 400 });
  }

  const selectedPathIndex = normalizePathIndex(pathIndex);
  const selectedWaitAfterLoadMs = normalizeWaitAfterLoadMs(waitAfterLoadMs);
  const browser = await puppeteer.launch({ userDataDir: getBrowserProfileDir() });
  try {
    const page = await browser.newPage();
    await page.goto(sourceUrl, { waitUntil: "domcontentloaded", timeout: 0 });

    if (selectedWaitAfterLoadMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, selectedWaitAfterLoadMs));
    }

    try {
      await page.evaluate((cssSelector) => document.querySelector(cssSelector), selector.trim());
    } catch (err) {
      throw Object.assign(new Error(`DOM selector 처리 실패: ${err.message}`), { statusCode: 400 });
    }

    const foundUrls = new Set();
    let matchedRoots = 0;
    try {
      for (const frame of page.frames()) {
        let frameResult;
        try {
          frameResult = await frame.evaluate(async (cssSelector) => {
            const roots = new Set();
            const found = new Set();
            const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

            const findRoots = (scope) => {
              for (const element of scope.querySelectorAll(cssSelector)) roots.add(element);
              for (const element of scope.querySelectorAll("*")) {
                if (element.shadowRoot) findRoots(element.shadowRoot);
              }
            };

            findRoots(document);

            const add = (rawValue) => {
              if (typeof rawValue !== "string" || !rawValue.trim()) return;
              try {
                found.add(new URL(rawValue, document.baseURI || location.href).href);
              } catch {
                return;
              }
            };
            const addElement = (element) => {
              add(element.href);
              add(element.getAttribute?.("href"));
              add(element.getAttribute?.("data-href"));
              add(element.getAttribute?.("data-url"));
              add(element.getAttribute?.("data-link"));
              add(element.getAttribute?.("to"));
              if (element.matches?.("option[value]")) add(element.value);
            };
            const collect = (root) => {
              addElement(root);
              for (const element of root.querySelectorAll(
                "a[href], area[href], [data-href], [data-url], [data-link], [to], option[value]"
              )) {
                addElement(element);
              }
              for (const element of root.querySelectorAll("*")) {
                if (element.shadowRoot) collect(element.shadowRoot);
              }
            };

            const collectAll = () => {
              findRoots(document);
              for (const root of roots) collect(root);
            };
            const addScrollableDescendants = (root, output) => {
              if (root && typeof root.scrollHeight === "number") output.add(root);
              for (const element of root.querySelectorAll("*")) {
                output.add(element);
                if (element.shadowRoot) addScrollableDescendants(element.shadowRoot, output);
              }
            };

            collectAll();
            const scrolled = new Set();
            for (let round = 0; round < 2; round++) {
              const candidates = new Set();
              if (document.scrollingElement) candidates.add(document.scrollingElement);
              for (const root of roots) addScrollableDescendants(root, candidates);

              for (const scrollingElement of candidates) {
                if (scrolled.has(scrollingElement)) continue;
                scrolled.add(scrollingElement);
                if (scrollingElement.scrollHeight <= scrollingElement.clientHeight + 2) continue;

                const originalScrollTop = scrollingElement.scrollTop;
                let unchangedCount = 0;
                let previousScrollTop = -1;
                for (let step = 0; step < 30; step++) {
                  const maxScrollTop = scrollingElement.scrollHeight - scrollingElement.clientHeight;
                  if (scrollingElement.scrollTop >= maxScrollTop - 1) break;

                  scrollingElement.scrollTop = Math.min(
                    maxScrollTop,
                    scrollingElement.scrollTop + Math.max(scrollingElement.clientHeight, 400)
                  );
                  scrollingElement.dispatchEvent(new Event("scroll", { bubbles: true }));
                  await delay(75);
                  collectAll();

                  if (scrollingElement.scrollTop === previousScrollTop) unchangedCount++;
                  else unchangedCount = 0;
                  if (unchangedCount >= 2) break;
                  previousScrollTop = scrollingElement.scrollTop;
                }
                scrollingElement.scrollTop = originalScrollTop;
                scrollingElement.dispatchEvent(new Event("scroll", { bubbles: true }));
                await delay(25);
                collectAll();
              }
            }

            return { rootCount: roots.size, urls: Array.from(found) };
          }, selector.trim());
        } catch {
          continue;
        }

        matchedRoots += frameResult.rootCount;
        for (const url of frameResult.urls) foundUrls.add(url);
      }
    } catch (err) {
      throw Object.assign(new Error(`DOM 링크 수집 실패: ${err.message}`), { statusCode: 400 });
    }

    const urls = Array.from(foundUrls);
    const result = analyzeDynamicLinks(urls, {
      baseUrl: sourceUrl,
      pathIndex: selectedPathIndex,
      prefix,
      minValue
    });

    return {
      ...result,
      matchedRoots,
      extracted: urls.length,
      sampleUrls: urls.slice(0, 20)
    };
  } finally {
    await browser.close();
  }
}

module.exports = { analyzeDynamicLinks, discoverDynamicLinks };
