const express = require("express");
const fs = require("fs");
const path = require("path");
const { generateAllPdfs } = require("./makePdf");

const app = express();
const OUTPUT_DIR = path.join(__dirname, "output");
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.set("views", path.join(__dirname, "views"));
app.engine("html", require("ejs").renderFile);
app.set("view engine", "html");

app.get("/", (req, res) => {
  res.render("index.html");
});

app.post("/generate", async (req, res) => {
  try {
    const config = req.body;
    const startedAt = Date.now();
    console.log(`[generate] start: ${config && config.url ? String(config.url) : "(no url)"}`);
    const results = await generateAllPdfs(config, { outputDir: OUTPUT_DIR });
    console.log(`[generate] done: ${results.length} file(s) in ${Date.now() - startedAt}ms`);
    res.json({
      ok: true,
      files: results.map((file) => ({
        file,
        downloadUrl: `/download/${encodeURIComponent(file)}`
      }))
    });
  } catch (err) {
    console.error(err);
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
