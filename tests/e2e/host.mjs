// A stand-in for a chat program: it frames the built page and answers the MCP Apps
// messages the page sends, recording them for the test to read. `options.sandbox` frames
// the page as a chat program does, with no origin of its own; `options.csp` is the
// policy such a frame gives the page.
export function hostHtml(pageHtml, options) {
  if (options.csp) pageHtml = pageHtml.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${options.csp}">`);
  const script = `
    const options = ${JSON.stringify(options)};
    const frame = document.getElementById("app");
    window.calls = []; window.saved = null; window.mode = "inline";
    const send = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
    window.changeContext = (params) => send({ method: "ui/notifications/host-context-changed", params });
    window.addEventListener("message", (event) => {
      const msg = event.data;
      if (!msg || !msg.method) return;
      window.calls.push(msg.method + (msg.params && msg.params.name ? ":" + msg.params.name : ""));
      const answer = (result) => send({ id: msg.id, result });
      if (msg.method === "ui/initialize") {
        answer({ ...(options.resources ? { hostCapabilities: { serverResources: {} } } : {}), hostContext: { displayMode: "inline", availableDisplayModes: options.modes, ...(options.context || {}) } });
      } else if (msg.method === "ui/notifications/initialized") {
        send({ method: "ui/notifications/tool-result", params: options.toolResult });
      } else if (msg.method === "ui/request-display-mode") {
        window.mode = msg.params.mode;
        frame.className = msg.params.mode;
        answer({ mode: msg.params.mode });
      } else if (msg.method === "ui/notifications/size-changed") {
        if (window.mode === "inline") frame.style.height = msg.params.height + "px";
      } else if (msg.method === "resources/read") {
        window.read = msg.params.uri;
        const text = options.resources[msg.params.uri];
        if (text === undefined) send({ id: msg.id, error: { code: -32603, message: "no such resource" } });
        else answer({ contents: [{ uri: msg.params.uri, mimeType: "text/plain", text }] });
      } else if (msg.method === "tools/call") {
        if (msg.params.name === options.imageToolName) {
          answer({ content: [{ type: "text", text: "{}" }, { type: "image", ...options.image }] });
        } else {
          window.saved = msg.params;
          // As the Code tab of the Claude app does where page tool calls are off.
          if (options.refuseCalls) send({ id: msg.id, error: { code: -32603, message: "Couldn't run that from the widget here." } });
          else answer(options.saveAnswer);
        }
      }
    });
    frame.srcdoc = ${JSON.stringify(pageHtml).replaceAll("</", "<\\/")};
  `;
  return `<!doctype html><html><body style="margin:0;background:#1f2937">
    <style>#app{width:min(700px,100vw);height:300px;border:0;background:#fff;display:block}
           #app.fullscreen{position:fixed;inset:0;width:100vw;height:100vh !important}</style>
    <iframe id="app"${options.sandbox ? ' sandbox="allow-scripts"' : ""}></iframe><script>${script}</script></body></html>`;
}
