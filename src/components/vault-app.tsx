import { useEffect, useMemo, useState } from "react";
import { KDF_ITERS, MAX_VAULT_BYTES, decryptJson, deriveKey, encryptJson, freshSalt, type CipherBlob } from "@/lib/vault/crypto";
import { idbGet, idbSet } from "@/lib/vault/db";
import { skewTooLarge, type VectorClock } from "@/lib/vault/clock";
import { applyRemote, diffBlocks, freshDoc, type DocState, type TextOp } from "@/lib/vault/ot";
import {
  scenarioConcurrent,
  scenarioLoss,
  scenarioOffline,
  scenarioSkew,
  type LabReport,
} from "@/lib/vault/lab";

type Note = {
  id: string;
  title: string;
  body: string;
  clock: VectorClock;
};

type VaultFile = { salt: string; blob: CipherBlob };

const SALT_KEY = "eks.salt";

function uid() {
  return crypto.randomUUID();
}

export function VaultApp() {
  const [salt, setSalt] = useState<string | null>(null);
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [shadow, setShadow] = useState<DocState>(freshDoc());
  const [shadowOps, setShadowOps] = useState<TextOp[]>([]);
  const [mainOps, setMainOps] = useState<TextOp[]>([]);
  const [loss, setLoss] = useState(0);
  const [offline, setOffline] = useState(false);
  const [queue, setQueue] = useState<TextOp[]>([]);
  const [skewMin, setSkewMin] = useState(0);
  const [forceSync, setForceSync] = useState(false);
  const [tab, setTab] = useState<"notes" | "lab">("notes");
  const [reports, setReports] = useState<LabReport[]>([]);
  const [bench, setBench] = useState("");

  const paused = skewTooLarge(0, skewMin * 60 * 1000) && !forceSync;
  const active = notes.find((n) => n.id === activeId) ?? null;

  useEffect(() => {
    setSalt(localStorage.getItem(SALT_KEY));
  }, []);

  useEffect(() => {
    if (!active) return;
    setShadow({ text: active.body, clock: active.clock });
    setShadowOps([]);
    setMainOps([]);
  }, [activeId]);

  const bytes = useMemo(() => new TextEncoder().encode(JSON.stringify(notes)).length, [notes]);

  async function persist(next: Note[], currentKey: CryptoKey) {
    if (bytes > MAX_VAULT_BYTES) throw new Error("15 MB sınırı");
    const blob = await encryptJson(currentKey, next);
    await idbSet("vault", blob);
  }

  async function unlock(existingSalt: string) {
    setBusy(true);
    setError("");
    try {
      const derived = await deriveKey(pass, existingSalt);
      const blob = await idbGet<CipherBlob>("vault");
      if (!blob) {
        setKey(derived);
        setNotes([]);
        return;
      }
      const opened = await decryptJson<Note[]>(derived, blob);
      setKey(derived);
      setNotes(opened);
      setActiveId(opened[0]?.id ?? null);
    } catch {
      setError("Anahtar uymadı. Parola veya tuz farklı.");
    } finally {
      setBusy(false);
    }
  }

  async function createVault() {
    const nextSalt = freshSalt();
    localStorage.setItem(SALT_KEY, nextSalt);
    setSalt(nextSalt);
    await unlock(nextSalt);
  }

  function deliver(op: TextOp, from: "main" | "shadow", force = false) {
    if (!force && (paused || offline)) {
      setQueue((q) => [...q, op]);
      return;
    }
    if (!force && loss > 0 && Math.random() < loss) return;
    if (from === "main") {
      setShadow((doc) => applyRemote(doc, op, shadowOps));
      setMainOps((list) => [...list, op]);
    } else if (active) {
      const localSeen = mainOps;
      let nextBody = active.body;
      let clock = active.clock;
      const doc = applyRemote({ text: nextBody, clock }, op, localSeen);
      nextBody = doc.text;
      clock = doc.clock;
      setNotes((list) => list.map((n) => (n.id === active.id ? { ...n, body: nextBody, clock } : n)));
      setShadowOps((list) => [...list, op]);
    }
  }

  function flush() {
    if (paused) return;
    const pending = queue;
    setQueue([]);
    setOffline(false);
    for (const op of pending) deliver(op, op.replica === "shadow" ? "shadow" : "main", true);
  }

  async function updateActive(body: string) {
    if (!active || !key) return;
    const ops = diffBlocks(active.body, body, "main", active.clock);
    let clock = active.clock;
    for (const op of ops) clock = op.clock;
    const next = notes.map((n) => (n.id === active.id ? { ...n, body, clock, title: titleOf(body) } : n));
    setNotes(next);
    for (const op of ops) deliver(op, "main");
    await persist(next, key);
  }

  function onShadow(body: string) {
    const ops = diffBlocks(shadow.text, body, "shadow", shadow.clock);
    let clock = shadow.clock;
    let text = shadow.text;
    for (const op of ops) {
      text = body;
      clock = op.clock;
      deliver(op, "shadow");
    }
    setShadow({ text, clock });
  }

  function addNote() {
    if (!key) return;
    const note: Note = { id: uid(), title: "Adsız not", body: "", clock: {} };
    const next = [note, ...notes];
    setNotes(next);
    setActiveId(note.id);
    void persist(next, key);
  }

  async function removeNote(id: string) {
    if (!key) return;
    const next = notes.filter((n) => n.id !== id);
    setNotes(next);
    setActiveId(next[0]?.id ?? null);
    await persist(next, key);
  }

  async function exportFile() {
    if (!salt) return;
    const blob = await idbGet<CipherBlob>("vault");
    if (!blob) return;
    const file: VaultFile = { salt, blob };
    const href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = "ergin-kaplan-sync.vault.json";
    a.click();
    URL.revokeObjectURL(href);
  }

  async function importFile(file: File) {
    const parsed = JSON.parse(await file.text()) as VaultFile;
    if (!parsed.salt || !parsed.blob?.ct) {
      setError("Dosya tuz ve şifreli gövde içermiyor.");
      return;
    }
    localStorage.setItem(SALT_KEY, parsed.salt);
    await idbSet("vault", parsed.blob);
    setSalt(parsed.salt);
    setKey(null);
    setError("Kasa alındı. Aynı parolayı yaz. Anahtar dosyada yok.");
  }

  function runLab() {
    const list = [
      scenarioConcurrent(),
      scenarioOffline(),
      scenarioSkew(0, skewMin * 60 * 1000 || 6 * 60 * 1000),
      scenarioLoss(0.3),
    ];
    setReports(list);
    setBench("Ölçülüyor…");
    const worker = new Worker("/sync-worker.js");
    worker.onmessage = (event) => {
      const d = event.data as {
        count: number;
        lineMs: number;
        blockMs: number;
        linePayload: number;
        blockPayload: number;
      };
      setBench(
        `${d.count} not. Satır diff ${d.lineMs} ms / ${d.linePayload} bayt. Blok diff ${d.blockMs} ms / ${d.blockPayload} bayt. Bu oturumun tarayıcısı; başka makine sonucu değil.`,
      );
      worker.terminate();
    };
  }

  if (!key) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-6 px-5 py-10">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">Deneysel · tek kişi</p>
        <h1 className="text-4xl font-semibold tracking-tight">Ergin Kaplan Sync</h1>
        <p className="text-muted leading-relaxed">
          Notlar bu tarayıcıda AES-256-GCM ile kilitlenir. PBKDF2 {KDF_ITERS.toLocaleString("tr-TR")} tur.
          Anahtar sunucuya gitmez; cihaz değiştirince parolayı ve tuz dosyasını sen taşırsın.
        </p>
        <label className="grid gap-2 text-sm">
          Parola
          <input
            type="password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            className="rounded-card border border-line bg-surface px-3 py-3 text-fg outline-none"
            autoComplete="current-password"
          />
        </label>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <div className="flex flex-wrap gap-3">
          {salt ? (
            <button
              disabled={busy || pass.length < 4}
              onClick={() => void unlock(salt)}
              className="rounded-card bg-accent px-4 py-3 font-medium text-accent-ink disabled:opacity-40"
            >
              {busy ? "Türetiliyor…" : "Kasayı aç"}
            </button>
          ) : (
            <button
              disabled={busy || pass.length < 4}
              onClick={() => void createVault()}
              className="rounded-card bg-accent px-4 py-3 font-medium text-accent-ink disabled:opacity-40"
            >
              {busy ? "Türetiliyor…" : "Yeni kasa"}
            </button>
          )}
          <label className="rounded-card border border-line px-4 py-3 text-sm">
            Tuz dosyası al
            <input
              type="file"
              accept="application/json"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void importFile(file);
              }}
            />
          </label>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-6xl gap-4 px-4 py-4 md:grid-cols-[220px_1fr]">
      <aside className="flex flex-col gap-3">
        <div>
          <p className="font-mono text-xs text-accent">ERGIN KAPLAN SYNC</p>
          <p className="text-xs text-muted">{(bytes / 1024).toFixed(1)} KB / 15 MB</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setTab("notes")}
            className={`rounded-card px-3 py-2 text-sm ${tab === "notes" ? "bg-surface-2" : "text-muted"}`}
          >
            Notlar
          </button>
          <button
            onClick={() => setTab("lab")}
            className={`rounded-card px-3 py-2 text-sm ${tab === "lab" ? "bg-surface-2" : "text-muted"}`}
          >
            Laboratuvar
          </button>
        </div>
        <button onClick={addNote} className="rounded-card bg-accent px-3 py-3 text-sm font-medium text-accent-ink">
          Yeni not
        </button>
        <ul className="flex flex-col gap-1">
          {notes.map((n) => (
            <li key={n.id}>
              <button
                onClick={() => setActiveId(n.id)}
                className={`w-full rounded-card px-3 py-3 text-left text-sm ${n.id === activeId ? "bg-surface-2" : "hover:bg-surface"}`}
              >
                {n.title || "Adsız not"}
              </button>
            </li>
          ))}
        </ul>
        <button onClick={() => void exportFile()} className="mt-auto rounded-card border border-line px-3 py-3 text-sm">
          Taşıma dosyası
        </button>
        <button
          onClick={() => {
            setKey(null);
            setPass("");
          }}
          className="rounded-card border border-line px-3 py-3 text-sm text-muted"
        >
          Kilitle
        </button>
      </aside>

      {tab === "lab" ? (
        <section className="rounded-card border border-line bg-surface p-5">
          <h2 className="text-2xl font-semibold">Kararlar ve ölçüm</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Kısa sıralı notlarda OT ve vektör saati kullanılıyor. CRDT birleştirme maliyeti bu kullanımda gereksiz.
            Sunucu yok: ikinci cihaz aynı sayfadaki gölge kopya. Şifreli blob yalnızca IndexedDB’de.
          </p>
          <button onClick={runLab} className="mt-4 rounded-card bg-accent px-4 py-3 text-sm font-medium text-accent-ink">
            Üç senaryo + 800 not ölç
          </button>
          <ul className="mt-4 grid gap-2">
            {reports.map((r) => (
              <li key={r.name} className="rounded-card bg-surface-2 px-3 py-3 text-sm">
                <span className={r.pass ? "text-ok" : "text-danger"}>{r.pass ? "geçti" : "kaldı"}</span>
                {" · "}
                {r.name}. {r.detail}
              </li>
            ))}
          </ul>
          {bench ? <p className="mt-4 font-mono text-sm text-muted">{bench}</p> : null}
          <div className="mt-6 max-w-2xl text-sm leading-relaxed text-muted">
            <p>Sınırlar: 10.000 not iddiası yok. Dosya tavanı 15 MB. Üçüncü kişi yok, kasıtlı olarak tek kullanıcı.</p>
            <p className="mt-2">Saat kayması 5 dakikayı geçerse eşitleme durur. Paket kaybı laboratuvarda yeniden dener.</p>
          </div>
        </section>
      ) : active ? (
        <section className="grid gap-3 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm text-muted">Bu cihaz</h2>
              <button onClick={() => void removeNote(active.id)} className="text-sm text-danger">
                Sil
              </button>
            </div>
            <textarea
              value={active.body}
              onChange={(e) => void updateActive(e.target.value)}
              className="min-h-[70vh] rounded-card border border-line bg-surface p-4 font-mono text-sm leading-relaxed outline-none"
              placeholder="Not"
            />
          </div>
          <div className="flex flex-col gap-2">
            <h2 className="text-sm text-muted">İkinci cihaz (gölge)</h2>
            <textarea
              value={shadow.text}
              onChange={(e) => onShadow(e.target.value)}
              className="min-h-[42vh] rounded-card border border-line bg-surface-2 p-4 font-mono text-sm leading-relaxed outline-none"
            />
            <div className="grid gap-3 rounded-card border border-line p-3 text-sm md:grid-cols-2">
              <label className="grid gap-1">
                Paket kaybı {Math.round(loss * 100)}%
                <input
                  type="range"
                  min={0}
                  max={0.8}
                  step={0.05}
                  value={loss}
                  onChange={(e) => setLoss(Number(e.target.value))}
                />
              </label>
              <label className="grid gap-1">
                Saat farkı (dk)
                <input
                  type="number"
                  min={0}
                  value={skewMin}
                  onChange={(e) => {
                    setSkewMin(Number(e.target.value));
                    setForceSync(false);
                  }}
                  className="rounded-card border border-line bg-bg px-2 py-2"
                />
              </label>
              <button
                onClick={() => setOffline((v) => !v)}
                className="rounded-card border border-line px-3 py-3"
              >
                {offline ? "Çevrimdışı" : "Çevrimiçi"}
              </button>
              <button onClick={flush} className="rounded-card border border-line px-3 py-3">
                Kuyruğu boşalt ({queue.length})
              </button>
            </div>
            {paused ? (
              <div className="rounded-card border border-danger px-3 py-3 text-sm">
                Saat kayması 5 dakikayı geçti. Senkron durdu.
                <button onClick={() => setForceSync(true)} className="ml-2 underline">
                  Yine de eşitle
                </button>
              </div>
            ) : null}
          </div>
        </section>
      ) : (
        <section className="grid place-items-center rounded-card border border-line text-muted">
          Henüz not yok.
        </section>
      )}
    </main>
  );
}

function titleOf(body: string) {
  const line = body.split("\n").find((l) => l.trim())?.trim();
  return line ? line.slice(0, 48) : "Adsız not";
}
