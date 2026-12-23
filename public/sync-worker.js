const BLOCK = 64;

function blockBytes(notes) {
  let bytes = 0;
  for (const note of notes) {
    for (let i = 0; i < note.length; i += BLOCK) {
      const block = note.slice(i, i + BLOCK);
      if (block.includes("#")) bytes += block.length;
    }
  }
  return bytes;
}

function lineBytes(notes) {
  let bytes = 0;
  for (const note of notes) {
    for (const line of note.split("\n")) {
      if (line.includes("#")) bytes += line.length + 1;
    }
  }
  return bytes;
}

function notes(count) {
  const before = [];
  const after = [];
  for (let i = 0; i < count; i++) {
    const line = `satir ${i} `.repeat(8);
    const body = `${line}\n${line}\n${line}\n`;
    before.push(body);
    after.push(i % 17 === 0 ? body.replace("satir", "satir#") : body);
  }
  return { before, after };
}

self.onmessage = (event) => {
  const count = event.data.count || 800;
  const { before, after } = notes(count);
  const t0 = performance.now();
  let line = 0;
  for (let i = 0; i < before.length; i++) {
    const changed = [];
    const b = before[i].split("\n");
    const a = after[i].split("\n");
    for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) changed.push(a[j]);
    line += changed.join("\n").length;
  }
  const lineMs = performance.now() - t0;
  const t1 = performance.now();
  const payload = blockBytes(after);
  const blockMs = performance.now() - t1;
  self.postMessage({
    count,
    lineMs: Math.round(lineMs * 100) / 100,
    blockMs: Math.round(blockMs * 100) / 100,
    linePayload: lineBytes(after),
    blockPayload: payload,
    lineTouched: line,
  });
};
