import { useState, useEffect } from "react";
import { call, desktop } from "./bridge";
import type { Attachment } from "./types";
export function AttachmentImage({ attachment: a }: { attachment: Attachment }) {
  const [src, setSrc] = useState(a.preview);
  useEffect(() => {
    if (!src && desktop)
      call<string>("read_attachment", { path: a.path })
        .then((s) => setSrc(`data:${a.mime};base64,${s}`))
        .catch(() => {});
  }, [a.path]);
  return src ? (
    <img className="message-image" src={src} alt={a.name} />
  ) : (
    <span className="attachment-label">{a.name}</span>
  );
}
