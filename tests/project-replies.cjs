// A disposable Chromium profile. All ChatGPT requests are answered locally.
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const path = require("node:path");

const extension = path.resolve(__dirname, "../extension");
const conversation = "a1234567-1234-1234-1234-12345678abcd";
const message = "b1234567-1234-1234-1234-12345678abcd";
const url = "https://chatgpt.com/g/g-p-example-project/c/" + conversation;
const button = '<button aria-label="Read aloud">Read aloud</button>';
const audio = execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "anullsrc",
  "-t", "8", "-f", "mp3", "-"]);

async function run() {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--mute-audio", "--disable-extensions-except=" + extension, "--load-extension=" + extension],
  });
  try {
    const calls = [];
    await context.route("**/*", route => {
      const request = new URL(route.request().url());
      if (request.origin !== "https://chatgpt.com") return route.abort();
      if (request.href === url) return route.fulfill({ contentType: "text/html", body: `<!doctype html>
        <main style="width: 540px; margin: 32px; font: 16px system-ui">
          <div data-message-role="user" data-chatgpt-selection-message-id="question">Question</div>
          <article data-message-role="assistant" data-message-streaming="true">Project reply</article>
        </main>` });
      if (request.pathname === "/api/auth/session") return route.fulfill({ json: { accessToken: "test" } });
      if (request.pathname === "/backend-api/settings/voices") return route.fulfill({ json: {} });
      if (request.pathname === "/backend-api/synthesize") {
        calls.push(request.searchParams);
        return route.fulfill({ contentType: "audio/mpeg", body: audio });
      }
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(url);
    const players = page.locator(".cvp-player");
    const reply = page.locator("article");
    await reply.evaluate((el, id) => el.id = id, message);
    await page.waitForTimeout(500);
    assert.equal(await players.count(), 0);
    await reply.evaluate(el => el.removeAttribute("data-message-streaming"));
    await players.waitFor();
    await reply.evaluate((el, html) => el.insertAdjacentHTML("beforeend",
      '<div data-assistant-message-actions>' + html + '</div>'), button);
    await page.locator(".cvp-player + [data-assistant-message-actions]").waitFor();
    assert.equal(await players.count(), 1);
    assert.equal(calls.length, 0);
    const native = page.getByRole("button", { name: "Read aloud" });
    const pause = page.getByRole("button", { name: "Pause" });
    const play = page.getByRole("button", { name: "Play", exact: true });
    const seek = page.getByRole("slider", { name: "Seek" });
    await native.click();
    await page.waitForFunction(() => +document.querySelector(".cvp-seek").value > .2);
    await pause.click();
    await play.waitFor();
    const at = +await seek.inputValue();
    await page.waitForTimeout(400);
    assert.ok(Math.abs(+await seek.inputValue() - at) < .05);
    await play.click();
    await page.waitForFunction(t => +document.querySelector(".cvp-seek").value > t + .2, at);
    await native.click();
    await play.waitFor();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].get("conversation_id"), conversation);
    assert.equal(calls[0].get("message_id"), message);
    if (process.argv[2]) await reply.screenshot({ path: process.argv[2] });
    // Some turns put the role on a child and the completion state and controls outside it.
    await reply.evaluate((el, id) => {
      el.removeAttribute("id");
      el.removeAttribute("data-message-role");
      el.dataset.talvtTurnState = "streaming";
      el.innerHTML = '<div data-message-role="assistant" id="' + id + '">Another reply</div><hr><div>Actions</div>';
    }, message);
    await page.waitForTimeout(500);
    assert.equal(await players.count(), 0, "unfinished nested reply");
    await reply.evaluate(el => el.dataset.talvtTurnState = "complete");
    await players.waitFor();
    await reply.evaluate(el => el.lastElementChild.setAttribute("data-assistant-message-actions", ""));
    await page.locator(".cvp-player + [data-assistant-message-actions]").waitFor();
    assert.equal(await players.count(), 1);
    console.log("Project replies, delayed controls, pause and resume passed with one silent MP3.");
  } finally {
    await context.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
