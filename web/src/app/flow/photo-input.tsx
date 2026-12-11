"use client";

import Image from "next/image";
import { Expand, ImagePlus, LoaderCircle, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/provider";
import type { ClaimDraft } from "./studio-input";
import styles from "./studio.module.css";

export function PhotoInput({ draft, edit }: {
  draft: ClaimDraft;
  edit: (patch: Partial<ClaimDraft>) => void;
}) {
  const t = useT();
  const [preview, setPreview] = useState("");
  const [error, setError] = useState<"invalid" | "sampleFailed" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const sampleRequest = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!draft.file) { setPreview(""); return; }
    const url = URL.createObjectURL(draft.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [draft.file]);

  useEffect(() => () => sampleRequest.current?.abort(), []);

  function choose(file?: File) {
    if (!file) return;
    sampleRequest.current?.abort();
    setLoading(false);
    if (!file.type.startsWith("image/") || file.size === 0 || file.size > 6_000_000) {
      edit({ file: null, samplePhoto: false });
      setError("invalid");
      return;
    }
    setError(null);
    edit({ file, samplePhoto: false });
  }

  async function loadSample() {
    const controller = new AbortController();
    sampleRequest.current?.abort();
    sampleRequest.current = controller;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/samples/windscreen.jpg", { signal: controller.signal });
      if (!res.ok) throw new Error("Sample unavailable");
      const blob = await res.blob();
      if (!blob.type.startsWith("image/") || !blob.size || blob.size > 6_000_000) throw new Error("Invalid sample");
      if (controller.signal.aborted) return;
      edit({
        file: new File([blob], "windscreen.jpg", { type: blob.type, lastModified: 0 }),
        samplePhoto: true,
        photoPolicy: draft.photoPolicy || "POL-88341", photoDate: draft.photoDate || "2026-06-08",
        photoLocation: draft.photoLocation || "I-80 near Sacramento, CA",
      });
    } catch {
      if (!controller.signal.aborted) setError("sampleFailed");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <div className={styles.photoForm}>
      <input ref={fileInput} className={styles.fileInput} type="file" accept="image/*"
        aria-label={t("flow.photo.choose")}
        onChange={(e) => { choose(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
      {draft.file ? (
        <div className={styles.photoSelected}>
          {preview && <button className={styles.photoPreview} type="button" aria-label={t("flow.photo.expand")}
            onClick={() => photoDialog.current?.showModal()}>
            <Image src={preview} alt={t("flow.photo.alt")} unoptimized width={600} height={340} />
            <span><Expand size={14} aria-hidden="true" /></span>
          </button>}
          <div className={styles.photoMeta}>
            <div className={styles.fileInfo}>
              <strong>{draft.file.name}</strong>
              <span>{draft.samplePhoto ? t("flow.photo.sample") : draft.file.type}</span>
            </div>
            <button type="button" className={styles.iconButton} aria-label={t("flow.photo.remove")}
              onClick={() => { edit({ file: null, samplePhoto: false }); setError(null); }}>
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          {preview && <dialog ref={photoDialog} className={styles.photoDialog} aria-label={t("flow.photo.alt")}>
            <header><span>{draft.file.name}</span>
              <button type="button" className={styles.iconButton} aria-label={t("flow.photo.close")}
                onClick={() => photoDialog.current?.close()}><X size={18} aria-hidden="true" /></button>
            </header>
            <Image src={preview} alt={t("flow.photo.alt")} unoptimized width={1200} height={760} />
          </dialog>}
        </div>
      ) : (
        <>
          <button type="button" className={styles.dropzone} data-dragging={dragging}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); choose(e.dataTransfer.files[0]); }}>
            <ImagePlus size={24} strokeWidth={1.6} aria-hidden="true" />
            <strong>{t("flow.photo.choose")}</strong><span>{t("flow.photo.drop")}</span>
          </button>
          <button type="button" className={styles.sampleButton} disabled={loading} onClick={loadSample}>
            {loading ? <LoaderCircle className={styles.spin} size={14} /> : <Paperclip size={14} />}
            {t(loading ? "flow.photo.loading" : "flow.photo.example")}
          </button>
        </>
      )}
      {error && <p role="alert" className={styles.error}>{t(`flow.photo.${error}`)}</p>}
      <fieldset className={styles.photoFacts} disabled={loading}>
        <legend>{t("flow.photo.facts")}</legend>
        <p>{t("flow.photo.factsHelp")}</p>
        <div className={styles.fieldPair}>
          <label>{t("flow.photo.policy")}
            <input value={draft.photoPolicy} placeholder="POL-88341"
              onChange={(e) => edit({ photoPolicy: e.target.value })} />
          </label>
          <label>{t("flow.photo.date")}
            <input type="date" value={draft.photoDate} onChange={(e) => edit({ photoDate: e.target.value })} />
          </label>
        </div>
        <label>{t("flow.photo.location")}
          <input value={draft.photoLocation} placeholder={t("flow.photo.locationPlaceholder")}
            onChange={(e) => edit({ photoLocation: e.target.value })} />
        </label>
      </fieldset>
    </div>
  );
}
