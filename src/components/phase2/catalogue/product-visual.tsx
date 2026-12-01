"use client";

import { useEffect, useState } from "react";
import { ProductArt } from "../../home/product-art";
import { Icon } from "../../home/icons";
import { illustrationKind } from "./contracts";

export function ProductVisual({ name, categorySlug, fileId, buyerCompanyId }: { name: string; categorySlug?: string; fileId?: string; buyerCompanyId?: string }) {
  const kind = illustrationKind(categorySlug);
  const [image, setImage] = useState(""), [loading, setLoading] = useState(!!fileId), [failed, setFailed] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    setImage(""); setFailed(false); setLoading(!!fileId);
    if (fileId) void (async () => {
      try {
        const response = await fetch(`/api/browser/files/${encodeURIComponent(fileId)}/download${buyerCompanyId ? `?buyer_company_id=${encodeURIComponent(buyerCompanyId)}` : ""}`, {
          credentials: "same-origin", cache: "no-store", headers: { "x-pt-browser": "1" }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        });
        if (!response.ok || !/^image\/(png|jpeg|webp)(;|$)/i.test(response.headers.get("content-type") ?? "")) throw new Error("Image unavailable");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob); setImage(objectUrl);
      } catch { if (!controller.signal.aborted) setFailed(true); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [fileId, buyerCompanyId, revision]);
  const showImage = !!image && !failed;
  return <figure className={`p2-catalogue-visual${kind ? ` tone-${kind}` : ""}${!showImage && !kind ? " p2-catalogue-visual-unknown" : ""}`}>
    {showImage ? <img src={image} alt={name} width={600} height={460} onError={() => setFailed(true)} /> : kind ? <ProductArt kind={kind} /> : <Icon name="layers" />}
    <figcaption><span>{showImage ? "Supplier image" : kind ? "Illustration" : "Image unavailable"}</span>{!showImage && kind && <span className="sr-only">Original category artwork, not a photograph of {name}.</span>}{loading && <span role="status">Loading supplier image…</span>}{failed && <button type="button" className="text-button" onClick={() => setRevision(value => value + 1)}>Retry image</button>}</figcaption>
  </figure>;
}
