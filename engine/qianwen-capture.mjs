import { ChatCapture } from "./chat-capture.mjs";
import { QianwenStream, isQianwenChatResponse } from "./qianwen-protocol.mjs";
export class QianwenCapture extends ChatCapture {
  constructor(cdp, onChange, onDenied, onSubmitted = () => {}) {
    super(cdp, onChange, onDenied, onSubmitted, {
      Stream: QianwenStream,
      matches: isQianwenChatResponse,
      name: "千问",
    });
  }
}
