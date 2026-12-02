"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, MessageSquare } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchListingDocument } from "@/lib/chainify/api";
import { setRfqPrefill } from "@/lib/chainify/handoff";
import type { ListingDocumentResponse } from "@/lib/chainify/types";

export function PublicListingDetail({ url, indexUrl }: { url: string; indexUrl?: string }) {
  const [listing, setListing] = useState<ListingDocumentResponse | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchListingDocument(url, controller.signal, indexUrl)
      .then((document) => {
        if (!controller.signal.aborted) setListing(document);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Listing tidak bisa dibaca.");
      });
    return () => controller.abort();
  }, [url, indexUrl]);

  const title = listing?.name || "Detail listing";
  const demand = listing?.kind === "demand" || listing?.kind === "requirement";
  const seller = listing?.webId;
  return (
    <div className="flex flex-col gap-4">
      <Link href="/discover" className={buttonVariants({ variant: "ghost", className: "self-start" })}>
        <ArrowLeft aria-hidden /> Kembali ke Discovery
      </Link>
      <h1>{title}</h1>
      {error ? <p role="alert" className="surface-quiet">{error}</p> : listing ? (
        <Card>
          <CardHeader>
            <CardTitle>{demand ? "Permintaan" : "Penawaran"}</CardTitle>
            {listing.publisherName && <CardDescription>{listing.publisherName}</CardDescription>}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {listing.description && <p>{listing.description}</p>}
            <dl>
              <div className="metric-row"><dt className="metric-label">Kategori</dt><dd>{listing.category || "—"}</dd></div>
              <div className="metric-row"><dt className="metric-label">Lokasi</dt><dd>{listing.location || "—"}</dd></div>
              <div className="metric-row"><dt className="metric-label">Jumlah</dt><dd>{[listing.quantity, listing.unit].filter(Boolean).join(" ") || "—"}</dd></div>
            </dl>
            {!demand && seller && (
              <Link href="/rfq" className={buttonVariants({ className: "self-start" })} onClick={() => setRfqPrefill({
                counterpartyWebId: seller,
                sellerName: listing.publisherName,
                listingRef: listing.url,
                listingTitle: title,
                subject: `Permintaan: ${title}`,
                quantityNote: [listing.quantity, listing.unit].filter(Boolean).join(" "),
                body: "Mohon info harga dan ketersediaan.",
              })}>
                <MessageSquare aria-hidden /> Tanya penjual
              </Link>
            )}
          </CardContent>
        </Card>
      ) : <Skeleton className="h-48 rounded-xl" aria-label="Memuat listing" />}
    </div>
  );
}
