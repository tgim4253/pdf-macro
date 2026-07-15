const fs = require("fs");
const path = require("path");
const puppeteer = require("puppeteer");
const { getBrowserProfileDir } = require("./browserProfile");

function resolveUrl(baseUrl, maybeRelativeUrl) {
  return new URL(maybeRelativeUrl, baseUrl).href;
}

function sanitizeFilename(filename) {
  return String(filename)
    .replace(/[\\\/<>:"|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
}

function ensurePdfExtension(filename) {
  return filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`;
}

function applyFilenameVariables(template, vars) {
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (full, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : full
  );
}

function buildLinkTargets(baseUrl, rules) {
  const targets = [];
  const safeRules = Array.isArray(rules) ? rules : [];

  const parseValueList = (value) => {
    let list = [];
    if (Array.isArray(value)) list = value.map((v) => String(v).trim()).filter(Boolean);
    else if (typeof value === "string") {
      list = value
        .split(",")
        .map((s) => String(s).trim())
        .filter(Boolean);
    }
    return list.every((item) => Number.isFinite(Number(item)))
      ? list.sort((a, b) => Number(a) - Number(b))
      : list;
  };
  const passesMinValue = (value, minValue) => {
    if (minValue === undefined || minValue === null || minValue === "") return true;
    const parsedMin = Number(minValue);
    const parsedValue = Number(value);
    if (!Number.isFinite(parsedMin) || !Number.isFinite(parsedValue)) return true;
    return parsedValue >= parsedMin;
  };

  for (const rule of safeRules) {
    if (!rule || typeof rule !== "object") continue;

    if (rule.type === "static" && typeof rule.url === "string" && rule.url) {
      targets.push({ url: resolveUrl(baseUrl, rule.url), vars: {} });
      continue;
    }

    if (rule.type === "dynamic" && typeof rule.pattern === "string") {
      const list = parseValueList(rule.list ?? rule.nList ?? rule.values ?? rule.numbers);

      if (Array.isArray(rule.targets) && rule.targets.length) {
        const allowed = new Set(list);
        const matchedTargets = [];
        for (const item of rule.targets) {
          if (!item || typeof item.url !== "string" || !item.url) continue;
          const n = String(item.n ?? "");
          if (allowed.size && !allowed.has(n)) continue;
          if (!passesMinValue(n, rule.minValue)) continue;
          matchedTargets.push({ url: resolveUrl(baseUrl, item.url), vars: { n } });
        }
        if (matchedTargets.every((target) => Number.isFinite(Number(target.vars.n)))) {
          matchedTargets.sort((a, b) => Number(a.vars.n) - Number(b.vars.n));
        }
        targets.push(...matchedTargets);
        continue;
      }

      if (rule.pattern.includes("*")) {
        throw new Error("'*'가 있는 dynamic pattern은 DOM 주소 가져오기를 먼저 실행해야 함");
      }

      if (list.length) {
        for (const n of list) {
          if (!passesMinValue(n, rule.minValue)) continue;
          const replaced = rule.pattern.replace(/:n/g, String(n));
          targets.push({ url: resolveUrl(baseUrl, replaced), vars: { n } });
        }
        continue;
      }

      const start = Number(rule.start);
      const step = Number(rule.step);
      const max = Number(rule.max);
      if (!Number.isFinite(start) || !Number.isFinite(step) || !Number.isFinite(max) || step === 0) {
        continue;
      }

      for (let n = start; step > 0 ? n <= max : n >= max; n += step) {
        if (!passesMinValue(n, rule.minValue)) continue;
        const replaced = rule.pattern.replace(/:n/g, String(n));
        targets.push({ url: resolveUrl(baseUrl, replaced), vars: { n } });
      }
    }
  }

  return targets;
}

async function resolveHeaderFieldValues(page, config) {
  const header = config && typeof config === "object" ? config.header : null;
  const fields = header && Array.isArray(header.fields) ? header.fields : [];

  if (fields.length === 0) return {};

  return page.evaluate((headerFields) => {
    const values = {};

    const getText = (field) => {
      let v = "";
      if (field && typeof field.domSelector === "string" && field.domSelector) {
        const el = document.querySelector(field.domSelector);
        if (el) v = (el.textContent || "").trim();
      }
      if (!v && field && typeof field.text === "string") v = field.text;
      return v;
    };

    for (const field of headerFields) {
      if (!field || typeof field !== "object" || typeof field.name !== "string" || !field.name) continue;
      values[field.name] = getText(field);
    }

    return values;
  }, fields);
}

async function renderPageForPdf(page, config, headerValues) {
  await page.evaluate(
    async (cfg, resolvedValues) => {
      const headerCfg = cfg && typeof cfg === "object" ? cfg.header : null;
      const headerFields = headerCfg && Array.isArray(headerCfg.fields) ? headerCfg.fields : [];
      const hasHeaderConfig = headerCfg && typeof headerCfg === "object";
      const rawHeaderHeight = Number(headerCfg && headerCfg.height);
      const headerHeight = hasHeaderConfig
        ? Number.isFinite(rawHeaderHeight) && rawHeaderHeight >= 0
          ? rawHeaderHeight
          : 160
        : 0;
      const rawDefaultHeaderFontSize = Number(headerCfg && headerCfg.fontSize);
      const defaultHeaderFontSize =
        Number.isFinite(rawDefaultHeaderFontSize) && rawDefaultHeaderFontSize > 0 ? rawDefaultHeaderFontSize : 25;
      const rawTitleHeaderFontSize = Number(headerCfg && headerCfg.titleFontSize);
      const titleHeaderFontSize =
        Number.isFinite(rawTitleHeaderFontSize) && rawTitleHeaderFontSize > 0 ? rawTitleHeaderFontSize : 40;
      const bodySelector = cfg && cfg.body && typeof cfg.body.selector === "string" ? cfg.body.selector : "";
      const head = document.head || document.getElementsByTagName("head")[0] || null;
      if (head) {
        for (const el of Array.from(document.body.querySelectorAll("style,link[rel='stylesheet']"))) {
          head.appendChild(el);
        }
      }

      const canvasSnapshots = {};
      for (const canvas of Array.from(document.querySelectorAll("canvas"))) {
        const id = `pdfmacro_canvas_${Math.random().toString(16).slice(2)}`;
        canvas.setAttribute("data-pdf-macro-canvas-id", id);
        try {
          const rect = canvas.getBoundingClientRect();
          canvasSnapshots[id] = {
            dataUrl: canvas.toDataURL("image/png"),
            cssWidth: rect.width,
            cssHeight: rect.height
          };
        } catch {}
      }

      const originalBody = document.body.cloneNode(true);

      const stripScripts = (node) => {
        if (!node || typeof node.querySelectorAll !== "function") return;
        for (const el of Array.from(node.querySelectorAll("script,noscript"))) el.remove();
      };

      const replaceCanvases = (node) => {
        if (!node || typeof node.querySelectorAll !== "function") return;
        for (const canvas of Array.from(node.querySelectorAll("canvas[data-pdf-macro-canvas-id]"))) {
          const id = canvas.getAttribute("data-pdf-macro-canvas-id");
          const snapshot = id ? canvasSnapshots[id] : null;
          if (!snapshot || !snapshot.dataUrl) continue;

          const img = document.createElement("img");
          img.src = snapshot.dataUrl;
          img.alt = "";
          img.className = canvas.className || "";

          const styleAttr = canvas.getAttribute("style");
          if (styleAttr) img.setAttribute("style", styleAttr);
          if (snapshot.cssWidth) img.style.width = `${snapshot.cssWidth}px`;
          if (snapshot.cssHeight) img.style.height = `${snapshot.cssHeight}px`;

          canvas.replaceWith(img);
        }
      };

      let bodyNodesToAppend = [];
      if (bodySelector) {
        try {
          const target = originalBody.querySelector(bodySelector);
          if (target) {
            let rootChild = target;
            while (rootChild.parentElement && rootChild.parentElement !== originalBody) {
              rootChild = rootChild.parentElement;
            }

            let current = target;
            while (current && current !== rootChild) {
              const parent = current.parentElement;
              if (!parent) break;
              for (const sibling of Array.from(parent.children)) {
                if (sibling !== current) sibling.remove();
              }
              current = parent;
            }

            stripScripts(rootChild);
            replaceCanvases(rootChild);
            bodyNodesToAppend = [rootChild];
          }
        } catch {}
      }

      if (bodyNodesToAppend.length === 0) {
        for (const node of Array.from(originalBody.childNodes)) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            const tag = node.tagName ? node.tagName.toLowerCase() : "";
            if (tag === "script" || tag === "noscript") continue;
          }
          bodyNodesToAppend.push(node);
        }
        for (const node of bodyNodesToAppend) {
          if (node.nodeType === Node.ELEMENT_NODE) stripScripts(node);
          if (node.nodeType === Node.ELEMENT_NODE) replaceCanvases(node);
        }
      }

      document.body.innerHTML = "";

      document.body.classList.remove("has-sidebar", "navigation-sidebar", "sidebar-enabled");

      if (headerHeight > 0 || headerFields.length > 0) {
        const header = document.createElement("div");
        header.id = "__pdf_macro_header";
        header.style.position = "relative";
        header.style.width = "100%";
        header.style.height = `${Math.max(0, headerHeight)}px`;
        header.style.borderBottom = "1px solid #ccc";
        header.style.marginBottom = "20px";
        header.style.boxSizing = "border-box";
        header.style.padding = "12px 16px";
        header.style.display = "flex";
        header.style.flexDirection = "column";
        header.style.gap = "6px";
        header.style.overflow = "hidden";
        document.body.appendChild(header);

        for (const field of headerFields) {
          if (!field || typeof field !== "object") continue;
          const name = typeof field.name === "string" ? field.name : "";
          if (!name) continue;

          const value = resolvedValues && typeof resolvedValues[name] === "string" ? resolvedValues[name] : "";
          const row = document.createElement("div");
          row.textContent = value;
          row.style.whiteSpace = "pre-wrap";
          row.style.wordBreak = "break-word";
          const rawFieldFontSize = Number(field.fontSize);
          const fontSizePx =
            Number.isFinite(rawFieldFontSize) && rawFieldFontSize > 0
              ? rawFieldFontSize
              : name.toLowerCase() === "title"
                ? titleHeaderFontSize
                : defaultHeaderFontSize;
          row.style.fontSize = `${fontSizePx}px`;
          header.appendChild(row);
        }
      }

      const main = document.createElement("div");
      main.id = "__pdf_macro_main";
      document.body.appendChild(main);

      for (const node of bodyNodesToAppend) {
        main.appendChild(node);
      }

      main.style.position = "relative";
      main.style.width = "1600px";

      const selectorForFix = bodySelector || "#main-outlet";
      const targetForFix =
        (selectorForFix && main.querySelector(selectorForFix)) || main.querySelector("#main-outlet");
      if (targetForFix) {
        let el = targetForFix;
        while (el && el !== document.body) {
          const cs = window.getComputedStyle(el);
          const ml = parseFloat(cs.marginLeft || "0");
          const pl = parseFloat(cs.paddingLeft || "0");
          if (ml > 0) el.style.marginLeft = "0";
          if (pl > 0) el.style.paddingLeft = "0";
          el = el.parentElement;
        }
      }

      const centerOnPage =
        cfg && cfg.render && cfg.render.centerOnPage !== undefined ? Boolean(cfg.render.centerOnPage) : true;
      const bodyMaxWidthMm = Math.max(
        0,
        Number(cfg && cfg.render && cfg.render.bodyMaxWidthMm !== undefined ? cfg.render.bodyMaxWidthMm : 190) || 0
      );

    },
    config,
    headerValues
  );
}

async function generateAllPdfs(config, { outputDir, onProgress }) {
  const reportProgress = (progress) => {
    if (typeof onProgress !== "function") return;
    try {
      onProgress(progress);
    } catch {
      return;
    }
  };

  if (!config || typeof config !== "object") {
    throw new Error("Invalid config (expected an object)");
  }
  if (typeof config.url !== "string" || !config.url) {
    throw new Error("Missing config.url");
  }

  const baseUrl = config.url;
  const template =
    typeof config.outputFilename === "string" && config.outputFilename
      ? config.outputFilename
      : "output_{index}.pdf";

  if (!outputDir || typeof outputDir !== "string") {
    throw new Error("Missing outputDir");
  }

  fs.mkdirSync(outputDir, { recursive: true });

  const targets = buildLinkTargets(baseUrl, config.linkRules);
  const effectiveTargets = targets.length ? targets : [{ url: baseUrl, vars: {} }];
  const total = effectiveTargets.length;
  reportProgress({ phase: "preparing", current: 0, total });

  const browser = await puppeteer.launch({
    userDataDir: getBrowserProfileDir()
  });
  const page = await browser.newPage();

  const pdfFiles = [];
  const runId = Date.now();

  try {
    let index = 1;
    for (const target of effectiveTargets) {
      reportProgress({ phase: "loading", current: index - 1, total, index });
      await page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 0 });

      const headerValues = await resolveHeaderFieldValues(page, config);
      const filenameVars = {
        ...headerValues,
        index,
        n:
          target.vars && (typeof target.vars.n === "number" || typeof target.vars.n === "string")
            ? target.vars.n
            : index
      };

      const filled = applyFilenameVariables(template, filenameVars);
      const safe = ensurePdfExtension(sanitizeFilename(filled || `output_${index}.pdf`));
      const outputFile = `${safe}`;
      const outputPath = path.join(outputDir, outputFile);

      reportProgress({ phase: "rendering", current: index - 1, total, index, file: outputFile });
      await renderPageForPdf(page, config, headerValues);

      const docWidth = await page.evaluate(() => {
        const doc = document.documentElement;
        const body = document.body;
        return Math.max(
          doc ? doc.scrollWidth : 0,
          body ? body.scrollWidth : 0,
          doc ? doc.offsetWidth : 0,
          body ? body.offsetWidth : 0
        );
      });

      const A4_WIDTH_PX = 794;
      const scale = docWidth > 0 ? Math.min(1, A4_WIDTH_PX / docWidth) : 1;

      await page.pdf({
        path: outputPath,
        format: "A4",
        printBackground: true,
        timeout: 0,
        waitForFonts: false,
        scale
      });

      pdfFiles.push(outputFile);
      reportProgress({ phase: "generated", current: index, total, index, file: outputFile });
      index++;
    }
  } finally {
    await browser.close();
  }

  reportProgress({ phase: "done", current: total, total });
  return pdfFiles;
}

module.exports = { buildLinkTargets, generateAllPdfs };
