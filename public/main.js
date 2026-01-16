const TEMPLATE_STORAGE_KEY = "pdf-macro:templates";
const LAST_CONFIG_KEY = "pdf-macro:lastConfig";

function $(id) {
  return document.getElementById(id);
}

function clear(el) {
  if (el) el.innerHTML = "";
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function getTemplates() {
  return readJson(TEMPLATE_STORAGE_KEY, {});
}

function setTemplates(templates) {
  writeJson(TEMPLATE_STORAGE_KEY, templates);
}

function refreshTemplateList(selectedName) {
  const list = $("templateList");
  const templates = getTemplates();

  list.innerHTML = "";
  const names = Object.keys(templates).sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    list.appendChild(opt);
  }

  if (selectedName && names.includes(selectedName)) list.value = selectedName;
}

function defaultConfig() {
  return {
    url: "",
    outputFilename: "report_{title}_{n}.pdf",
    header: {
      height: 160,
      fields: [
        {
          name: "title",
          domSelector: "title",
          text: "",
          fontSize: 40
        }
      ]
    },
    linkRules: [],
    body: {
      selector: ""
    }
  };
}

function createLabeledInput({ label, type = "text", placeholder = "", value = "", width = "" }) {
  const wrap = document.createElement("div");
  wrap.className = "row";

  const lab = document.createElement("label");
  lab.textContent = label;

  const input = document.createElement("input");
  input.type = type;
  input.placeholder = placeholder;
  input.value = value;
  if (width) input.style.width = width;

  wrap.appendChild(lab);
  wrap.appendChild(input);
  return { wrap, input };
}

function addFieldRow(field) {
  const container = $("fields");
  const row = document.createElement("div");
  row.className = "card";
  row.dataset.kind = "field";

  const top = document.createElement("div");
  top.className = "row";

  const name = document.createElement("input");
  name.placeholder = "name (ex: title)";
  name.value = field?.name || "";
  name.style.width = "140px";

  const fontSize = document.createElement("input");
  fontSize.type = "number";
  fontSize.placeholder = "fontSize(px)";
  fontSize.style.width = "120px";
  fontSize.value = field?.fontSize ?? (name.value.trim().toLowerCase() === "title" ? 40 : 25);

  const domSelector = document.createElement("input");
  domSelector.placeholder = "domSelector (ex: h1.title)";
  domSelector.value = field?.domSelector || "";
  domSelector.className = "grow";

  const text = document.createElement("input");
  text.placeholder = "text fallback";
  text.value = field?.text || "";
  text.className = "grow";

  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "삭제";
  remove.addEventListener("click", () => {
    row.remove();
  });

  top.appendChild(name);
  top.appendChild(fontSize);
  top.appendChild(domSelector);
  top.appendChild(text);
  top.appendChild(remove);

  row.appendChild(top);
  container.appendChild(row);

  row._getValue = () => {
    const rawFontSize = fontSize.value.trim();
    const parsedFontSize = rawFontSize === "" ? Number.NaN : Number(rawFontSize);
    return {
      name: name.value.trim(),
      fontSize: Number.isFinite(parsedFontSize) && parsedFontSize > 0 ? parsedFontSize : undefined,
      domSelector: domSelector.value.trim() || undefined,
      text: text.value
    };
  };
}

function addLinkRuleRow(rule) {
  const container = $("linkRules");
  const row = document.createElement("div");
  row.className = "card";
  row.dataset.kind = "linkRule";

  const top = document.createElement("div");
  top.className = "row";

  const type = document.createElement("select");
  for (const option of ["static", "dynamic"]) {
    const opt = document.createElement("option");
    opt.value = option;
    opt.textContent = option;
    type.appendChild(opt);
  }
  type.value = rule?.type || "static";

  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "삭제";
  remove.addEventListener("click", () => row.remove());

  top.appendChild(document.createTextNode("Type"));
  top.appendChild(type);
  top.appendChild(remove);

  const staticWrap = document.createElement("div");
  staticWrap.className = "row";
  const staticUrl = document.createElement("input");
  staticUrl.placeholder = "url (absolute or relative)";
  staticUrl.className = "grow";
  staticUrl.value = rule?.type === "static" ? rule?.url || "" : "";
  staticWrap.appendChild(staticUrl);

  const dynamicWrap = document.createElement("div");
  dynamicWrap.className = "row";

  const pattern = document.createElement("input");
  pattern.placeholder = "pattern (ex: /page/:n/ )";
  pattern.className = "grow";
  pattern.value = rule?.type === "dynamic" ? rule?.pattern || "" : "";

  const list = document.createElement("input");
  list.placeholder = "list (ex: 1,2,3,45)";
  list.className = "grow";
  list.value = rule?.type === "dynamic" ? rule?.list || "" : "";

  const start = document.createElement("input");
  start.type = "number";
  start.placeholder = "start";
  start.style.width = "110px";
  start.value = rule?.type === "dynamic" ? rule?.start ?? 1 : 1;

  const step = document.createElement("input");
  step.type = "number";
  step.placeholder = "step";
  step.style.width = "110px";
  step.value = rule?.type === "dynamic" ? rule?.step ?? 1 : 1;

  const max = document.createElement("input");
  max.type = "number";
  max.placeholder = "max";
  max.style.width = "110px";
  max.value = rule?.type === "dynamic" ? rule?.max ?? 1 : 1;

  dynamicWrap.appendChild(pattern);
  dynamicWrap.appendChild(list);
  dynamicWrap.appendChild(start);
  dynamicWrap.appendChild(step);
  dynamicWrap.appendChild(max);

  const toggleVisibility = () => {
    const t = type.value;
    staticWrap.style.display = t === "static" ? "flex" : "none";
    dynamicWrap.style.display = t === "dynamic" ? "flex" : "none";
  };
  type.addEventListener("change", toggleVisibility);
  toggleVisibility();

  row.appendChild(top);
  row.appendChild(staticWrap);
  row.appendChild(dynamicWrap);
  container.appendChild(row);

  row._getValue = () => {
    const t = type.value;
    if (t === "dynamic") {
      return {
        type: "dynamic",
        pattern: pattern.value.trim(),
        list: list.value.trim() || undefined,
        start: Number(start.value),
        step: Number(step.value),
        max: Number(max.value)
      };
    }
    return {
      type: "static",
      url: staticUrl.value.trim()
    };
  };
}

function serializeConfig() {
  const url = $("url").value.trim();
  const outputFilename = $("output").value.trim();
  const headerHeightRaw = $("headerHeight").value;
  const headerHeight = headerHeightRaw === "" ? Number.NaN : Number(headerHeightRaw);
  const bodySelector = $("bodySelector").value.trim();

  const fieldRows = Array.from($("fields").children).filter((n) => n.dataset.kind === "field");
  const fields = fieldRows
    .map((row) => row._getValue?.())
    .filter((f) => f && typeof f.name === "string" && f.name.trim());

  const ruleRows = Array.from($("linkRules").children).filter((n) => n.dataset.kind === "linkRule");
  const linkRules = ruleRows
    .map((row) => row._getValue?.())
    .filter((r) => r && typeof r.type === "string")
    .filter((r) => (r.type === "static" ? r.url : r.pattern));

  return {
    url,
    outputFilename,
    header: {
      height: Number.isFinite(headerHeight) ? headerHeight : 160,
      fields
    },
    linkRules,
    body: {
      selector: bodySelector || undefined
    }
  };
}

function renderConfig(config) {
  const cfg = config || defaultConfig();

  $("url").value = cfg.url || "";
  $("output").value = cfg.outputFilename || "";
  $("headerHeight").value = cfg.header?.height ?? 160;
  $("bodySelector").value = cfg.body?.selector || "";

  $("fields").innerHTML = "";
  const fields = Array.isArray(cfg.header?.fields) ? cfg.header.fields : [];
  if (fields.length) {
    for (const f of fields) addFieldRow(f);
  } else {
    addFieldRow({ name: "title", domSelector: "title", text: "", fontSize: 40 });
  }

  $("linkRules").innerHTML = "";
  const rules = Array.isArray(cfg.linkRules) ? cfg.linkRules : [];
  for (const r of rules) addLinkRuleRow(r);

}

async function onGenerate() {
  const result = $("result");
  result.textContent = "Generating...";

  const config = serializeConfig();
  writeJson(LAST_CONFIG_KEY, config);

  if (!config.url) {
    result.textContent = "URL을 입력해줘.";
    return;
  }

  const controller = new AbortController();
  const timeoutMs = 5 * 60 * 1000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let data = null;
  try {
    const res = await fetch("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
      signal: controller.signal
    });

    data = await res.json().catch(() => null);
    if (!data || !data.ok) {
      result.textContent = data?.error ? `Error: ${data.error}` : "Error";
      return;
    }
  } catch (err) {
    if (err && err.name === "AbortError") {
      result.textContent = `Timeout (${Math.round(timeoutMs / 1000)}s)`;
      return;
    }
    result.textContent = `Network error: ${err && err.message ? err.message : String(err)}`;
    return;
  } finally {
    clearTimeout(timer);
  }

  result.innerHTML = "";
  const title = document.createElement("div");
  title.textContent = `완료: ${data.files.length}개 생성`;
  result.appendChild(title);

  const list = document.createElement("ul");
  for (const item of data.files) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = item.downloadUrl;
    a.textContent = item.file;
    li.appendChild(a);
    list.appendChild(li);
  }
  result.appendChild(list);
}

function onSaveTemplate() {
  const name = $("templateName").value.trim();
  if (!name) return;

  const templates = getTemplates();
  templates[name] = serializeConfig();
  setTemplates(templates);

  refreshTemplateList(name);
}

function onLoadTemplate() {
  const selected = $("templateList").value;
  if (!selected) return;

  const templates = getTemplates();
  const cfg = templates[selected];
  if (!cfg) return;

  $("templateName").value = selected;
  renderConfig(cfg);
  writeJson(LAST_CONFIG_KEY, cfg);
}

function onDeleteTemplate() {
  const selected = $("templateList").value;
  if (!selected) return;

  const templates = getTemplates();
  delete templates[selected];
  setTemplates(templates);

  refreshTemplateList();
}

function init() {
  $("addField").addEventListener("click", () => {
    addFieldRow({ name: "", domSelector: "", text: "", fontSize: 25 });
  });
  $("addLinkRule").addEventListener("click", () => addLinkRuleRow({ type: "static", url: "" }));
  $("generate").addEventListener("click", onGenerate);

  $("saveTemplate").addEventListener("click", onSaveTemplate);
  $("loadTemplate").addEventListener("click", onLoadTemplate);
  $("deleteTemplate").addEventListener("click", onDeleteTemplate);

  refreshTemplateList();

  const last = readJson(LAST_CONFIG_KEY, null);
  renderConfig(last || defaultConfig());
}

init();
