import React, { useEffect, useMemo, useRef, useState } from "react";

/**
 * Single-file App.js
 * Frontend-only flow:
 * 1) Welcome -> creates "workspace" (saved in sessionStorage; clears when tab closes)
 * 2) Upload pages (camera or gallery). You can reorder pages.
 * 3) On "Listo" -> OCR each page with Google Vision -> extract ONLY UPCs (13 digits) per page
 * 4) Search screen -> type last 3-6 (or more) digits -> find match by suffix -> show page number(s)
 *
 * NOTE: Exposes API key in frontend by design per your request.
 */

const API_KEY = process.env.REACT_APP_GCV_API_KEY;

// ---------- Utilities ----------
function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeWorkspaceId(input) {
  return String(input || "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 40);
}

function genNiceId() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 8; i++)
    s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error("No se pudo leer la imagen"));
    r.onload = () => {
      const s = String(r.result || "");
      const i = s.indexOf(",");
      if (i === -1) reject(new Error("Base64 inválido"));
      else resolve(s.slice(i + 1));
    };
    r.readAsDataURL(file);
  });
}

function extractUPCsOnly(fullText) {
  const matches = fullText.match(/\b\d{13}\b/g) || [];
  // unique preserving order
  const seen = new Set();
  const out = [];
  for (const m of matches) {
    if (!seen.has(m)) {
      seen.add(m);
      out.push(m);
    }
  }
  return out;
}

function safeJsonStringify(obj) {
  try {
    return JSON.stringify(obj);
  } catch {
    return "";
  }
}

// ---------- Minimal UI primitives ----------
function Button({
  children,
  onClick,
  disabled,
  variant = "primary",
  style,
  type = "button",
}) {
  const base = {
    appearance: "none",
    border: "1px solid transparent",
    borderRadius: 14,
    padding: "12px 14px",
    fontSize: 15,
    fontWeight: 650,
    cursor: disabled ? "not-allowed" : "pointer",
    width: "100%",
    transition:
      "transform 120ms ease, box-shadow 120ms ease, background 120ms ease, border 120ms ease",
    boxShadow: disabled ? "none" : "0 10px 25px rgba(0,0,0,.10)",
    transform: disabled ? "none" : "translateY(0)",
    userSelect: "none",
    WebkitTapHighlightColor: "transparent",
  };

  const variants = {
    primary: {
      background: disabled
        ? "rgba(17,24,39,.25)"
        : "linear-gradient(135deg, #111827, #0f172a)",
      color: "white",
      borderColor: "rgba(255,255,255,.10)",
    },
    secondary: {
      background: disabled ? "rgba(148,163,184,.15)" : "rgba(148,163,184,.18)",
      color: "#0f172a",
      borderColor: "rgba(15,23,42,.10)",
      boxShadow: disabled ? "none" : "0 10px 25px rgba(0,0,0,.06)",
    },
    danger: {
      background: disabled
        ? "rgba(239,68,68,.25)"
        : "linear-gradient(135deg, #ef4444, #b91c1c)",
      color: "white",
      borderColor: "rgba(255,255,255,.10)",
    },
    ghost: {
      background: "transparent",
      color: "#0f172a",
      borderColor: "rgba(15,23,42,.10)",
      boxShadow: "none",
    },
  };

  const s = { ...base, ...(variants[variant] || variants.primary), ...style };

  return (
    <button
      type={type}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      style={s}
      onMouseDown={(e) => {
        if (disabled) return;
        e.currentTarget.style.transform = "translateY(1px)";
      }}
      onMouseUp={(e) => {
        if (disabled) return;
        e.currentTarget.style.transform = "translateY(0)";
      }}
      onMouseLeave={(e) => {
        if (disabled) return;
        e.currentTarget.style.transform = "translateY(0)";
      }}
    >
      {children}
    </button>
  );
}

function Card({ children, style }) {
  return (
    <div
      style={{
        borderRadius: 22,
        background: "rgba(255,255,255,.75)",
        border: "1px solid rgba(15,23,42,.08)",
        boxShadow: "0 18px 40px rgba(2,6,23,.10)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        padding: 16,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Modal({
  open,
  title,
  children,
  primaryLabel = "OK",
  onPrimary,
  secondaryLabel,
  onSecondary,
  busy,
}) {
  if (!open) return null;
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(2,6,23,.60)",
        display: "grid",
        placeItems: "center",
        padding: 16,
        zIndex: 50,
      }}
      role="dialog"
      aria-modal="true"
    >
      <div
        style={{
          width: "min(560px, 100%)",
          borderRadius: 22,
          background: "rgba(255,255,255,.92)",
          border: "1px solid rgba(255,255,255,.35)",
          boxShadow: "0 30px 80px rgba(0,0,0,.35)",
          overflow: "hidden",
        }}
      >
        <div
          style={{ padding: 16, borderBottom: "1px solid rgba(15,23,42,.10)" }}
        >
          <div style={{ fontWeight: 800, fontSize: 16, color: "#0f172a" }}>
            {title}
          </div>
        </div>

        <div style={{ padding: 16, color: "#0f172a", lineHeight: 1.35 }}>
          {children}
        </div>

        <div
          style={{
            padding: 16,
            display: "grid",
            gap: 10,
            gridTemplateColumns: secondaryLabel ? "1fr 1fr" : "1fr",
            borderTop: "1px solid rgba(15,23,42,.10)",
          }}
        >
          {secondaryLabel ? (
            <Button variant="secondary" onClick={onSecondary} disabled={!!busy}>
              {secondaryLabel}
            </Button>
          ) : null}
          <Button variant="primary" onClick={onPrimary} disabled={!!busy}>
            {busy ? "Procesando…" : primaryLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ProgressBar({ value01 }) {
  const v = clamp(value01, 0, 1);
  return (
    <div
      style={{
        height: 10,
        width: "100%",
        background: "rgba(15,23,42,.10)",
        borderRadius: 999,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          height: "100%",
          width: `${Math.round(v * 100)}%`,
          background: "linear-gradient(90deg, #0f172a, #111827)",
          borderRadius: 999,
          transition: "width 200ms ease",
        }}
      />
    </div>
  );
}

// ---------- App ----------
export default function App() {
  // "routing"
  const [screen, setScreen] = useState("welcome"); // welcome | upload | search

  // workspace (sessionStorage)
  const [workspace, setWorkspace] = useState(null); // { id, displayName }
  const [workspaceNameInput, setWorkspaceNameInput] = useState("");
  const [workspaceIdInput, setWorkspaceIdInput] = useState("");

  // pages state
  const [pages, setPages] = useState([]); // [{ id, file, url, upcs: [] }]
  const [activeCaptureIndex, setActiveCaptureIndex] = useState(0);

  // processing
  const [processing, setProcessing] = useState(false);
  const [processingInfo, setProcessingInfo] = useState({
    current: 0,
    total: 0,
    message: "",
  });

  // search
  const [query, setQuery] = useState("");
  const [searchModal, setSearchModal] = useState({
    open: false,
    title: "",
    body: "",
  });

  // general modal
  const [modal, setModal] = useState({
    open: false,
    title: "",
    body: "",
    primaryLabel: "OK",
    onPrimary: null,
  });

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  // load workspace from sessionStorage
  useEffect(() => {
    const raw = sessionStorage.getItem("upc_finder_workspace_v1");
    if (raw) {
      try {
        const ws = JSON.parse(raw);
        if (ws?.id) {
          setWorkspace(ws);
          setScreen("upload");
        }
      } catch {}
    }
  }, []);

  // persist workspace
  useEffect(() => {
    if (workspace?.id)
      sessionStorage.setItem(
        "upc_finder_workspace_v1",
        JSON.stringify(workspace),
      );
  }, [workspace]);

  // persist pages+upcs in sessionStorage (so it survives navigation inside app, but clears when tab closes)
  useEffect(() => {
    const payload = {
      pages: pages.map((p) => ({ id: p.id, upcs: p.upcs || [] })), // DO NOT store images in session storage
      createdAt: Date.now(),
    };
    sessionStorage.setItem("upc_finder_data_v1", safeJsonStringify(payload));
  }, [pages]);

  const allUPCsIndex = useMemo(() => {
    // Map suffix -> pages (computed at search time)
    // We'll just keep array of { upc, pageNumber }
    const items = [];
    pages.forEach((p, idx) => {
      const pageNumber = idx + 1;
      (p.upcs || []).forEach((upc) => items.push({ upc, pageNumber }));
    });
    return items;
  }, [pages]);

  const totalUPCsCount = useMemo(() => {
    return pages.reduce((acc, p) => acc + (p.upcs?.length || 0), 0);
  }, [pages]);

  function resetEverything() {
    // revoke urls
    pages.forEach((p) => {
      try {
        if (p.url) URL.revokeObjectURL(p.url);
      } catch {}
    });
    setPages([]);
    setActiveCaptureIndex(0);
    setQuery("");
    setScreen("welcome");
    setWorkspace(null);
    sessionStorage.removeItem("upc_finder_workspace_v1");
    sessionStorage.removeItem("upc_finder_data_v1");
  }

  function showInfo(title, body, primaryLabel = "OK", onPrimary = null) {
    setModal({
      open: true,
      title,
      body,
      primaryLabel,
      onPrimary: onPrimary || (() => setModal((m) => ({ ...m, open: false }))),
    });
  }

  async function createWorkspace() {
    const displayName = String(workspaceNameInput || "").trim() || "Operador";
    let id = normalizeWorkspaceId(workspaceIdInput);
    if (!id) id = genNiceId();

    const ws = { id, displayName };
    setWorkspace(ws);
    setScreen("upload");
  }

  function addPageFromFile(file) {
    const id = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const url = URL.createObjectURL(file);
    setPages((prev) => [...prev, { id, file, url, upcs: [] }]);
    setActiveCaptureIndex((prev) => prev + 1);
  }

  function handleCameraPick(e) {
    const f = e.target.files?.[0];
    e.target.value = ""; // allow selecting same file again
    if (!f) return;
    addPageFromFile(f);
  }

  function handleGalleryPick(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    // Add in the order provided by the browser. User can reorder after.
    files.forEach((f) => addPageFromFile(f));
  }

  function movePage(index, dir) {
    setPages((prev) => {
      const next = [...prev];
      const j = index + dir;
      if (j < 0 || j >= next.length) return prev;
      const tmp = next[index];
      next[index] = next[j];
      next[j] = tmp;
      return next;
    });
  }

  function removePage(index) {
    setPages((prev) => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      try {
        if (removed?.url) URL.revokeObjectURL(removed.url);
      } catch {}
      return next;
    });
    setActiveCaptureIndex((n) => Math.max(0, n - 1));
  }

  async function ocrImageExtractUPCs(file) {
    if (!API_KEY) throw new Error("Falta REACT_APP_GCV_API_KEY en tu .env");
    const base64 = await fileToBase64(file);

    const res = await fetch(
      `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(API_KEY)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requests: [
            {
              image: { content: base64 },
              features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
            },
          ],
        }),
      },
    );

    const json = await res.json();
    if (!res.ok) {
      const msg = json?.error?.message || JSON.stringify(json);
      throw new Error(`HTTP ${res.status}: ${msg}`);
    }
    const visionErr = json?.responses?.[0]?.error;
    if (visionErr) throw new Error(visionErr?.message || "Error de Vision");

    const fullText = json?.responses?.[0]?.fullTextAnnotation?.text || "";
    return extractUPCsOnly(fullText);
  }

  async function processAllPages() {
    if (!pages.length) {
      showInfo("Faltan páginas", "Sube al menos 1 foto para continuar.");
      return;
    }

    setProcessing(true);
    setProcessingInfo({
      current: 0,
      total: pages.length,
      message: "Preparando…",
    });

    try {
      // sequential: more stable for quotas and mobile
      const nextPages = [...pages];

      for (let i = 0; i < nextPages.length; i++) {
        setProcessingInfo({
          current: i + 1,
          total: nextPages.length,
          message: `Procesando página ${i + 1} de ${nextPages.length}…`,
        });

        const upcs = await ocrImageExtractUPCs(nextPages[i].file);

        nextPages[i] = { ...nextPages[i], upcs };

        // tiny delay helps UI stay smooth on low-end phones
        await sleep(80);
      }

      setPages(nextPages);

      setProcessing(false);
      setProcessingInfo({ current: 0, total: 0, message: "" });

      showInfo(
        "Carga completada",
        `Listo. Se procesaron ${nextPages.length} página(s) y se detectaron ${nextPages.reduce(
          (a, p) => a + (p.upcs?.length || 0),
          0,
        )} UPC(s).`,
        "Ir a buscar",
        () => {
          setModal((m) => ({ ...m, open: false }));
          setScreen("search");
        },
      );
    } catch (e) {
      setProcessing(false);
      setProcessingInfo({ current: 0, total: 0, message: "" });

      showInfo(
        "Error al procesar",
        String(e?.message || e) +
          "\n\nTip: revisa que la Cloud Vision API esté habilitada y que tu API Key tenga permisos.",
      );
    }
  }

  function doSearch() {
    const q = String(query || "").trim();
    if (!q) {
      setSearchModal({
        open: true,
        title: "Escribe dígitos",
        body: "Ingresa al menos 3 dígitos para buscar.",
      });
      return;
    }
    if (!/^\d+$/.test(q)) {
      setSearchModal({
        open: true,
        title: "Solo números",
        body: "Tu búsqueda debe contener únicamente dígitos.",
      });
      return;
    }
    if (q.length < 3) {
      setSearchModal({
        open: true,
        title: "Muy corto",
        body: "Usa mínimo 3 dígitos (3–6 recomendado).",
      });
      return;
    }

    const matches = [];
    for (const item of allUPCsIndex) {
      if (item.upc.endsWith(q)) matches.push(item);
    }

    if (!matches.length) {
      setSearchModal({
        open: true,
        title: "Sin resultados",
        body: `No se encontró ningún UPC que termine en "${q}".`,
      });
      return;
    }

    // Gather page numbers unique (sorted)
    const pagesFound = Array.from(
      new Set(matches.map((m) => m.pageNumber)),
    ).sort((a, b) => a - b);
    const pageLabel =
      pagesFound.length === 1
        ? `página ${pagesFound[0]}`
        : `páginas ${pagesFound.join(", ")}`;

    setSearchModal({
      open: true,
      title: "Se encontró UPC",
      body: `Se encontró coincidencia. Se encuentra en la ${pageLabel}.`,
    });
  }

  // ---------- Layout styles ----------
  const styles = {
    app: {
      minHeight: "100vh",
      background:
        "radial-gradient(1200px 600px at 20% 0%, rgba(59,130,246,.18), transparent 60%), radial-gradient(900px 500px at 100% 20%, rgba(34,197,94,.16), transparent 60%), radial-gradient(900px 700px at 0% 100%, rgba(168,85,247,.14), transparent 60%), linear-gradient(180deg, #f8fafc, #eef2ff)",
      padding: 14,
      color: "#0f172a",
      display: "grid",
      placeItems: "start center",
    },
    shell: {
      width: "min(980px, 100%)",
      display: "grid",
      gap: 14,
      paddingBottom: 24,
    },
    topbar: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      padding: "10px 4px 2px",
    },
    brand: { display: "flex", flexDirection: "column", gap: 2 },
    brandTitle: { fontWeight: 900, letterSpacing: "-0.02em", fontSize: 16 },
    brandSub: { fontSize: 12.5, opacity: 0.75 },
    pill: {
      display: "inline-flex",
      alignItems: "center",
      gap: 8,
      padding: "8px 10px",
      borderRadius: 999,
      background: "rgba(15,23,42,.06)",
      border: "1px solid rgba(15,23,42,.08)",
      fontSize: 12.5,
      fontWeight: 700,
      whiteSpace: "nowrap",
    },
    grid2: {
      display: "grid",
      gap: 12,
      gridTemplateColumns: "1fr",
    },
    input: {
      width: "100%",
      padding: "12px 12px",
      borderRadius: 14,
      border: "1px solid rgba(15,23,42,.14)",
      background: "rgba(255,255,255,.85)",
      outline: "none",
      fontSize: 15,
      boxShadow: "0 10px 25px rgba(2,6,23,.06)",
    },
    helper: { fontSize: 12.5, opacity: 0.75, lineHeight: 1.35 },
    pageList: {
      display: "grid",
      gap: 12,
      gridTemplateColumns: "repeat(1, minmax(0, 1fr))",
    },
  };

  // Responsive tweak (no CSS file needed)
  const wide = useMemo(() => {
    // simple heuristic: if desktop width, use 2 columns
    return (
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(min-width: 860px)").matches
    );
  }, []);

  // ---------- Screens ----------
  const WelcomeScreen = (
    <Card style={{ padding: 18 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div
          style={{ fontSize: 22, fontWeight: 950, letterSpacing: "-0.03em" }}
        >
          UPC Finder
        </div>
        <div style={{ ...styles.helper }}>
          Crea un espacio de trabajo y sube tus páginas. Cuando termines, podrás
          buscar por los últimos dígitos del UPC y te dirá en qué página está.
          <br />
          <b>Nota:</b> la información se guarda solo en esta pestaña y se borra
          al cerrarla.
        </div>

        {!API_KEY ? (
          <div
            style={{
              marginTop: 8,
              padding: 12,
              borderRadius: 16,
              background: "rgba(239,68,68,.10)",
              border: "1px solid rgba(239,68,68,.22)",
              color: "#7f1d1d",
              fontWeight: 700,
              lineHeight: 1.35,
            }}
          >
            Falta <code>REACT_APP_GCV_API_KEY</code> en tu .env. La app no puede
            hacer OCR sin esa key.
          </div>
        ) : null}

        <div style={{ display: "grid", gap: 10, marginTop: 6 }}>
          <label style={{ fontSize: 12.5, fontWeight: 800, opacity: 0.8 }}>
            Tu nombre
          </label>
          <input
            style={styles.input}
            placeholder="Ej: Manuel"
            value={workspaceNameInput}
            onChange={(e) => setWorkspaceNameInput(e.target.value)}
            autoComplete="name"
          />

          <label style={{ fontSize: 12.5, fontWeight: 800, opacity: 0.8 }}>
            ID de espacio (opcional)
          </label>
          <input
            style={styles.input}
            placeholder="Ej: ALMACEN-FRZ (si lo dejas vacío, se genera uno)"
            value={workspaceIdInput}
            onChange={(e) => setWorkspaceIdInput(e.target.value)}
            autoComplete="off"
          />
          <div style={styles.helper}>
            Si varias personas usan el mismo dispositivo, esto ayuda a separar
            “espacios”. (Sin backend, no se sincroniza entre teléfonos
            distintos.)
          </div>

          <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
            <Button
              variant="primary"
              disabled={!API_KEY}
              onClick={() => {
                createWorkspace();
              }}
            >
              Entrar
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );

  const UploadScreen = (
    <div style={{ display: "grid", gap: 12 }}>
      <Card>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div
                style={{
                  fontSize: 18,
                  fontWeight: 950,
                  letterSpacing: "-0.02em",
                }}
              >
                Sube tus páginas
              </div>
              <div style={styles.helper}>
                Página 1, página 2, … en el orden correcto. Puedes usar{" "}
                <b>cámara</b> o <b>galería</b>. Si el orden no quedó bien,
                reordena con ↑ ↓.
              </div>
            </div>
            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                justifyContent: "flex-end",
              }}
            >
              <div style={styles.pill}>Páginas: {pages.length}</div>
              <div style={styles.pill}>UPCs: {totalUPCsCount}</div>
            </div>
          </div>

          <div style={{ display: "grid", gap: 10 }}>
            {/* Hidden inputs */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: "none" }}
              onChange={handleCameraPick}
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: "none" }}
              onChange={handleGalleryPick}
            />

            <div
              style={{
                display: "grid",
                gap: 10,
                gridTemplateColumns: wide ? "1fr 1fr 1fr" : "1fr",
              }}
            >
              <Button
                variant="primary"
                onClick={() => cameraInputRef.current?.click()}
                disabled={!API_KEY || processing}
                style={{ padding: "14px 14px" }}
              >
                Subir foto {pages.length + 1} (Cámara)
              </Button>

              <Button
                variant="secondary"
                onClick={() => galleryInputRef.current?.click()}
                disabled={!API_KEY || processing}
                style={{ padding: "14px 14px" }}
              >
                Subir desde galería
              </Button>

              <Button
                variant="primary"
                onClick={processAllPages}
                disabled={!API_KEY || processing || pages.length === 0}
                style={{ padding: "14px 14px" }}
              >
                Listo
              </Button>
            </div>

            <div style={{ ...styles.helper, marginTop: 2 }}>
              Tip para mejor OCR: foto recta, buena luz, sin sombras, y que se
              vea completa la tabla.
            </div>
          </div>
        </div>
      </Card>

      {pages.length > 0 ? (
        <Card>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "baseline",
              gap: 10,
            }}
          >
            <div style={{ fontWeight: 900, fontSize: 14.5 }}>
              Orden de páginas
            </div>
            <div style={styles.helper}>
              Reordena si es necesario. El orden define “Página 1, 2, 3…”
            </div>
          </div>

          <div
            style={{
              marginTop: 12,
              display: "grid",
              gap: 12,
              gridTemplateColumns: wide
                ? "repeat(2, minmax(0, 1fr))"
                : "repeat(1, minmax(0, 1fr))",
            }}
          >
            {pages.map((p, idx) => {
              const pageNumber = idx + 1;
              const hasUPCs = (p.upcs?.length || 0) > 0;

              return (
                <div
                  key={p.id}
                  style={{
                    borderRadius: 18,
                    border: "1px solid rgba(15,23,42,.10)",
                    background: "rgba(255,255,255,.70)",
                    overflow: "hidden",
                    boxShadow: "0 12px 28px rgba(2,6,23,.08)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: 12,
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 2,
                      }}
                    >
                      <div
                        style={{ fontWeight: 950, letterSpacing: "-0.02em" }}
                      >
                        Página {pageNumber}
                      </div>
                      <div style={{ fontSize: 12.5, opacity: 0.75 }}>
                        {hasUPCs
                          ? `UPCs detectados: ${p.upcs.length}`
                          : "Sin procesar aún"}
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        onClick={() => movePage(idx, -1)}
                        disabled={processing || idx === 0}
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 12,
                          border: "1px solid rgba(15,23,42,.12)",
                          background: "rgba(148,163,184,.18)",
                          cursor:
                            processing || idx === 0 ? "not-allowed" : "pointer",
                          fontWeight: 900,
                        }}
                        aria-label="Subir"
                        title="Mover arriba"
                      >
                        ↑
                      </button>
                      <button
                        onClick={() => movePage(idx, +1)}
                        disabled={processing || idx === pages.length - 1}
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 12,
                          border: "1px solid rgba(15,23,42,.12)",
                          background: "rgba(148,163,184,.18)",
                          cursor:
                            processing || idx === pages.length - 1
                              ? "not-allowed"
                              : "pointer",
                          fontWeight: 900,
                        }}
                        aria-label="Bajar"
                        title="Mover abajo"
                      >
                        ↓
                      </button>
                      <button
                        onClick={() => removePage(idx)}
                        disabled={processing}
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 12,
                          border: "1px solid rgba(239,68,68,.25)",
                          background: "rgba(239,68,68,.10)",
                          cursor: processing ? "not-allowed" : "pointer",
                          fontWeight: 900,
                          color: "#7f1d1d",
                        }}
                        aria-label="Eliminar"
                        title="Eliminar página"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  <div style={{ padding: 12, paddingTop: 0 }}>
                    <div
                      style={{
                        width: "100%",
                        aspectRatio: "16/10",
                        borderRadius: 14,
                        overflow: "hidden",
                        border: "1px solid rgba(15,23,42,.10)",
                        background: "rgba(2,6,23,.05)",
                      }}
                    >
                      <img
                        src={p.url}
                        alt={`Página ${pageNumber}`}
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "cover",
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ fontWeight: 950, fontSize: 15 }}>
              Aún no hay páginas
            </div>
            <div style={styles.helper}>
              Toca <b>“Subir foto 1 (Cámara)”</b> para empezar, o sube varias
              desde galería.
            </div>
          </div>
        </Card>
      )}
    </div>
  );

  const SearchScreen = (
    <Card>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div
              style={{
                fontSize: 18,
                fontWeight: 950,
                letterSpacing: "-0.02em",
              }}
            >
              Buscar UPC
            </div>
            <div style={styles.helper}>
              Escribe los últimos <b>3–6 dígitos</b> del UPC (o más) y te digo
              en qué página aparece.
            </div>
          </div>
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              justifyContent: "flex-end",
            }}
          >
            <div style={styles.pill}>Páginas: {pages.length}</div>
            <div style={styles.pill}>UPCs: {totalUPCsCount}</div>
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gap: 10,
            gridTemplateColumns: wide ? "1fr auto" : "1fr",
          }}
        >
          <input
            style={{ ...styles.input, fontSize: 18, letterSpacing: "0.02em" }}
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="Ej: 31199"
            value={query}
            onChange={(e) =>
              setQuery(e.target.value.replace(/[^\d]/g, "").slice(0, 13))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") doSearch();
            }}
          />
          <div style={{ display: "grid" }}>
            <Button
              variant="primary"
              onClick={doSearch}
              disabled={totalUPCsCount === 0}
            >
              Buscar
            </Button>
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gap: 10,
            gridTemplateColumns: wide ? "1fr 1fr" : "1fr",
          }}
        >
          <Button
            variant="secondary"
            onClick={() => setScreen("upload")}
            disabled={processing}
          >
            Volver a páginas
          </Button>

          <Button
            variant="danger"
            onClick={() =>
              showInfo(
                "Borrar sesión",
                "Esto borrará las páginas y UPCs de esta sesión (se limpia el cache de la app).",
                "Borrar",
                () => {
                  setModal((m) => ({ ...m, open: false }));
                  resetEverything();
                },
              )
            }
            disabled={processing}
          >
            Borrar todo
          </Button>
        </div>
      </div>
    </Card>
  );

  return (
    <div style={styles.app}>
      <div style={styles.shell}>
        {/* Topbar */}
        <div style={styles.topbar}>
          <div style={styles.brand}>
            <div style={styles.brandTitle}>UPC Finder</div>
            <div style={styles.brandSub}>
              {workspace?.displayName
                ? `Sesión: ${workspace.displayName} • ${workspace.id}`
                : "Sesión no iniciada"}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {screen !== "welcome" ? (
              <span style={styles.pill}>
                {screen === "upload" ? "Carga" : "Búsqueda"}
              </span>
            ) : null}
            {screen !== "welcome" ? (
              <button
                onClick={() =>
                  showInfo(
                    "Cerrar sesión",
                    "Esto borra la sesión actual (y el cache de la app).",
                    "Cerrar",
                    () => {
                      setModal((m) => ({ ...m, open: false }));
                      resetEverything();
                    },
                  )
                }
                style={{
                  border: "1px solid rgba(15,23,42,.10)",
                  background: "rgba(255,255,255,.55)",
                  borderRadius: 999,
                  padding: "10px 12px",
                  fontWeight: 850,
                  cursor: "pointer",
                  boxShadow: "0 12px 28px rgba(2,6,23,.08)",
                }}
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
              >
                Salir
              </button>
            ) : null}
          </div>
        </div>

        {/* Screen content */}
        {screen === "welcome" ? WelcomeScreen : null}
        {screen === "upload" ? UploadScreen : null}
        {screen === "search" ? SearchScreen : null}

        {/* Processing modal */}
        <Modal
          open={processing}
          title="Procesando páginas"
          primaryLabel="En proceso"
          onPrimary={() => {}}
          secondaryLabel={null}
          busy={true}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontWeight: 850 }}>
              {processingInfo.message || "Procesando…"}
            </div>
            <ProgressBar
              value01={
                processingInfo.total
                  ? processingInfo.current / processingInfo.total
                  : 0
              }
            />
            <div style={{ fontSize: 12.5, opacity: 0.75 }}>
              {processingInfo.total
                ? `${processingInfo.current} / ${processingInfo.total}`
                : ""}
            </div>
            <div style={{ fontSize: 12.5, opacity: 0.75, lineHeight: 1.35 }}>
              Mantén la app abierta. Esto tarda más o menos según tus fotos y tu
              conexión.
            </div>
          </div>
        </Modal>

        {/* Info modal */}
        <Modal
          open={modal.open}
          title={modal.title}
          primaryLabel={modal.primaryLabel}
          onPrimary={
            modal.onPrimary || (() => setModal((m) => ({ ...m, open: false })))
          }
        >
          <div style={{ whiteSpace: "pre-wrap" }}>{modal.body}</div>
        </Modal>

        {/* Search modal */}
        <Modal
          open={searchModal.open}
          title={searchModal.title}
          primaryLabel="OK"
          onPrimary={() => setSearchModal((s) => ({ ...s, open: false }))}
        >
          <div style={{ whiteSpace: "pre-wrap" }}>{searchModal.body}</div>
        </Modal>
      </div>
    </div>
  );
}
