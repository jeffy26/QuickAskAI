import { ChatCapture } from "./chat-capture.mjs";
import { DoubaoStream, isDoubaoChatResponse } from "./doubao-protocol.mjs";
export class DoubaoCapture extends ChatCapture {
  constructor(cdp, onChange, onDenied, onSubmitted = () => {}) {
    super(cdp, onChange, onDenied, onSubmitted, {
      Stream: DoubaoStream,
      matches: isDoubaoChatResponse,
      name: "豆包",
    });
  }
  fail(error) {
    super.fail(error);
    if (error.restricted)
      Promise.resolve(this.onDenied(error.message)).catch(() => {});
  }
}
