"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  PRODUCTION_FILE_ACCEPT,
  buildDeliveryShareMessage,
  createAdminProduction,
  deleteAdminProduction,
  deleteAdminProductionFile,
  detectProductionFileKind,
  formatFileSize,
  generateRandomPin,
  listAdminProductions,
  productionKindLabel,
  resolveProductionMediaUrl,
  uploadProductionFileWithProgress,
  type AdminProduction,
  type FileUploadStage,
  type ProductionFile,
  type ProductionFileKind,
} from "@/lib/productions";
import styles from "@/styles/productions.module.css";

type QueuedUploadItem = {
  localId: string;
  file: File;
  kind: ProductionFileKind;
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  stage: FileUploadStage;
  error?: string;
};

type ShareModalState = {
  reference: string;
  pin: string;
};

type InlineUploadState = {
  productionId: string;
  currentIndex: number;
  totalFiles: number;
  currentFileName: string;
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  stage: FileUploadStage;
};

function formatDate(iso: string): string {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("es-CO", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

async function requestWakeLock(): Promise<{ release: () => Promise<void> } | null> {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock?.request) return null;
    return await nav.wakeLock.request("screen");
  } catch {
    return null;
  }
}

export function ProductionsManager() {
  const [productions, setProductions] = useState<AdminProduction[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Formulario nueva producción
  const [reference, setReference] = useState("");
  const [pin, setPin] = useState(() => generateRandomPin());
  const [description, setDescription] = useState("");
  const [queue, setQueue] = useState<QueuedUploadItem[]>([]);
  const [draftProduction, setDraftProduction] = useState<AdminProduction | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formInfo, setFormInfo] = useState<string | null>(null);

  // Estado UI de colecciones existentes
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletingFileKey, setDeletingFileKey] = useState<string | null>(null);
  const [inlineUpload, setInlineUpload] = useState<InlineUploadState | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineInfo, setInlineInfo] = useState<string | null>(null);

  // Modales
  const [shareModal, setShareModal] = useState<ShareModalState | null>(null);
  const [copied, setCopied] = useState(false);
  const [lightboxFile, setLightboxFile] = useState<ProductionFile | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const queueRef = useRef<QueuedUploadItem[]>([]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const refreshProductions = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const items = await listAdminProductions();
      setProductions(items);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "No se pudieron cargar las producciones");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshProductions();
  }, [refreshProductions]);

  function addFilesToQueue(fileList: FileList | File[]) {
    setFormError(null);
    setFormInfo(null);
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const valid: QueuedUploadItem[] = [];
    const rejected: string[] = [];
    const duplicates: string[] = [];
    const existingKeys = new Set(
      queueRef.current.map((item) => `${item.file.name}::${item.file.size}::${item.file.lastModified}`),
    );

    for (const file of incoming) {
      const kind = detectProductionFileKind(file);
      if (!kind) {
        rejected.push(file.name || "archivo sin nombre");
        continue;
      }
      if (!file.size || file.size <= 0) {
        rejected.push(`${file.name || "archivo"} (vacío)`);
        continue;
      }
      const key = `${file.name}::${file.size}::${file.lastModified}`;
      if (existingKeys.has(key)) {
        duplicates.push(file.name || "archivo");
        continue;
      }
      existingKeys.add(key);
      valid.push({
        localId: `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        file,
        kind,
        uploadedBytes: 0,
        totalBytes: file.size,
        percent: 0,
        stage: "queued",
      });
    }

    const notes: string[] = [];
    if (rejected.length > 0) {
      notes.push(`Se omitieron ${rejected.length} archivo(s) incompatibles o vacíos.`);
    }
    if (duplicates.length > 0) {
      notes.push(`${duplicates.length} ya estaban en la cola y se omitieron.`);
    }
    if (valid.length >= 15) {
      notes.push(
        `Seleccionaste ${valid.length} archivos. Puedes subirlos todos ahora; si alguno falla, el resto continúa y podrás reintentar solo los pendientes.`,
      );
    }
    if (notes.length > 0) {
      setFormInfo(notes.join(" "));
    }

    if (valid.length > 0) {
      setQueue((prev) => [...prev, ...valid]);
    }
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (submitting) return;
    if (event.dataTransfer.files?.length) {
      addFilesToQueue(event.dataTransfer.files);
    }
  }

  function removeQueuedItem(localId: string) {
    if (submitting) return;
    setQueue((prev) => prev.filter((item) => item.localId !== localId));
  }

  function clearFinishedFromQueue() {
    setQueue((prev) => prev.filter((item) => item.stage !== "done"));
  }

  function resetDraftForm() {
    setDraftProduction(null);
    setReference("");
    setDescription("");
    setPin(generateRandomPin());
    setQueue([]);
    setFormError(null);
    setFormInfo(null);
  }

  async function uploadPendingQueueItems(production: AdminProduction): Promise<{
    production: AdminProduction;
    successCount: number;
    failCount: number;
  }> {
    let latestProduction = production;
    let successCount = 0;
    let failCount = 0;

    const pending = queueRef.current.filter((item) => item.stage === "queued" || item.stage === "error");
    for (const item of pending) {
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId
            ? { ...q, stage: "uploading", error: undefined, uploadedBytes: 0, percent: 0 }
            : q,
        ),
      );

      try {
        const result = await uploadProductionFileWithProgress(production.id, item.file, (progress) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === item.localId
                ? {
                    ...q,
                    uploadedBytes: progress.uploadedBytes,
                    totalBytes: progress.totalBytes,
                    percent: progress.percent,
                    stage: progress.stage,
                    error: undefined,
                  }
                : q,
            ),
          );
        });
        latestProduction = result.production;
        successCount += 1;
        setProductions((prev) => prev.map((p) => (p.id === latestProduction.id ? latestProduction : p)));
        setDraftProduction(latestProduction);
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? { ...q, stage: "done", percent: 100, uploadedBytes: q.totalBytes, error: undefined }
              : q,
          ),
        );
      } catch (uploadErr) {
        failCount += 1;
        const msg = uploadErr instanceof Error ? uploadErr.message : "Error al subir el archivo";
        setQueue((prev) =>
          prev.map((q) => (q.localId === item.localId ? { ...q, stage: "error", error: msg } : q)),
        );
      }
    }

    return { production: latestProduction, successCount, failCount };
  }

  async function handleCreateAndUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFormInfo(null);

    const trimmedRef = reference.trim();
    const cleanPin = pin.replace(/\D/g, "").slice(0, 4);
    const pendingCount = queue.filter((item) => item.stage === "queued" || item.stage === "error").length;

    if (!draftProduction) {
      if (!trimmedRef) {
        setFormError("Ingresa una referencia para identificar la producción.");
        return;
      }
      if (cleanPin.length !== 4) {
        setFormError("El PIN de acceso debe tener exactamente 4 dígitos.");
        return;
      }
    }
    if (pendingCount === 0) {
      setFormError("Selecciona al menos una foto o video pendiente para subir.");
      return;
    }

    setSubmitting(true);
    const wakeLock = await requestWakeLock();

    try {
      let production = draftProduction;
      if (!production) {
        production = await createAdminProduction({
          reference: trimmedRef,
          pin: cleanPin,
          description: description.trim(),
        });
        setDraftProduction(production);
        setProductions((prev) => [production!, ...prev.filter((p) => p.id !== production!.id)]);
      }

      const result = await uploadPendingQueueItems(production);
      setExpandedIds((prev) => ({ ...prev, [result.production.id]: true }));

      if (result.failCount === 0) {
        setCopied(false);
        setShareModal({ reference: result.production.reference, pin: result.production.pin });
        setFormInfo(
          `Se subieron ${result.successCount} archivo(s) correctamente. Ya puedes copiar el mensaje de entrega.`,
        );
        resetDraftForm();
      } else {
        clearFinishedFromQueue();
        setFormError(
          `Se subieron ${result.successCount} archivo(s) y quedaron ${result.failCount} pendientes. Usa “Reintentar pendientes” para completarlos sin perder los que ya quedaron en el servidor.`,
        );
        setFormInfo(
          `La producción "${result.production.reference}" ya está creada (PIN ${result.production.pin}). Puedes seguir agregando clips o reintentar solo los que fallaron.`,
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No se pudo completar la creación de la producción.");
    } finally {
      setSubmitting(false);
      if (wakeLock) {
        try {
          await wakeLock.release();
        } catch {
          // ignore
        }
      }
    }
  }

  async function handleRetryFailed() {
    if (!draftProduction || submitting) return;
    const pendingCount = queue.filter((item) => item.stage === "queued" || item.stage === "error").length;
    if (pendingCount === 0) {
      setFormInfo("No hay archivos pendientes por reintentar.");
      return;
    }

    setFormError(null);
    setFormInfo(null);
    setSubmitting(true);
    const wakeLock = await requestWakeLock();

    try {
      const result = await uploadPendingQueueItems(draftProduction);
      setExpandedIds((prev) => ({ ...prev, [result.production.id]: true }));

      if (result.failCount === 0) {
        setCopied(false);
        setShareModal({ reference: result.production.reference, pin: result.production.pin });
        setFormInfo(`Se completaron los ${result.successCount} archivo(s) pendientes.`);
        resetDraftForm();
      } else {
        clearFinishedFromQueue();
        setFormError(
          `Quedaron ${result.failCount} archivo(s) pendientes. Reintenta de nuevo o súbelos en grupos más pequeños.`,
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "No se pudieron reintentar los archivos pendientes.");
    } finally {
      setSubmitting(false);
      if (wakeLock) {
        try {
          await wakeLock.release();
        } catch {
          // ignore
        }
      }
    }
  }

  async function handleAddMoreFiles(productionId: string, fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setInlineError(null);
    setInlineInfo(null);

    const files = Array.from(fileList).filter((f) => {
      const kind = detectProductionFileKind(f);
      return kind !== null && f.size > 0;
    });
    if (files.length === 0) {
      setInlineError("Solo se permiten fotos, videos o ZIP compatibles con tamaño válido.");
      return;
    }

    const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
    let completedBytes = 0;
    let successCount = 0;
    let failCount = 0;
    const failedNames: string[] = [];
    const wakeLock = await requestWakeLock();

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const result = await uploadProductionFileWithProgress(productionId, file, (progress) => {
            const currentUploaded = completedBytes + progress.uploadedBytes;
            const overallPct = totalBytes > 0 ? Math.min(100, Math.round((currentUploaded / totalBytes) * 100)) : 100;
            setInlineUpload({
              productionId,
              currentIndex: i + 1,
              totalFiles: files.length,
              currentFileName: file.name,
              uploadedBytes: currentUploaded,
              totalBytes,
              percent: overallPct,
              stage: progress.stage,
            });
          });
          completedBytes += file.size;
          successCount += 1;
          setProductions((prev) => prev.map((p) => (p.id === productionId ? result.production : p)));
        } catch (err) {
          failCount += 1;
          failedNames.push(file.name || `archivo ${i + 1}`);
          // Avanzamos el progreso global para no quedarnos trabados en el archivo fallido.
          completedBytes += file.size;
          setInlineUpload({
            productionId,
            currentIndex: i + 1,
            totalFiles: files.length,
            currentFileName: file.name,
            uploadedBytes: completedBytes,
            totalBytes,
            percent: totalBytes > 0 ? Math.min(100, Math.round((completedBytes / totalBytes) * 100)) : 100,
            stage: "error",
          });
          void err;
        }
      }

      setExpandedIds((prev) => ({ ...prev, [productionId]: true }));
      if (failCount === 0) {
        setInlineInfo(`Se agregaron ${successCount} archivo(s) correctamente.`);
      } else {
        setInlineError(
          `Se agregaron ${successCount} archivo(s) y fallaron ${failCount}: ${failedNames.slice(0, 5).join(", ")}${
            failedNames.length > 5 ? "…" : ""
          }. Vuelve a usar “Agregar archivos” solo con los que faltan.`,
        );
      }
    } finally {
      setInlineUpload(null);
      if (wakeLock) {
        try {
          await wakeLock.release();
        } catch {
          // ignore
        }
      }
    }
  }

  async function handleDeleteProduction(prod: AdminProduction) {
    const confirmed = window.confirm(
      `¿Eliminar completamente la producción "${prod.reference}"?\n\nEsto borrará el registro y eliminará todos sus archivos originales y miniaturas del servidor.`,
    );
    if (!confirmed) return;

    setDeletingId(prod.id);
    setInlineError(null);
    try {
      await deleteAdminProduction(prod.id);
      setProductions((prev) => prev.filter((p) => p.id !== prod.id));
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : "No se pudo eliminar la producción");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleDeleteSingleFile(prod: AdminProduction, file: ProductionFile) {
    const confirmed = window.confirm(`¿Eliminar el archivo "${file.originalName}" del servidor?`);
    if (!confirmed) return;

    const key = `${prod.id}:${file.id}`;
    setDeletingFileKey(key);
    setInlineError(null);
    try {
      await deleteAdminProductionFile(prod.id, file.id);
      setProductions((prev) =>
        prev.map((p) =>
          p.id === prod.id ? { ...p, files: p.files.filter((f) => f.id !== file.id) } : p,
        ),
      );
    } catch (err) {
      setInlineError(err instanceof Error ? err.message : "No se pudo eliminar el archivo");
    } finally {
      setDeletingFileKey(null);
    }
  }

  async function handleCopyShareMessage() {
    if (!shareModal) return;
    const text = buildDeliveryShareMessage(shareModal.reference, shareModal.pin);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    }
  }

  const totalQueueBytes = queue.reduce((sum, item) => sum + item.totalBytes, 0);
  const uploadedQueueBytes = queue.reduce((sum, item) => {
    if (item.stage === "done") return sum + item.totalBytes;
    return sum + item.uploadedBytes;
  }, 0);
  const overallQueuePercent =
    totalQueueBytes > 0 ? Math.min(100, Math.round((uploadedQueueBytes / totalQueueBytes) * 100)) : 0;
  const doneCount = queue.filter((q) => q.stage === "done").length;
  const errorCount = queue.filter((q) => q.stage === "error").length;
  const pendingCount = queue.filter((q) => q.stage === "queued" || q.stage === "error").length;
  const activeItem = queue.find((q) => q.stage === "uploading" || q.stage === "processing");
  const processedCount = queue.filter((q) => q.stage === "done" || q.stage === "error").length;

  return (
    <div className={styles.wrap}>
      {/* Crear nueva producción */}
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>
              {draftProduction ? `Completar producción: ${draftProduction.reference}` : "Nueva producción para entrega"}
            </h2>
            <p className={styles.sectionSubtitle}>
              Los archivos se suben directamente al servidor conservando su tamaño y calidad original. Si un clip falla,
              el resto continúa y puedes reintentar solo los pendientes. En celular conviene ir en grupos de 8 a 12
              clips.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateAndUpload}>
          <div className={styles.formGrid}>
            <label className={styles.field}>
              <span className={styles.label}>Referencia *</span>
              <input
                className={styles.input}
                type="text"
                value={draftProduction ? draftProduction.reference : reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Ej. BODA-SOFIA-2026"
                disabled={submitting || Boolean(draftProduction)}
                required={!draftProduction}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.label}>PIN de acceso (4 dígitos) *</span>
              <div className={styles.pinRow}>
                <input
                  className={`${styles.input} ${styles.pinInput}`}
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={draftProduction ? draftProduction.pin : pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  disabled={submitting || Boolean(draftProduction)}
                  required={!draftProduction}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={submitting || Boolean(draftProduction)}
                  onClick={() => setPin(generateRandomPin())}
                >
                  Nuevo PIN
                </button>
              </div>
            </label>

            <label className={`${styles.field} ${styles.fieldFull}`}>
              <span className={styles.label}>Descripción o anotación para el cliente (opcional)</span>
              <textarea
                className={styles.textarea}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ej. Material editado en máxima resolución. Recuerda descargarlo en un computador o celular con espacio disponible."
                disabled={submitting || Boolean(draftProduction)}
              />
            </label>
          </div>

          <label
            className={`${styles.dropzone} ${isDragging ? styles.dropzoneActive : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!submitting) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <p className={styles.dropzoneTitle}>
              {draftProduction
                ? "Toca para agregar más clips a esta producción"
                : "Toca aquí para elegir fotos y videos desde tu celular o computador"}
            </p>
            <p className={styles.dropzoneHint}>
              Fotos, videos o ZIP · HEIC, JPG, PNG, MOV, MP4 y .zip · Sin miniatura en ZIP · Si vas a subir muchos, hazlo
              por lotes
            </p>
            <input
              ref={fileInputRef}
              className={styles.dropzoneInput}
              type="file"
              accept={PRODUCTION_FILE_ACCEPT}
              multiple
              disabled={submitting}
              onChange={(e) => {
                if (e.target.files) {
                  addFilesToQueue(e.target.files);
                }
                e.target.value = "";
              }}
            />
          </label>

          {queue.length > 0 ? (
            <div className={styles.queueBox}>
              <div className={styles.queueSummary}>
                <span>
                  {queue.length} en cola · {doneCount} listos · {errorCount} con error · {formatFileSize(totalQueueBytes)}
                </span>
                {!submitting ? (
                  <button
                    type="button"
                    className={styles.smallRemoveBtn}
                    onClick={() => {
                      setQueue([]);
                      if (!draftProduction) {
                        setFormInfo(null);
                        setFormError(null);
                      }
                    }}
                  >
                    Limpiar lista
                  </button>
                ) : null}
              </div>

              {submitting || doneCount > 0 || errorCount > 0 ? (
                <div className={styles.overallProgressCard} aria-live="polite">
                  <div className={styles.progressTop}>
                    <span>
                      {activeItem?.stage === "processing"
                        ? `Generando vista previa de ${activeItem.file.name}…`
                        : submitting
                          ? `Subiendo archivo ${Math.min(processedCount + 1, queue.length)} de ${queue.length}`
                          : `${doneCount} listos · ${pendingCount} pendientes`}
                    </span>
                    <span className={styles.progressPercent}>{overallQueuePercent}%</span>
                  </div>
                  <div className={styles.progressTrack}>
                    <div className={styles.progressFill} style={{ width: `${overallQueuePercent}%` }} />
                  </div>
                  <div className={styles.progressSub}>
                    <span>
                      {formatFileSize(uploadedQueueBytes)} de {formatFileSize(totalQueueBytes)}
                    </span>
                    {activeItem ? <span>{activeItem.file.name}</span> : null}
                  </div>
                </div>
              ) : null}

              <div className={styles.queueList}>
                {queue.map((item) => (
                  <div key={item.localId} className={styles.queueItem}>
                    <div className={styles.queueItemRow}>
                      <div className={styles.queueMeta}>
                        <span
                          className={`${styles.kindBadge} ${
                            item.kind === "zip"
                              ? styles.kindZip
                              : item.kind === "video"
                                ? styles.kindVideo
                                : styles.kindImage
                          }`}
                        >
                          {productionKindLabel(item.kind)}
                        </span>
                        <span className={styles.fileName} title={item.file.name}>
                          {item.file.name}
                        </span>
                        <span className={styles.fileSize}>{formatFileSize(item.totalBytes)}</span>
                      </div>

                      <div className={styles.queueRight}>
                        {item.stage === "queued" ? (
                          <button
                            type="button"
                            className={styles.smallRemoveBtn}
                            disabled={submitting}
                            onClick={() => removeQueuedItem(item.localId)}
                          >
                            Quitar
                          </button>
                        ) : item.stage === "uploading" ? (
                          <span className={styles.stageText}>{item.percent}%</span>
                        ) : item.stage === "processing" ? (
                          <span className={styles.stageText}>Generando miniatura…</span>
                        ) : item.stage === "done" ? (
                          <span className={`${styles.stageText} ${styles.stageDone}`}>Listo (100%)</span>
                        ) : (
                          <span className={`${styles.stageText} ${styles.stageError}`}>Error</span>
                        )}
                      </div>
                    </div>

                    {item.stage === "error" && item.error ? (
                      <p className={styles.queueItemError}>{item.error}</p>
                    ) : null}

                    {item.stage !== "queued" ? (
                      <div className={styles.miniTrack}>
                        <div
                          className={`${styles.miniFill} ${item.stage === "done" ? styles.miniFillDone : ""} ${
                            item.stage === "error" ? styles.miniFillError : ""
                          }`}
                          style={{
                            width: `${item.stage === "done" ? 100 : item.stage === "error" ? Math.max(item.percent, 8) : item.percent}%`,
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {formInfo ? <div className={styles.infoBanner}>{formInfo}</div> : null}
          {formError ? <div className={styles.errorBanner}>{formError}</div> : null}

          <div className={styles.formFooter}>
            <span className={styles.sectionSubtitle}>
              {draftProduction
                ? `Producción activa: ${draftProduction.reference} · PIN ${draftProduction.pin}`
                : (
                  <>
                    El cliente accederá desde <strong>elgenio.co/entregas</strong> con la referencia y el PIN.
                  </>
                )}
            </span>
            <div className={styles.formFooterActions}>
              {draftProduction ? (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={submitting}
                  onClick={() => {
                    setCopied(false);
                    setShareModal({ reference: draftProduction.reference, pin: draftProduction.pin });
                  }}
                >
                  Mensaje de entrega
                </button>
              ) : null}
              {draftProduction && pendingCount > 0 ? (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={submitting}
                  onClick={handleRetryFailed}
                >
                  Reintentar pendientes ({pendingCount})
                </button>
              ) : null}
              {draftProduction ? (
                <button type="button" className={styles.secondaryBtn} disabled={submitting} onClick={resetDraftForm}>
                  Empezar otra producción
                </button>
              ) : null}
              <button type="submit" className={styles.primaryBtn} disabled={submitting || pendingCount === 0}>
                {submitting
                  ? `Subiendo… ${overallQueuePercent}%`
                  : draftProduction
                    ? `Subir pendientes (${pendingCount})`
                    : "Crear producción y subir archivos"}
              </button>
            </div>
          </div>
        </form>
      </section>

      {/* Colecciones existentes */}
      <section className={styles.card}>
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle}>Colecciones creadas ({productions.length})</h2>
            <p className={styles.sectionSubtitle}>
              Previsualiza las entregas, descarga archivos originales, copia el mensaje para el cliente o elimina
              colecciones completas del servidor.
            </p>
          </div>
          <button type="button" className={styles.secondaryBtn} onClick={refreshProductions} disabled={loading}>
            Actualizar lista
          </button>
        </div>

        {inlineInfo ? <div className={styles.infoBanner}>{inlineInfo}</div> : null}
        {inlineError ? <div className={styles.errorBanner}>{inlineError}</div> : null}
        {loadError ? <div className={styles.errorBanner}>{loadError}</div> : null}

        {loading ? (
          <div className={styles.emptyState}>Cargando producciones…</div>
        ) : productions.length === 0 ? (
          <div className={styles.emptyState}>Aún hay espacio disponible para tu primera producción.</div>
        ) : (
          <div className={styles.listStack}>
            {productions.map((prod) => {
              const photoCount = prod.files.filter((f) => f.kind === "image").length;
              const videoCount = prod.files.filter((f) => f.kind === "video").length;
              const zipCount = prod.files.filter((f) => f.kind === "zip").length;
              const totalSize = prod.files.reduce((sum, f) => sum + (f.size || 0), 0);
              const isExpanded = Boolean(expandedIds[prod.id]);
              const isUploadingHere = inlineUpload?.productionId === prod.id;

              return (
                <article key={prod.id} className={styles.prodCard}>
                  <div className={styles.prodHeader}>
                    <div className={styles.prodInfo}>
                      <div className={styles.prodTitleRow}>
                        <h3 className={styles.prodRef}>{prod.reference}</h3>
                        <span className={styles.pinChip}>PIN: {prod.pin}</span>
                      </div>
                      <p className={styles.prodMeta}>
                        {photoCount} {photoCount === 1 ? "foto" : "fotos"} · {videoCount}{" "}
                        {videoCount === 1 ? "video" : "videos"}
                        {zipCount > 0
                          ? ` · ${zipCount} ${zipCount === 1 ? "ZIP" : "ZIP"}`
                          : ""}{" "}
                        · {formatFileSize(totalSize)} · {formatDate(prod.createdAt)}
                      </p>
                      {prod.description ? <p className={styles.prodDesc}>{prod.description}</p> : null}
                    </div>

                    <div className={styles.prodActions}>
                      <button
                        type="button"
                        className={`${styles.actionBtn} ${styles.actionBtnAccent}`}
                        onClick={() => {
                          setCopied(false);
                          setShareModal({ reference: prod.reference, pin: prod.pin });
                        }}
                      >
                        Mensaje de entrega
                      </button>
                      <label
                        className={styles.actionBtn}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          opacity: Boolean(inlineUpload) || submitting ? 0.55 : 1,
                          pointerEvents: Boolean(inlineUpload) || submitting ? "none" : "auto",
                          cursor: Boolean(inlineUpload) || submitting ? "not-allowed" : "pointer",
                        }}
                      >
                        Agregar archivos
                        <input
                          className={styles.hiddenInput}
                          type="file"
                          accept={PRODUCTION_FILE_ACCEPT}
                          multiple
                          disabled={Boolean(inlineUpload) || submitting}
                          onChange={(e) => {
                            handleAddMoreFiles(prod.id, e.target.files);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className={styles.actionBtn}
                        onClick={() =>
                          setExpandedIds((prev) => ({
                            ...prev,
                            [prod.id]: !prev[prod.id],
                          }))
                        }
                      >
                        {isExpanded ? "Ocultar archivos" : `Ver archivos (${prod.files.length})`}
                      </button>
                      <button
                        type="button"
                        className={styles.deleteBtn}
                        disabled={deletingId === prod.id || isUploadingHere}
                        onClick={() => handleDeleteProduction(prod)}
                      >
                        {deletingId === prod.id ? "Eliminando…" : "Eliminar"}
                      </button>
                    </div>
                  </div>

                  {isUploadingHere && inlineUpload ? (
                    <div className={styles.inlineUploadBar}>
                      <div className={styles.overallProgressCard} aria-live="polite">
                        <div className={styles.progressTop}>
                          <span>
                            {inlineUpload.stage === "processing"
                              ? `Generando vista previa de ${inlineUpload.currentFileName}…`
                              : `Subiendo archivo ${inlineUpload.currentIndex} de ${inlineUpload.totalFiles}`}
                          </span>
                          <span className={styles.progressPercent}>{inlineUpload.percent}%</span>
                        </div>
                        <div className={styles.progressTrack}>
                          <div className={styles.progressFill} style={{ width: `${inlineUpload.percent}%` }} />
                        </div>
                        <div className={styles.progressSub}>
                          <span>
                            {formatFileSize(inlineUpload.uploadedBytes)} de {formatFileSize(inlineUpload.totalBytes)}
                          </span>
                          <span>{inlineUpload.currentFileName}</span>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {isExpanded ? (
                    <div className={styles.filesPanel}>
                      {prod.files.length === 0 ? (
                        <div className={styles.emptyState}>Esta colección todavía tiene 0 archivos.</div>
                      ) : (
                        <div className={styles.filesGrid}>
                          {prod.files.map((file) => {
                            const previewSrc = resolveProductionMediaUrl(file.previewUrl);
                            const downloadHref = resolveProductionMediaUrl(file.downloadUrl);
                            const fileKey = `${prod.id}:${file.id}`;

                            return (
                              <div key={file.id} className={styles.mediaCard}>
                                <button
                                  type="button"
                                  className={styles.mediaThumbBtn}
                                  onClick={() => {
                                    if (file.kind === "zip") {
                                      window.open(downloadHref, "_blank", "noopener,noreferrer");
                                      return;
                                    }
                                    setLightboxFile(file);
                                  }}
                                  title={file.kind === "zip" ? "Descargar ZIP" : "Abrir vista previa"}
                                >
                                  {previewSrc && file.kind !== "zip" ? (
                                    <img
                                      className={styles.mediaThumbImg}
                                      src={previewSrc}
                                      alt={file.originalName}
                                      loading="lazy"
                                    />
                                  ) : (
                                    <span className={styles.videoPlaceholder}>
                                      {productionKindLabel(file.kind)}
                                    </span>
                                  )}
                                  {file.kind === "video" ? (
                                    <>
                                      <span className={styles.videoBadge}>Video</span>
                                      <span className={styles.playOverlay} aria-hidden="true">
                                        ▶
                                      </span>
                                    </>
                                  ) : null}
                                  {file.kind === "zip" ? (
                                    <span className={styles.videoBadge}>ZIP</span>
                                  ) : null}
                                </button>

                                <div className={styles.mediaBody}>
                                  <p className={styles.mediaName} title={file.originalName}>
                                    {file.originalName}
                                  </p>
                                  <span className={styles.fileSize}>{formatFileSize(file.size)}</span>
                                  <div className={styles.mediaFoot}>
                                    <a className={styles.downloadLink} href={downloadHref}>
                                      Descargar
                                    </a>
                                    <button
                                      type="button"
                                      className={styles.smallRemoveBtn}
                                      disabled={deletingFileKey === fileKey}
                                      onClick={() => handleDeleteSingleFile(prod, file)}
                                    >
                                      {deletingFileKey === fileKey ? "…" : "Quitar"}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal de entrega con botón Copiar */}
      {shareModal ? (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-modal-title"
          onClick={() => setShareModal(null)}
        >
          <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <h3 id="share-modal-title" className={styles.modalTitle}>
              Material listo para compartir
            </h3>
            <p className={styles.modalSubtitle}>
              Copia este mensaje y envíaselo a tu cliente para que descargue sus archivos originales.
            </p>
            <pre className={styles.messageBox}>
              {buildDeliveryShareMessage(shareModal.reference, shareModal.pin)}
            </pre>
            <div className={styles.modalActions}>
              <button type="button" className={styles.secondaryBtn} onClick={() => setShareModal(null)}>
                Cerrar
              </button>
              <button type="button" className={styles.primaryBtn} onClick={handleCopyShareMessage}>
                {copied ? "¡Copiado!" : "Copiar"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Lightbox de vista previa en Admin */}
      {lightboxFile ? (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="Vista previa de archivo"
          onClick={() => setLightboxFile(null)}
        >
          <div className={styles.lightboxCard} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxTop}>
              <p className={styles.lightboxName}>
                {lightboxFile.originalName} · {formatFileSize(lightboxFile.size)}
              </p>
              <div className={styles.lightboxActions}>
                <a className={styles.downloadLink} href={resolveProductionMediaUrl(lightboxFile.downloadUrl)}>
                  Descargar original
                </a>
                <button
                  type="button"
                  className={styles.lightboxCloseBtn}
                  onClick={() => setLightboxFile(null)}
                >
                  Cerrar
                </button>
              </div>
            </div>
            <div className={styles.lightboxStage}>
              {lightboxFile.kind === "video" ? (
                <video
                  className={styles.lightboxVideo}
                  src={resolveProductionMediaUrl(lightboxFile.streamUrl)}
                  poster={resolveProductionMediaUrl(lightboxFile.previewUrl) || undefined}
                  controls
                  playsInline
                />
              ) : lightboxFile.kind === "zip" ? (
                <div className={styles.zipLightbox}>
                  <p className={styles.zipLightboxTitle}>Archivo ZIP</p>
                  <p className={styles.zipLightboxCopy}>
                    Este paquete se entrega sin miniatura. Descarga el original completo.
                  </p>
                  <a
                    className={styles.downloadLink}
                    href={resolveProductionMediaUrl(lightboxFile.downloadUrl)}
                  >
                    Descargar ZIP
                  </a>
                </div>
              ) : (
                <img
                  className={styles.lightboxImg}
                  src={resolveProductionMediaUrl(lightboxFile.previewUrl)}
                  alt={lightboxFile.originalName}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
