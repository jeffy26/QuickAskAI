// Passive network observation: never replay a request or construct an API call.
export class ChatCapture {
  constructor(cdp, onChange, onDenied, onSubmitted, { Stream, matches, name }) {
    Object.assign(this, { cdp, onDenied, onSubmitted, matches, name });
    this.stream = new Stream(onChange);
    this.candidates = new Set();
    this.requestId = null;
    this.done = false;
    this.error = null;
    this.fatal = false;
    this.armed = false;
    this.attaching = Promise.resolve();
    this.attached = false;
    this.fallback = false;
    this.early = [];
    this.handlers = {
      "Network.requestWillBeSent": (e) => {
        if (
          this.armed &&
          e.request.method === "POST" &&
          this.matches(e.request.url)
        ) {
          const first = this.candidates.size === 0;
          this.candidates.add(e.requestId);
          if (first) this.onSubmitted();
        }
      },
      "Network.responseReceived": (e) => {
        this.response(e).catch((error) => this.fail(error));
      },
      "Network.dataReceived": (e) => {
        if (e.requestId !== this.requestId || !e.data || this.done) return;
        try {
          const chunk = Buffer.from(e.data, "base64");
          if (this.attached) this.stream.push(chunk);
          else if (!this.fallback) this.early.push(chunk);
        } catch (error) {
          this.fail(error);
        }
      },
      "Network.loadingFinished": (e) => {
        if (e.requestId === this.requestId)
          this.finish().catch((error) => this.fail(error));
      },
      "Network.loadingFailed": (e) => {
        if (e.requestId === this.requestId)
          this.fail(new Error(`${this.name}响应连接中断。`));
      },
    };
  }
  async start() {
    for (const [event, handler] of Object.entries(this.handlers))
      this.cdp.on(event, handler);
    await this.cdp.send("Network.enable", {
      maxTotalBufferSize: 32 * 1024 * 1024,
      maxResourceBufferSize: 8 * 1024 * 1024,
    });
  }
  fail(error) {
    this.error = error;
    this.done = true;
    if (error.serviceError) this.fatal = true;
  }
  async response(e) {
    // OPTIONS/preflight and unrelated/earlier requests never own the stream.
    if (
      !this.candidates.has(e.requestId) ||
      e.type === "Preflight" ||
      !this.matches(e.response.url)
    )
      return;
    if (this.requestId && this.requestId !== e.requestId) return;
    this.requestId = e.requestId;
    this.armed = false;
    if (e.response.status >= 400) {
      this.fatal = true;
      this.fail(
        new Error(`${this.name}请求失败（HTTP ${e.response.status}）。`),
      );
      if ([401, 403, 429].includes(e.response.status))
        await this.onDenied(`官网限制访问（HTTP ${e.response.status}）`);
      throw new Error(`${this.name}请求失败（HTTP ${e.response.status}）。`);
    }
    this.attaching = (async () => {
      let result;
      try {
        result = await this.cdp.send("Network.streamResourceContent", {
          requestId: this.requestId,
        });
      } catch {
        this.fallback = true;
        return;
      }
      if (result.bufferedData)
        this.stream.push(Buffer.from(result.bufferedData, "base64"));
      for (const chunk of this.early) this.stream.push(chunk);
      this.early.length = 0;
      this.attached = true;
    })().catch((error) => this.fail(error));
  }
  async finish() {
    if (this.done) return;
    await this.attaching;
    if (this.done) return;
    if (this.fallback) {
      const result = await this.cdp.send("Network.getResponseBody", {
        requestId: this.requestId,
      });
      this.stream.push(
        Buffer.from(result.body, result.base64Encoded ? "base64" : "utf8"),
      );
    }
    this.stream.end();
    this.done = true;
  }
  dispose() {
    for (const [event, handler] of Object.entries(this.handlers))
      this.cdp.off(event, handler);
  }
}
