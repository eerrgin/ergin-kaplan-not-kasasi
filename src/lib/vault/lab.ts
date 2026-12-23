import { skewTooLarge } from "./clock";
import { converge, diffBlocks, freshDoc, type TextOp } from "./ot";

export type LabReport = {
  name: string;
  pass: boolean;
  detail: string;
};

export function scenarioConcurrent(): LabReport {
  const base = "not baslangici";
  const a = diffBlocks(base, "not A baslangici", "cihaz-a", {});
  const b = diffBlocks(base, "not baslangici ve B", "cihaz-b", {});
  const { left, right } = converge(base, a, b);
  const pass = left === right && left.includes("A") && left.includes("B");
  return {
    name: "Eşzamanlı yazma",
    pass,
    detail: pass ? `Birleşti: “${left}”` : `Ayrıştı: “${left}” / “${right}”`,
  };
}

export function scenarioOffline(): LabReport {
  const base = "gunluk";
  const queued = diffBlocks(base, "gunluk — 40 sn cevrimdisi not", "cihaz-a", {});
  const remote = diffBlocks(base, "gunluk (telefon)", "cihaz-b", {});
  const { left, right } = converge(base, queued, remote);
  const pass = left === right && left.includes("cevrimdisi") && left.includes("telefon");
  return {
    name: "40 sn çevrimdışı kuyruk",
    pass,
    detail: pass
      ? "Kuyruk boşalınca iki kopya aynı metne indi."
      : `Ayrıştı: “${left}” / “${right}”`,
  };
}

export function scenarioSkew(localMs: number, remoteMs: number): LabReport {
  const paused = skewTooLarge(localMs, remoteMs);
  return {
    name: "Saat kayması",
    pass: paused,
    detail: paused
      ? "Fark 5 dakikayı aştı, senkron durdu ve onay bekliyor."
      : "Fark sınırın altında, senkron açık.",
  };
}

export function scenarioLoss(loss = 0.3, seed = 7): LabReport {
  let state =  seed;
  const rnd = () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
  const base = "paket";
  const ops = diffBlocks(base, "paket kaybi testi metni uzun", "cihaz-a", {});
  const delivered: TextOp[] = [];
  let attempts = 0;
  const pending = [...ops];
  while (pending.length && attempts < 40) {
    attempts++;
    const op = pending[0]!;
    if (rnd() < loss) continue;
    pending.shift();
    delivered.push(op);
  }
  let doc = freshDoc();
  doc.text = base;
  for (const op of delivered) {
    doc = {
      text:
        op.kind === "insert"
          ? doc.text.slice(0, op.pos) + op.text + doc.text.slice(op.pos)
          : doc.text.slice(0, op.pos) + doc.text.slice(op.pos + op.len),
      clock: doc.clock,
    };
  }
  const pass = pending.length === 0 && doc.text === "paket kaybi testi metni uzun";
  return {
    name: "%30 paket kaybı",
    pass,
    detail: pass
      ? `${attempts} denemede kayıp telafi edildi, metin duruyor.`
      : "Kuyruk boşalmadı.",
  };
}

const BLOCK = 64;

export function blockDiffBytes(notes: string[]): number {
  let bytes = 0;
  for (const note of notes) {
    for (let i = 0; i < note.length; i += BLOCK) {
      const block = note.slice(i, i + BLOCK);
      if (block.includes("#")) bytes += block.length;
    }
  }
  return bytes;
}

export function lineDiffBytes(notes: string[]): number {
  let bytes = 0;
  for (const note of notes) {
    for (const line of note.split("\n")) {
      if (line.includes("#")) bytes += line.length + 1;
    }
  }
  return bytes;
}

export function makeBenchNotes(count: number): { before: string[]; after: string[] } {
  const before: string[] = [];
  const after: string[] = [];
  for (let i = 0; i < count; i++) {
    const line = `satir ${i} `.repeat(8);
    const body = `${line}\n${line}\n${line}\n`;
    before.push(body);
    after.push(i % 17 === 0 ? body.replace("satir", "satir#") : body);
  }
  return { before, after };
}
