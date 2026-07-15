const LEGACY_TEMPLATE_STORAGE_KEY = "pdf-macro:templates";
const LAST_CONFIG_KEY = "pdf-macro:lastConfig";
let templateCache = new Map();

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

function showTemplateStatus(message, isError = false) {
  const status = $("templateStatus");
  status.textContent = message;
  status.style.color = isError ? "#b00020" : "#666";
}

async function requestJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

function refreshTemplateList(selectedName) {
  const list = $("templateList");

  list.innerHTML = "";
  const names = Array.from(templateCache.keys()).sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    list.appendChild(opt);
  }

  if (selectedName && names.includes(selectedName)) list.value = selectedName;
}

async function reloadTemplates(selectedName) {
  const data = await requestJson("/api/templates");
  templateCache = new Map(data.templates.map((item) => [item.name, item.config]));
  refreshTemplateList(selectedName);
}

async function saveTemplateFile(name, config) {
  await requestJson(`/api/templates/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config)
  });
}

async function migrateLegacyTemplates() {
  const legacy = readJson(LEGACY_TEMPLATE_STORAGE_KEY, null);
  if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) return;

  for (const [name, config] of Object.entries(legacy)) {
    if (templateCache.has(name)) continue;
    await saveTemplateFile(name, config);
    templateCache.set(name, config);
  }

  localStorage.removeItem(LEGACY_TEMPLATE_STORAGE_KEY);
  refreshTemplateList();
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

  let discoveredTargets = Array.isArray(rule?.targets) ? rule.targets : [];

  const pattern = document.createElement("input");
  pattern.placeholder = "pattern (ex: /page/:n/*, * = wildcard)";
  pattern.className = "grow";
  pattern.value = rule?.type === "dynamic" ? rule?.pattern || "" : "";

  const list = document.createElement("input");
  list.placeholder = "list (ex: 1,2,slug-name)";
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

  const discoveryWrap = document.createElement("div");
  discoveryWrap.className = "row";

  const sourceSelector = document.createElement("input");
  sourceSelector.placeholder = "링크 목록 DOM selector (ex: #list)";
  sourceSelector.className = "grow";
  sourceSelector.value = rule?.type === "dynamic" ? rule?.source?.selector || "" : "";

  const prefix = document.createElement("input");
  prefix.placeholder = "URL prefix 필터 (ex: /course/)";
  prefix.className = "grow";
  prefix.value = rule?.type === "dynamic" ? rule?.source?.prefix || "" : "";

  const minValue = document.createElement("input");
  minValue.type = "number";
  minValue.placeholder = "min 주소값";
  minValue.style.width = "130px";
  minValue.value = rule?.type === "dynamic" ? rule?.minValue ?? "" : "";
  minValue.title = "선택한 주소 값이 숫자로 변환될 때만 최솟값을 적용함";

  const waitAfterLoadMs = document.createElement("input");
  waitAfterLoadMs.type = "number";
  waitAfterLoadMs.min = "0";
  waitAfterLoadMs.max = "60000";
  waitAfterLoadMs.step = "100";
  waitAfterLoadMs.placeholder = "접속 후 대기(ms)";
  waitAfterLoadMs.style.width = "160px";
  waitAfterLoadMs.value = rule?.type === "dynamic" ? rule?.source?.waitAfterLoadMs ?? 2000 : 2000;

  const pathIndexLabel = document.createElement("label");
  pathIndexLabel.textContent = "주소 레벨(0부터, 마지막 -1)";

  const pathIndex = document.createElement("input");
  pathIndex.type = "number";
  pathIndex.min = "-1";
  pathIndex.step = "1";
  pathIndex.style.width = "90px";
  pathIndex.value = rule?.type === "dynamic" ? rule?.source?.pathIndex ?? -1 : -1;

  const discover = document.createElement("button");
  discover.type = "button";
  discover.textContent = "DOM 주소 가져오기";

  discoveryWrap.appendChild(sourceSelector);
  discoveryWrap.appendChild(prefix);
  discoveryWrap.appendChild(minValue);
  discoveryWrap.appendChild(waitAfterLoadMs);
  discoveryWrap.appendChild(pathIndexLabel);
  discoveryWrap.appendChild(pathIndex);
  discoveryWrap.appendChild(discover);

  const discoveryStatus = document.createElement("div");
  discoveryStatus.className = "muted";
  discoveryStatus.textContent = discoveredTargets.length
    ? `저장된 실제 주소 ${discoveredTargets.length}개`
    : "다른 주소 레벨이 다르면 pattern에서 *로 표시됨";

  const discoveryDebug = document.createElement("details");
  discoveryDebug.style.display = "none";
  const discoveryDebugSummary = document.createElement("summary");
  discoveryDebugSummary.textContent = "가져온 주소 후보 보기";
  const discoveryDebugUrls = document.createElement("pre");
  discoveryDebugUrls.style.whiteSpace = "pre-wrap";
  discoveryDebugUrls.style.wordBreak = "break-all";
  discoveryDebug.appendChild(discoveryDebugSummary);
  discoveryDebug.appendChild(discoveryDebugUrls);

  const invalidateDiscoveredTargets = () => {
    discoveredTargets = [];
    discoveryStatus.textContent = "조건이 바뀜. DOM 주소 가져오기를 다시 실행하기";
    discoveryDebug.style.display = "none";
  };
  sourceSelector.addEventListener("input", invalidateDiscoveredTargets);
  prefix.addEventListener("input", invalidateDiscoveredTargets);
  minValue.addEventListener("input", invalidateDiscoveredTargets);
  waitAfterLoadMs.addEventListener("input", invalidateDiscoveredTargets);
  pathIndex.addEventListener("input", invalidateDiscoveredTargets);

  discover.addEventListener("click", async () => {
    const sourceUrl = $("url").value.trim();
    const selector = sourceSelector.value.trim();
    const selectedPrefix = prefix.value.trim();
    const selectedMinValue = minValue.value.trim();
    const selectedWaitAfterLoadMs = waitAfterLoadMs.value.trim();
    const selectedPathIndex = Number(pathIndex.value);

    if (!sourceUrl || !selector) {
      discoveryStatus.textContent = "URL과 DOM selector를 먼저 입력하기";
      discoveryStatus.style.color = "#b00020";
      return;
    }

    discover.disabled = true;
    discoveryStatus.style.color = "#666";
    discoveryStatus.textContent = "로그인 세션으로 주소 가져오는 중...";
    discoveryDebug.style.display = "none";
    try {
      const data = await requestJson("/api/link-rules/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: sourceUrl,
          selector,
          prefix: selectedPrefix,
          minValue: selectedMinValue === "" ? undefined : Number(selectedMinValue),
          waitAfterLoadMs: selectedWaitAfterLoadMs === "" ? undefined : Number(selectedWaitAfterLoadMs),
          pathIndex: selectedPathIndex
        })
      });
      pattern.value = data.pattern;
      list.value = data.values.join(",");
      discoveredTargets = data.targets;
      discoveryStatus.title = Array.isArray(data.sampleUrls) ? data.sampleUrls.join("\n") : "";
      const samples = Array.isArray(data.sampleUrls) ? data.sampleUrls : [];
      discoveryDebugUrls.textContent = samples.join("\n");
      discoveryDebug.style.display = samples.length ? "block" : "none";
      const rejected = data.rejected || {};
      const rejectedText = `제외: prefix ${rejected.prefix || 0}, 레벨 ${rejected.pathIndex || 0}, min ${rejected.minValue || 0}`;
      if (data.matchedRoots === 0) {
        discoveryStatus.style.color = "#b00020";
        discoveryStatus.textContent = "selector와 일치하는 DOM을 찾지 못함";
      } else if (data.extracted === 0) {
        discoveryStatus.style.color = "#b00020";
        discoveryStatus.textContent = `DOM ${data.matchedRoots}개를 찾았지만 주소 속성이 없음`;
      } else if (data.found === 0) {
        discoveryStatus.style.color = "#b00020";
        discoveryStatus.textContent = `주소 후보 ${data.extracted}개, 통과 0개 (${rejectedText})`;
      } else {
        discoveryStatus.textContent = `DOM ${data.matchedRoots}개, 후보 ${data.extracted}개, 통과 ${data.found}개, dynamic 값 ${data.values.length}개 (${rejectedText})`;
      }
    } catch (err) {
      discoveredTargets = [];
      discoveryStatus.style.color = "#b00020";
      discoveryStatus.textContent = `주소 가져오기 실패: ${err.message}`;
    } finally {
      discover.disabled = false;
    }
  });

  const toggleVisibility = () => {
    const t = type.value;
    staticWrap.style.display = t === "static" ? "flex" : "none";
    dynamicWrap.style.display = t === "dynamic" ? "flex" : "none";
    discoveryWrap.style.display = t === "dynamic" ? "flex" : "none";
    discoveryStatus.style.display = t === "dynamic" ? "block" : "none";
    discoveryDebug.style.display = t === "dynamic" && discoveryDebugUrls.textContent ? "block" : "none";
  };
  type.addEventListener("change", toggleVisibility);
  toggleVisibility();

  row.appendChild(top);
  row.appendChild(staticWrap);
  row.appendChild(dynamicWrap);
  row.appendChild(discoveryWrap);
  row.appendChild(discoveryStatus);
  row.appendChild(discoveryDebug);
  container.appendChild(row);

  row._getValue = () => {
    const t = type.value;
    if (t === "dynamic") {
      const value = {
        type: "dynamic",
        pattern: pattern.value.trim(),
        list: list.value.trim() || undefined,
        start: Number(start.value),
        step: Number(step.value),
        max: Number(max.value),
        minValue: minValue.value.trim() === "" ? undefined : Number(minValue.value),
        source: sourceSelector.value.trim()
          ? {
              selector: sourceSelector.value.trim(),
              prefix: prefix.value.trim() || undefined,
              waitAfterLoadMs: waitAfterLoadMs.value.trim() === "" ? 2000 : Number(waitAfterLoadMs.value),
              pathIndex: Number(pathIndex.value)
            }
          : undefined,
        targets: discoveredTargets.length ? discoveredTargets : undefined
      };
      return value;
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

function createProgressId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function renderGenerationProgress(progressState) {
  const result = $("result");
  const phase = progressState?.phase || "starting";
  const current = Number(progressState?.current) || 0;
  const total = Number(progressState?.total) || 0;
  const activeIndex = Math.min(total, current + 1);
  const currentFile = typeof progressState?.file === "string" ? progressState.file : "";

  let label = "PDF 생성 준비 중";
  if (phase === "preparing") label = `대상 ${total}개 준비 완료`;
  if (phase === "loading") label = `${activeIndex}/${total} 페이지 불러오는 중`;
  if (phase === "rendering") label = `${activeIndex}/${total} PDF 렌더링 중${currentFile ? `: ${currentFile}` : ""}`;
  if (phase === "generated") label = `${current}/${total} PDF 생성 완료${currentFile ? `: ${currentFile}` : ""}`;
  if (phase === "done") label = `${total}/${total} PDF 생성 완료`;
  if (phase === "error") label = `생성 실패: ${progressState.error || "Error"}`;

  let progressValue = current;
  if (total > 0 && phase === "loading") progressValue = Math.min(total, current + 0.15);
  if (total > 0 && phase === "rendering") progressValue = Math.min(total, current + 0.6);
  const percent = total > 0 ? Math.round((progressValue / total) * 100) : 0;

  result.innerHTML = "";
  const text = document.createElement("div");
  text.textContent = total > 0 ? `${label} (${percent}%)` : label;
  const bar = document.createElement("progress");
  bar.max = total || 1;
  bar.value = progressValue;
  bar.style.width = "100%";
  bar.style.maxWidth = "600px";
  result.appendChild(text);
  result.appendChild(bar);
}

async function onGenerate() {
  const result = $("result");
  renderGenerationProgress({ phase: "starting", current: 0, total: 0 });

  const config = serializeConfig();
  writeJson(LAST_CONFIG_KEY, config);

  if (!config.url) {
    result.textContent = "URL을 입력해줘.";
    return;
  }

  const progressId = createProgressId();
  let progressStopped = false;
  let progressPolling = false;
  const pollProgress = async () => {
    if (progressStopped || progressPolling) return;
    progressPolling = true;
    try {
      const res = await fetch(`/api/generate-progress/${encodeURIComponent(progressId)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (!progressStopped && data?.ok && data.progress) renderGenerationProgress(data.progress);
    } catch {
      return;
    } finally {
      progressPolling = false;
    }
  };
  const progressTimer = setInterval(pollProgress, 350);

  let data = null;
  try {
    const res = await fetch("/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Progress-Id": progressId
      },
      body: JSON.stringify(config)
    });

    data = await res.json().catch(() => null);
    if (!data || !data.ok) {
      result.textContent = data?.error ? `Error: ${data.error}` : "Error";
      return;
    }
  } catch (err) {
    result.textContent = `Network error: ${err && err.message ? err.message : String(err)}`;
    return;
  } finally {
    progressStopped = true;
    clearInterval(progressTimer);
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

async function onSaveTemplate() {
  const name = $("templateName").value.trim();
  if (!name) {
    showTemplateStatus("템플릿 이름을 입력하기", true);
    return;
  }

  try {
    const config = serializeConfig();
    await saveTemplateFile(name, config);
    templateCache.set(name, config);
    refreshTemplateList(name);
    showTemplateStatus(`templates/${name}.json 저장 완료`);
  } catch (err) {
    showTemplateStatus(`저장 실패: ${err.message}`, true);
  }
}

function onLoadTemplate() {
  const selected = $("templateList").value;
  if (!selected) return;

  const cfg = templateCache.get(selected);
  if (!cfg) return;

  $("templateName").value = selected;
  renderConfig(cfg);
  writeJson(LAST_CONFIG_KEY, cfg);
}

async function onDeleteTemplate() {
  const selected = $("templateList").value;
  if (!selected) return;

  try {
    await requestJson(`/api/templates/${encodeURIComponent(selected)}`, { method: "DELETE" });
    templateCache.delete(selected);
    refreshTemplateList();
    showTemplateStatus(`${selected}.json 삭제 완료`);
  } catch (err) {
    showTemplateStatus(`삭제 실패: ${err.message}`, true);
  }
}

async function init() {
  $("addField").addEventListener("click", () => {
    addFieldRow({ name: "", domSelector: "", text: "", fontSize: 25 });
  });
  $("addLinkRule").addEventListener("click", () => addLinkRuleRow({ type: "static", url: "" }));
  $("generate").addEventListener("click", onGenerate);

  $("saveTemplate").addEventListener("click", onSaveTemplate);
  $("loadTemplate").addEventListener("click", onLoadTemplate);
  $("deleteTemplate").addEventListener("click", onDeleteTemplate);

  const last = readJson(LAST_CONFIG_KEY, null);
  renderConfig(last || defaultConfig());

  try {
    await reloadTemplates();
    await migrateLegacyTemplates();
  } catch (err) {
    showTemplateStatus(`템플릿 로딩 실패: ${err.message}`, true);
  }
}

init().catch((err) => showTemplateStatus(`초기화 실패: ${err.message}`, true));
