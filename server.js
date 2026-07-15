const express = require("express");
const fs = require("fs");
const path = require("path");
const { generateAllPdfs } = require("./makePdf");
const { discoverDynamicLinks } = require("./linkDiscovery");

const app = express();
const OUTPUT_DIR = path.join(__dirname, "output");
const TEMPLATE_DIR = path.resolve(process.env.PDF_MACRO_TEMPLATE_DIR || path.join(__dirname, "templates"));
const generationProgress = new Map();
fs.mkdirSync(OUTPUT_DIR, { recursive: true });
fs.mkdirSync(TEMPLATE_DIR, { recursive: true });

function progressIdFromRequest(req) {
  const value = String(req.get("X-Progress-Id") || "");
  return /^[a-zA-Z0-9_-]{1,100}$/.test(value) ? value : null;
}

function updateGenerationProgress(id, progress) {
  if (!id) return;
  generationProgress.set(id, {
    ...(generationProgress.get(id) || {}),
    ...progress,
    updatedAt: Date.now()
  });
}

function expireGenerationProgress(id) {
  if (!id) return;
  const timer = setTimeout(() => generationProgress.delete(id), 10 * 60 * 1000);
  timer.unref?.();
}

function templateNameFromParam(value) {
  const name = String(value || "").trim();
  if (!name) throw Object.assign(new Error("템플릿 이름이 필요함"), { statusCode: 400 });
  if (name.length > 100) throw Object.assign(new Error("템플릿 이름은 100자 이하여야 함"), { statusCode: 400 });
  if (name === "." || name === ".." || /[<>:"/\\|?*\x00-\x1F]/.test(name)) {
    throw Object.assign(new Error("템플릿 이름에 파일명 금지 문자를 사용할 수 없음"), { statusCode: 400 });
  }
  return name;
}

function templatePath(name) {
  return path.join(TEMPLATE_DIR, `${templateNameFromParam(name)}.json`);
}

function readTemplates() {
  return fs
    .readdirSync(TEMPLATE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => ({
      name: entry.name.slice(0, -".json".length),
      config: JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, entry.name), "utf8"))
    }));
}

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.set("views", path.join(__dirname, "views"));
app.engine("html", require("ejs").renderFile);
app.set("view engine", "html");

app.get("/", (req, res) => {
  res.render("index.html");
});

app.get("/api/templates", (req, res) => {
  try {
    res.json({ ok: true, templates: readTemplates() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.put("/api/templates/:name", (req, res) => {
  let tempPath = null;
  try {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      throw Object.assign(new Error("템플릿 설정은 JSON 객체여야 함"), { statusCode: 400 });
    }

    const name = templateNameFromParam(req.params.name);
    const fullPath = templatePath(name);
    tempPath = path.join(TEMPLATE_DIR, `.${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`);
    fs.writeFileSync(tempPath, `${JSON.stringify(req.body, null, 2)}\n`, "utf8");
    fs.renameSync(tempPath, fullPath);
    tempPath = null;
    res.json({ ok: true, name });
  } catch (err) {
    if (tempPath && fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    if (!err.statusCode || err.statusCode >= 500) console.error(err);
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

app.delete("/api/templates/:name", (req, res) => {
  try {
    const name = templateNameFromParam(req.params.name);
    const fullPath = templatePath(name);
    const existed = fs.existsSync(fullPath);
    if (existed) fs.unlinkSync(fullPath);
    res.json({ ok: true, name, deleted: existed });
  } catch (err) {
    if (!err.statusCode || err.statusCode >= 500) console.error(err);
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

app.post("/api/link-rules/discover", async (req, res) => {
  try {
    const result = await discoverDynamicLinks({
      sourceUrl: req.body && req.body.url,
      selector: req.body && req.body.selector,
      pathIndex: req.body && req.body.pathIndex,
      prefix: req.body && req.body.prefix,
      minValue: req.body && req.body.minValue,
      waitAfterLoadMs: req.body && req.body.waitAfterLoadMs
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    if (!err.statusCode || err.statusCode >= 500) console.error(err);
    res.status(err.statusCode || 500).json({ ok: false, error: err.message });
  }
});

app.get("/api/generate-progress/:id", (req, res) => {
  const progress = generationProgress.get(req.params.id);
  if (!progress) {
    res.status(404).json({ ok: false, error: "진행 중인 작업을 찾지 못함" });
    return;
  }
  res.json({ ok: true, progress });
});

app.post("/generate", async (req, res) => {
  const progressId = progressIdFromRequest(req);
  try {
    const config = req.body;
    const startedAt = Date.now();
    updateGenerationProgress(progressId, { phase: "starting", current: 0, total: 0 });
    console.log(`[generate] start: ${config && config.url ? String(config.url) : "(no url)"}`);
    const results = await generateAllPdfs(config, {
      outputDir: OUTPUT_DIR,
      onProgress: (progress) => updateGenerationProgress(progressId, progress)
    });
    console.log(`[generate] done: ${results.length} file(s) in ${Date.now() - startedAt}ms`);
    updateGenerationProgress(progressId, {
      phase: "done",
      current: results.length,
      total: results.length
    });
    expireGenerationProgress(progressId);
    res.json({
      ok: true,
      files: results.map((file) => ({
        file,
        downloadUrl: `/download/${encodeURIComponent(file)}`
      }))
    });
  } catch (err) {
    console.error(err);
    updateGenerationProgress(progressId, {
      phase: "error",
      error: err.message
    });
    expireGenerationProgress(progressId);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/download/:file", (req, res) => {
  const safeName = path.basename(req.params.file);
  const fullPath = path.join(OUTPUT_DIR, safeName);

  if (!fs.existsSync(fullPath)) {
    res.status(404).send("File not found");
    return;
  }

  res.download(fullPath, safeName);
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Server running at http://localhost:${port}`));
