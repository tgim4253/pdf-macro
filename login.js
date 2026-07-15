const puppeteer = require("puppeteer");
const readline = require("readline");
const { getBrowserProfileDir } = require("./browserProfile");

function waitForEnterOrBrowserClose(browser) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  const enterPressed = new Promise((resolve) => {
    rl.question("로그인을 마쳤으면 여기서 Enter를 누르기: ", resolve);
  });
  const browserClosed = new Promise((resolve) => browser.once("disconnected", resolve));

  return Promise.race([enterPressed, browserClosed]).finally(() => rl.close());
}

async function main() {
  const targetUrl = process.argv[2];
  if (!targetUrl) {
    console.error("사용법: npm run login -- <로그인할 URL>");
    process.exitCode = 1;
    return;
  }

  try {
    new URL(targetUrl);
  } catch {
    console.error(`올바른 URL이 아님: ${targetUrl}`);
    process.exitCode = 1;
    return;
  }

  const userDataDir = getBrowserProfileDir();
  console.log(`로그인 프로필: ${userDataDir}`);

  const browser = await puppeteer.launch({
    headless: false,
    userDataDir,
    defaultViewport: null
  });

  try {
    const pages = await browser.pages();
    const page = pages[0] || (await browser.newPage());

    try {
      await page.goto(targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: 0
      });
    } catch (err) {
      console.warn(`페이지 로딩 경고: ${err.message}`);
      console.warn("브라우저에서 직접 이동해 로그인해도 됨.");
    }

    console.log("열린 브라우저에서 로그인을 완료하기.");
    await waitForEnterOrBrowserClose(browser);
  } finally {
    if (browser.connected) await browser.close();
  }

  console.log("로그인 세션 저장 완료.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
