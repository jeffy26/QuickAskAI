// Phase timing contains no prompt, response, account or credential data.
export function generationProgress(task, send, provider) {
  const started = Date.now();
  let firstOutput = false;
  const record = (phase) => {
    const elapsedMs = Date.now() - started;
    console.error(
      `[timing] ${JSON.stringify({ provider, requestId: task.requestId, phase, elapsedMs })}`,
    );
    return elapsedMs;
  };
  const phase = (phase) =>
    send({ kind: "progress", phase, at: Date.now(), elapsedMs: record(phase) });
  return {
    phase,
    mark: record,
    notify(event) {
      if (event.kind === "uploading") record("uploading");
      if (
        event.kind === "delta" &&
        !firstOutput &&
        (event.content || event.reasoning || event.reasoningTitle)
      ) {
        firstOutput = true;
        record("first-output");
      }
      if (["completed", "error", "interrupted"].includes(event.kind))
        record(event.kind);
      send(event);
      if (event.kind === "submitted") phase("waiting");
    },
  };
}
