const { chromium } = require("playwright");
const WebSocket = require("ws");

const BASE_URL = "https://spomp3.com";

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function spomp3Download(trackUrl, debug = false) {
  const start = Date.now();

  const browser = await chromium.launch({
    headless: true
  });

  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36"
  });

  const page = await context.newPage();

  await page.goto(BASE_URL, {
    waitUntil: "domcontentloaded"
  });

  const init = await page.evaluate(async (url) => {
    const res = await fetch("/download/spotify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ url })
    });

    return await res.json();
  }, trackUrl);

  if (!init.task_id) {
    await browser.close();
    return { status: false, error: "task_id not found", raw: init };
  }

  const taskId = init.task_id;

  const downloadUrl = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE_URL.replace("https", "wss")}/ws/status/${taskId}`);

    const timeout = setTimeout(() => {
      ws.close();
      reject("Timeout WS");
    }, 30000);

    ws.onmessage = async (event) => {
      let data;

      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }

      if (data.state === "PROGRESS") return;

      if (data.state === "SUCCESS") {
        clearTimeout(timeout);
        ws.close();

        const song = data.songs?.[0];
        if (!song) return reject("songs empty");

        const file = song.download_path;
        if (!file) return reject("download_path missing");

        let finalUrl = null;

        if (file.startsWith("http")) {
          finalUrl = file;
        }

        if (!finalUrl) {
          finalUrl = `${BASE_URL}/files/${file}`;
        }

        resolve(finalUrl);
      }

      if (data.state === "FAILURE") {
        clearTimeout(timeout);
        ws.close();
        reject(data.exc || "Download failed");
      }
    };

    ws.onerror = () => {
      clearTimeout(timeout);
      reject("WebSocket error");
    };
  });

  await browser.close();

  return {
    status: true,
    creator: "RinnAPIs",
    speed: ((Date.now() - start) / 1000).toFixed(2) + "s",
    query: trackUrl,
    task_id: taskId,
    download_url: downloadUrl
  };
}

(async () => {
  const url = process.argv[2];

  if (!url) {
    console.log(JSON.stringify({
      status: false,
      error: "Usage: node sptrack.js <spotify_url>"
    }, null, 2));
    process.exit(1);
  }

  try {
    const result = await spomp3Download(url, true);
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.log(JSON.stringify({
      status: false,
      error: err
    }, null, 2));
  }
})();