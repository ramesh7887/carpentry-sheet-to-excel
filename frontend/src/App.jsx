import { useEffect, useRef, useState } from "react";
import { Upload, Plus, Trash2, FileSpreadsheet, Loader2 } from "lucide-react";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

const API_URL = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "" : "https://cste-7jlg.onrender.com")
).replace(/\/$/, "");

export default function App() {
  const [imagePreview, setImagePreview] = useState(null);
  const [pdfDocument, setPdfDocument] = useState(null);
  const [zoomTarget, setZoomTarget] = useState(null);
  const [showOriginalSheet, setShowOriginalSheet] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [projectName, setProjectName] = useState("Site Measurement Sheet");
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [authHeader, setAuthHeader] = useState("");
  const zoomCanvasRef = useRef(null);

  useEffect(() => {
    return () => {
      if (imagePreview) window.URL.revokeObjectURL(imagePreview);
    };
  }, [imagePreview]);

  useEffect(() => {
    if (selectedFile?.type !== "application/pdf") {
      return undefined;
    }

    let cancelled = false;
    let loadingTask;

    const loadPdf = async () => {
      try {
        const data = await selectedFile.arrayBuffer();
        if (cancelled) return;
        const pdfjs = await import("pdfjs-dist");
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;
        loadingTask = pdfjs.getDocument({ data });
        const document = await loadingTask.promise;
        if (cancelled) {
          await document.destroy();
          return;
        }
        setPdfDocument(document);
      } catch (err) {
        if (!cancelled) setError(`PDF preview failed: ${err.message}`);
      }
    };

    loadPdf();
    return () => {
      cancelled = true;
      if (loadingTask) loadingTask.destroy();
    };
  }, [selectedFile]);

  useEffect(() => {
    const canvas = zoomCanvasRef.current;
    const target = zoomTarget;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!target) {
      context?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const source = target.source;
    const sourceWidth =
      source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const sourceHeight =
      source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    const sourceRect = source.getBoundingClientRect();
    if (!sourceWidth || !sourceHeight || !sourceRect.width || !sourceRect.height) return;

    if (!context) return;

    const canvasRect = canvas.getBoundingClientRect();
    const pixelRatio = window.devicePixelRatio || 1;
    const canvasWidth = Math.max(1, Math.round(canvasRect.width * pixelRatio));
    const canvasHeight = Math.max(1, Math.round(canvasRect.height * pixelRatio));
    if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
    }

    const magnification = 5;
    const sampleWidth = (canvas.width * sourceWidth) / sourceRect.width / magnification;
    const sampleHeight = (canvas.height * sourceHeight) / sourceRect.height / magnification;
    const sampleLeft = target.x * sourceWidth - sampleWidth / 2;
    const sampleTop = target.y * sourceHeight - sampleHeight / 2;
    const sourceLeft = Math.max(0, sampleLeft);
    const sourceTop = Math.max(0, sampleTop);
    const sourceRight = Math.min(sourceWidth, sampleLeft + sampleWidth);
    const sourceBottom = Math.min(sourceHeight, sampleTop + sampleHeight);

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (sourceRight <= sourceLeft || sourceBottom <= sourceTop) return;

    const clippedWidth = sourceRight - sourceLeft;
    const clippedHeight = sourceBottom - sourceTop;
    context.drawImage(
      source,
      sourceLeft,
      sourceTop,
      clippedWidth,
      clippedHeight,
      ((sourceLeft - sampleLeft) / sampleWidth) * canvas.width,
      ((sourceTop - sampleTop) / sampleHeight) * canvas.height,
      (clippedWidth / sampleWidth) * canvas.width,
      (clippedHeight / sampleHeight) * canvas.height
    );
  }, [zoomTarget]);

  const handleZoomPointerMove = (event) => {
    const source = event.currentTarget;
    const bounds = source.getBoundingClientRect();
    setZoomTarget({
      source,
      x: (event.clientX - bounds.left) / bounds.width,
      y: (event.clientY - bounds.top) / bounds.height,
    });
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
      setError("Please select an image or PDF file.");
      e.target.value = "";
      return;
    }
    setSelectedFile(file);
    setImagePreview(URL.createObjectURL(file));
    setPdfDocument(null);
    setZoomTarget(null);
    setShowOriginalSheet(false);
    setError("");
  };

  const handleExtract = async () => {
    if (!selectedFile) return;
    setLoading(true);
    setError("");

    const formData = new FormData();
    formData.append("file", selectedFile);

    try {
      const res = await fetch(`${API_URL}/api/extract`, {
        method: "POST",
        headers: { Authorization: authHeader },
        body: formData,
      });
      if (!res.ok) {
        const responseBody = await res.json().catch(() => null);
        throw new Error(responseBody?.detail || "Failed to read handwritten sheet.");
      }
      const data = await res.json();
      if (data.project_name) setProjectName(data.project_name);
      setItems(
        (data.items || []).map((item) => ({
          ...item,
          finished_height: item.height,
          finished_width: item.width,
        }))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const updateItem = (index, field, value) => {
    const updated = [...items];
    updated[index][field] =
      ["qty", "width", "height"].includes(field)
        ? parseFloat(value) || 0
        : value;
    setItems(updated);
  };

  const addRow = () => {
    setItems([
      ...items,
      {
        room: "",
        item_name: "",
        grains: "",
        qty: 1,
        width: 0,
        height: 0,
        finished_height: 0,
        finished_width: 0,
        top_lam: "",
        bottom_lam: "",
        left_edge: "",
        right_edge: "",
        top_edge: "",
        bottom_edge: "",
        notes: "",
      },
    ]);
  };

  const removeRow = (index) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const handleExportExcel = async () => {
    setExporting(true);
    setError("");
    try {
      const res = await fetch(`${API_URL}/api/save-and-export`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
        },
        body: JSON.stringify({ project_name: projectName, items }),
      });
      if (!res.ok) {
        const responseBody = await res.json().catch(() => null);
        throw new Error(responseBody?.detail || "Excel generation failed.");
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${projectName.replace(/\s+/g, "_")}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  if (!authHeader) {
    return <LoginPage onAuthenticated={setAuthHeader} />;
  }

  return (
    <div style={{ maxWidth: "1200px", margin: "0 auto", padding: "24px", fontFamily: "system-ui, sans-serif" }}>
      <h1 style={{ fontSize: "24px", marginBottom: "4px" }}>MVM Interiors - Main List</h1>
      <p style={{ color: "#64748b", marginBottom: "20px" }}>
        Upload an image or multipage PDF of handwritten measurements, verify values, and export to .xlsx.
      </p>

      {/* Upload Section */}
      <div style={{ display: "flex", gap: "16px", alignItems: "center", marginBottom: "24px", flexWrap: "wrap" }}>
        <label style={btnSecondary}>
          <Upload size={18} />
          <span>Choose Sheet Image or PDF</span>
          <input type="file" accept="image/*,application/pdf" onChange={handleFileChange} style={{ display: "none" }} />
        </label>

        {imagePreview && (
          <button
            onClick={() => {
              setShowOriginalSheet((visible) => !visible);
              setZoomTarget(null);
            }}
            style={btnSecondary}
          >
            {showOriginalSheet ? "HIDE ORIGINAL SHEET (QA)" : "SHOW ORIGINAL SHEET (FOR QA)"}
          </button>
        )}

        <button
          onClick={handleExtract}
          disabled={!selectedFile || loading}
          style={{ ...btnPrimary, opacity: !selectedFile || loading ? 0.6 : 1 }}
        >
          {loading ? <Loader2 size={18} /> : null}
          <span>{loading ? "Reading Handwriting..." : "Extract Measurements"}</span>
        </button>
      </div>

      {error && (
        <div style={{ padding: "12px", background: "#fee2e2", color: "#991b1b", borderRadius: "6px", marginBottom: "16px" }}>
          {error}
        </div>
      )}

      {/* Original Sheet Preview + Editable Table */}
      <div>
        {imagePreview && showOriginalSheet && (
          <div style={{ display: "flex", alignItems: "stretch", gap: "16px", flexWrap: "wrap" }}>
            <div style={{ flex: "0 0 320px", maxWidth: "100%", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "8px", background: "#f8fafc", boxSizing: "border-box", display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: "12px", fontWeight: 600, marginBottom: "8px", color: "#475569" }}>
                ORIGINAL SHEET (FOR QA)
              </div>
              {selectedFile?.type === "application/pdf" ? (
                <div style={{ height: "480px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "12px" }}>
                  {pdfDocument ? (
                    Array.from({ length: pdfDocument.numPages }, (_, index) => (
                      <PdfPagePreview
                        key={index + 1}
                        pdfDocument={pdfDocument}
                        pageNumber={index + 1}
                        onPointerMove={handleZoomPointerMove}
                        onPointerLeave={() => setZoomTarget(null)}
                        onError={setError}
                      />
                    ))
                  ) : (
                    <div style={{ color: "#64748b", fontSize: "12px" }}>Loading PDF preview...</div>
                  )}
                </div>
              ) : (
                <img
                  src={imagePreview}
                  alt="Handwritten sheet"
                  onPointerMove={handleZoomPointerMove}
                  onPointerLeave={() => setZoomTarget(null)}
                  style={{ display: "block", width: "100%", borderRadius: "4px" }}
                />
              )}
            </div>

            <div style={{ flex: "1 1 320px", minWidth: 0, maxWidth: "100%", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "8px", background: "#f8fafc", boxSizing: "border-box", display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: "12px", fontWeight: 600, marginBottom: "8px", color: "#475569" }}>
                ZOOM PREVIEW
              </div>
              <canvas
                ref={zoomCanvasRef}
                width="608"
                height="912"
                aria-label="Zoomed original sheet area"
                style={{ display: "block", width: "100%", height: 0, flex: "1 1 0px", minHeight: 0, background: "white", borderRadius: "4px" }}
              />
              <div style={{ height: "16px", marginTop: "8px", color: "#64748b", fontSize: "12px", textAlign: "center" }}>
                {!zoomTarget ? "Hover over the sheet to inspect details." : ""}
              </div>
            </div>
          </div>
        )}

        <div style={{ marginTop: imagePreview && showOriginalSheet ? "24px" : 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", gap: "12px" }}>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Project / Client Name"
              style={{ padding: "8px 12px", border: "1px solid #cbd5e1", borderRadius: "6px", fontWeight: 600, width: "280px" }}
            />

            <div style={{ display: "flex", gap: "10px" }}>
              <button onClick={addRow} style={btnSecondary}>
                <Plus size={16} /> Add Row
              </button>
              <button
                onClick={handleExportExcel}
                disabled={items.length === 0 || exporting}
                style={{ ...btnSuccess, opacity: items.length === 0 ? 0.5 : 1 }}
              >
                <FileSpreadsheet size={16} />
                <span>{exporting ? "Exporting..." : "Save & Download Excel"}</span>
              </button>
            </div>
          </div>

          <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
              <thead>
                <tr style={{ background: "#707070", color: "white", textAlign: "left" }}>
                  <th style={thStyle}>CABINET</th>
                  <th style={thStyle}>THICKNESS</th>
                  <th style={thStyle}>S.NO</th>
                  <th style={thStyle}>CUT SIZE(HEIGHT)</th>
                  <th style={thStyle}>CUT SIZE(WIDTH)</th>
                  <th style={thStyle}>QTY</th>
                  <th style={thStyle}>TOP LAM</th>
                  <th style={thStyle}>BOTTOM LAM</th>
                  <th style={thStyle}>LEFT EDGE</th>
                  <th style={thStyle}>RIGHT EDGE</th>
                  <th style={thStyle}>TOP EDGE</th>
                  <th style={thStyle}>BOTTOM EDGE</th>
                  <th style={thStyle}>REMARKS</th>
                  <th style={thStyle}>GRAINS</th>
                  <th style={thStyle}>FINISHED SIZE(HEIGHT)</th>
                  <th style={thStyle}>FINISHED SIZE (WIDTH)</th>
                  <th style={thStyle}></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan="17" style={{ padding: "24px", textAlign: "center", color: "#94a3b8" }}>
                      No rows yet. Upload an image and click "Extract Measurements" or add rows manually.
                    </td>
                  </tr>
                ) : (
                  items.map((row, idx) => (
                    <tr key={idx} style={{ borderBottom: "1px solid #e2e8f0" }}>
                      <td style={tdStyle}><input style={inputStyle} value={row.room} onChange={(e) => updateItem(idx, "room", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.item_name} onChange={(e) => updateItem(idx, "item_name", e.target.value)} /></td>
                      <td style={tdStyle}>{idx + 1}</td>
                      <td style={tdStyle}><input style={{ ...inputStyle, width: "75px" }} type="number" step="0.01" value={row.height} onChange={(e) => updateItem(idx, "height", e.target.value)} /></td>
                      <td style={tdStyle}><input style={{ ...inputStyle, width: "75px" }} type="number" step="0.01" value={row.width} onChange={(e) => updateItem(idx, "width", e.target.value)} /></td>
                      <td style={tdStyle}><input style={{ ...inputStyle, width: "55px" }} type="number" value={row.qty} onChange={(e) => updateItem(idx, "qty", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.top_lam} onChange={(e) => updateItem(idx, "top_lam", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.bottom_lam} onChange={(e) => updateItem(idx, "bottom_lam", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.left_edge} onChange={(e) => updateItem(idx, "left_edge", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.right_edge} onChange={(e) => updateItem(idx, "right_edge", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.top_edge} onChange={(e) => updateItem(idx, "top_edge", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.bottom_edge} onChange={(e) => updateItem(idx, "bottom_edge", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.notes} onChange={(e) => updateItem(idx, "notes", e.target.value)} /></td>
                      <td style={tdStyle}><input style={inputStyle} value={row.grains || ""} onChange={(e) => updateItem(idx, "grains", e.target.value)} /></td>
                      <td style={tdStyle}>{row.finished_height ?? row.height}</td>
                      <td style={tdStyle}>{row.finished_width ?? row.width}</td>
                      <td style={tdStyle}>
                        <button onClick={() => removeRow(idx)} style={{ background: "none", border: "none", color: "#ef4444", cursor: "pointer" }}>
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function LoginPage({ onAuthenticated }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    const authorization = `Basic ${window.btoa(`${username}:${password}`)}`;

    try {
      const response = await fetch(`${API_URL}/api/auth/login`, {
        method: "POST",
        headers: { Authorization: authorization },
      });
      if (!response.ok) {
        const responseBody = await response.json().catch(() => null);
        throw new Error(responseBody?.detail || "Login failed.");
      }
      onAuthenticated(authorization);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "24px", background: "#f8fafc", fontFamily: "system-ui, sans-serif" }}>
      <form onSubmit={handleSubmit} style={{ width: "100%", maxWidth: "360px", padding: "28px", background: "white", border: "1px solid #e2e8f0", borderRadius: "10px", boxShadow: "0 10px 25px rgba(15, 23, 42, 0.08)" }}>
        <h1 style={{ margin: "0 0 8px", fontSize: "22px" }}>Sign in</h1>
        <p style={{ margin: "0 0 20px", color: "#64748b", fontSize: "14px" }}>Sign in to use the carpentry measurement app.</p>
        <label style={{ display: "block", marginBottom: "12px", fontSize: "14px", fontWeight: 600 }}>
          User Name
          <input autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} style={{ ...inputStyle, marginTop: "6px" }} />
        </label>
        <label style={{ display: "block", marginBottom: "16px", fontSize: "14px", fontWeight: 600 }}>
          Password
          <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} style={{ ...inputStyle, marginTop: "6px" }} />
        </label>
        {error && <div role="alert" style={{ marginBottom: "14px", color: "#991b1b", fontSize: "14px" }}>{error}</div>}
        <button type="submit" disabled={loading} style={{ ...btnPrimary, width: "100%", justifyContent: "center", opacity: loading ? 0.7 : 1 }}>
          {loading ? "Signing in..." : "Sign in"}
        </button>
      </form>
    </main>
  );
}

function PdfPagePreview({ pdfDocument, pageNumber, onPointerMove, onPointerLeave, onError }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask;

    const renderPage = async () => {
      try {
        const page = await pdfDocument.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(1.5, 900 / baseViewport.width),
        });
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context) return;

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        renderTask = page.render({ canvasContext: context, viewport });
        await renderTask.promise;
      } catch (err) {
        if (!cancelled && err.name !== "RenderingCancelledException") {
          onError(`PDF page preview failed: ${err.message}`);
        }
      }
    };

    renderPage();
    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [onError, pageNumber, pdfDocument]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={`PDF page ${pageNumber}`}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      style={{ display: "block", width: "100%", height: "auto", background: "white" }}
    />
  );
}

const thStyle = { padding: "10px 8px", fontWeight: 600 };
const tdStyle = { padding: "6px 8px" };
const inputStyle = { width: "100%", padding: "6px", border: "1px solid #cbd5e1", borderRadius: "4px", boxSizing: "border-box" };
const btnPrimary = { display: "inline-flex", alignItems: "center", gap: "8px", background: "#2563eb", color: "white", border: "none", padding: "10px 16px", borderRadius: "6px", cursor: "pointer", fontWeight: 600 };
const btnSecondary = { display: "inline-flex", alignItems: "center", gap: "8px", background: "#f1f5f9", color: "#0f172a", border: "1px solid #cbd5e1", padding: "10px 16px", borderRadius: "6px", cursor: "pointer", fontWeight: 500 };
const btnSuccess = { display: "inline-flex", alignItems: "center", gap: "8px", background: "#16a34a", color: "white", border: "none", padding: "10px 16px", borderRadius: "6px", cursor: "pointer", fontWeight: 600 };