"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Compass,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldQuestion,
} from "lucide-react";
import { EmptyState } from "@/components/chainify/empty-state";
import { VerdictBadge } from "@/components/chainify/verdict-badge";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ChainifyApiError,
  getMeta,
  queryDiscovery,
  verifyDocument,
} from "@/lib/chainify/api";
import { setRfqPrefill, type RfqPrefill } from "@/lib/chainify/handoff";
import { saveRfqDrafts } from "@/lib/chainify/repository";
import { useOwner } from "@/lib/chainify/use-owner";
import type {
  DiscoveryEntry,
  DiscoveryOptions,
  DiscoveryResponse,
  VerificationResponse,
} from "@/lib/chainify/types";
import { LISTING_CATEGORIES } from "@/lib/chainify/vocab";
import { useSolidSession } from "@/lib/solid/use-solid-session";

const PARTICIPANTS_KEY = "chainify.discovery.participants";
const PAGE_SIZE = 24;
const SELECT_CLASS = "h-control-md rounded-control border border-input bg-(--control) px-2.5 text-body";

function entryKey(entry: DiscoveryEntry) {
  return `${entry.participant}|${entry.url}|${entry.title}`;
}

function publicListingHref(entry: DiscoveryEntry) {
  const slug = entry.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64);
  return {
    pathname: `/discover/${slug || "listing"}`,
    query: { url: entry.url, indexUrl: entry.participant },
  };
}

function splitLines(value: string): string[] {
  return value
    .split(/[\s,]+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * The participant set to query: the node's configured directory plus anything this
 * browser added by hand. Both are just index addresses — no listing is copied here.
 */
function mergeParticipants(directory: string[], manual: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of [...directory, ...manual]) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Extra participants are a browser preference, not Pod data: who this person chose to ask.
 * It is read once as the initial value rather than written from an effect.
 */
function initialManual(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(PARTICIPANTS_KEY) ?? "";
}

export default function DiscoverPage() {
  const owner = useOwner(useSolidSession());
  const router = useRouter();
  // null = the node's directory has not loaded yet; [] = loaded, but empty.
  const [directory, setDirectory] = useState<string[] | null>(null);
  const [manualText, setManualText] = useState(initialManual);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState("");
  const [kind, setKind] = useState("");
  const [result, setResult] = useState<DiscoveryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [selected, setSelected] = useState<Map<string, RfqPrefill>>(() => new Map());
  const [creating, setCreating] = useState(false);
  const [verification, setVerification] = useState<VerificationResponse | null>(
    null,
  );

  const autoRan = useRef(false);
  const applied = useRef<{ targets: string[]; keyword: string; options: DiscoveryOptions } | null>(null);

  // The node owns the default directory. Read it once when Discovery opens.
  useEffect(() => {
    const controller = new AbortController();
    getMeta(controller.signal)
      .then((meta) => {
        if (controller.signal.aborted) return;
        // An older node build may omit the field; never store `undefined`.
        setDirectory(Array.isArray(meta.discoveryDirectory) ? meta.discoveryDirectory : []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setDirectory([]);
      });
    return () => controller.abort();
  }, []);

  const participants = useMemo(
    () => mergeParticipants(directory ?? [], splitLines(manualText)),
    [directory, manualText],
  );
  // Defensive: never let an unexpected value reach `.length` in the render.
  const directoryList = directory ?? [];
  const directoryLoading = directory === null;

  const run = useCallback(
    async (targets: string[], keyword: string, options: DiscoveryOptions = {}, offset = 0) => {
      if (targets.length === 0) {
        toast.error("Belum ada peserta untuk dicari.");
        return;
      }
      setRunning(true);
      setError(null);
      setVerification(null);
      try {
        const response = await queryDiscovery(targets, keyword.trim(), undefined, {
          ...options, offset, limit: PAGE_SIZE,
        });
        applied.current = { targets, keyword, options };
        setResult((previous) => {
          if (!previous || offset === 0) return response;
          const entries = new Map(previous.entries.map((entry) => [entryKey(entry), entry]));
          for (const entry of response.entries) entries.set(entryKey(entry), entry);
          return { ...response, entries: [...entries.values()] };
        });
      } catch (cause) {
        if (offset === 0) setResult(null);
        setError(
          cause instanceof ChainifyApiError
            ? `${cause.message} (${cause.code})`
            : "Discovery gagal dijalankan.",
        );
      } finally {
        setRunning(false);
      }
    },
    [],
  );

  // Run once as soon as the directory is known and there is someone to ask. Deferred to a
  // microtask so the effect body never sets state synchronously (no cascading render).
  useEffect(() => {
    if (directory === null || participants.length === 0 || autoRan.current) return;
    autoRan.current = true;
    queueMicrotask(() => void run(participants, ""));
  }, [directory, participants, run]);

  const runManual = () => {
    autoRan.current = true;
    window.localStorage.setItem(PARTICIPANTS_KEY, manualText);
    void run(participants, query, { category, location, kind });
  };
  const nextOffset = (result?.offset ?? 0) + (result?.limit ?? PAGE_SIZE);
  const more = result?.total !== undefined && nextOffset < result.total;
  const loadMore = () => {
    const current = applied.current;
    if (!current || !more || running) return;
    void run(current.targets, current.keyword, current.options, nextOffset);
  };

  const verify = async (entry: DiscoveryEntry) => {
    if (!entry.url) return;
    setReading(entry.url);
    setVerification(null);
    try {
      const response = await verifyDocument(entry.url);
      setVerification(response);
    } catch (cause) {
      toast.error("Pemeriksaan dokumen gagal.", {
        description:
          cause instanceof ChainifyApiError
            ? `${cause.message} (${cause.code})`
            : "Dokumen tidak dapat dibaca.",
      });
    } finally {
      setReading(null);
    }
  };

  const peerName = (url: string) =>
    result?.peers.find((peer) => peer.indexUrl === url || peer.participant === url)
      ?.displayName ?? url;

  // The seller's WebID comes from the public index's ownerWebId, so the RFQ draft can
  // be addressed without the buyer typing it.
  const sellerWebIdFor = (entry: DiscoveryEntry): string =>
    result?.peers.find((peer) => peer.participant === entry.participant)?.webId ?? "";

  // Carry the chosen listing into the RFQ form. No Pod write here: it just prefills
  // /rfq so the buyer starts from the item they clicked.
  const rfqPrefill = (entry: DiscoveryEntry): RfqPrefill => ({
      listingTitle: entry.title,
      listingRef: entry.url,
      counterpartyWebId: sellerWebIdFor(entry),
      sellerName: entry.peer || (entry.participant ? peerName(entry.participant) : undefined),
      subject: `Permintaan: ${entry.title}`,
      quantityNote: [entry.quantity, entry.unit].filter(Boolean).join(" "),
      body: entry.quantity
        ? `Tertarik ${entry.quantity}${entry.unit ? " " + entry.unit : ""}. Mohon info harga dan ketersediaan.`
        : "Mohon info harga dan ketersediaan.",
  });

  const toggleSelection = (entry: DiscoveryEntry) => {
    const key = entryKey(entry);
    setSelected((previous) => {
      const next = new Map(previous);
      if (next.has(key)) next.delete(key);
      else next.set(key, rfqPrefill(entry));
      return next;
    });
  };

  const createDrafts = async () => {
    if (owner.status !== "ready" || creating || !selected.size) return;
    setCreating(true);
    try {
      const results = await saveRfqDrafts(owner, [...selected.values()]);
      const failed = new Set(results.filter((result) => !result.saved).map((result) => result.item));
      const saved = results.length - failed.size;
      setSelected(new Map([...selected].filter(([, item]) => failed.has(item))));
      if (failed.size > 0) {
        toast.warning(`${saved} draf tersimpan, ${failed.size} gagal. Coba ulang pilihan yang tersisa.`);
      } else {
        toast.success(`${saved} draf RFQ tersimpan.`);
        router.push("/rfq");
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div>
          <h1>Discovery</h1>
          <p className="page-lead mt-1.5">
            Node membaca public index dari tiap peserta, menggabungkannya sekali
            ini saja, lalu membuangnya. Tidak ada katalog di tengah dan tidak ada
            hasil yang disimpan.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {result && (
            <Badge variant="outline" className="font-normal">
              {result.entries.length} dari {result.total ?? result.entries.length} entri · {result.peers.length} peserta
            </Badge>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={runManual}
            disabled={running || participants.length === 0}
          >
            <RefreshCw aria-hidden className={running ? "animate-spin" : undefined} />
            {running ? "Membaca…" : "Muat ulang"}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Search aria-hidden className="size-4 text-muted-foreground" />
            Cari di seluruh peserta
          </CardTitle>
          <CardDescription>
            Hasil muncul otomatis dari daftar peserta node. Gunakan kata kunci
            untuk menyaring hasil.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex flex-1 flex-col gap-2">
              <Label htmlFor="query">Kata kunci (opsional)</Label>
              <Input
                id="query"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="kopi"
                onKeyDown={(event) => {
                  if (event.key === "Enter") runManual();
                }}
              />
            </div>
            <Button onClick={runManual} disabled={running || participants.length === 0}>
              {running ? (
                <RefreshCw aria-hidden className="animate-spin" />
              ) : (
                <Search aria-hidden />
              )}
              {running ? "Membaca…" : "Cari"}
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="discovery-category">Kategori</Label>
              <select id="discovery-category" className={SELECT_CLASS} value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">Semua kategori</option>
                {LISTING_CATEGORIES.map((item) => <option key={item}>{item}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="discovery-location">Lokasi</Label>
              <Input id="discovery-location" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Bandung" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="discovery-kind">Jenis</Label>
              <select id="discovery-kind" className={SELECT_CLASS} value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="">Semua jenis</option>
                <option value="offer">Penawaran</option>
                <option value="demand">Permintaan</option>
              </select>
            </div>
          </div>

          <details className="group rounded-control border border-border">
            <summary className="cursor-pointer list-none px-3 py-2 text-caption font-medium text-muted-foreground marker:hidden">
              Opsi lanjutan · peserta ({participants.length})
            </summary>
            <div className="flex flex-col gap-3 border-t border-border p-3">
              <div className="flex flex-col gap-1">
                <p className="text-caption font-medium">Direktori node</p>
                {directoryLoading ? (
                  <Skeleton className="h-4 w-2/3" />
                ) : directoryList.length === 0 ? (
                  <p className="text-caption text-muted-foreground">
                    Belum ada indeks terdaftar di node.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {directoryList.map((url) => (
                      <li
                        key={url}
                        className="break-all font-mono text-mono-micro text-muted-foreground"
                      >
                        {url}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <Label htmlFor="participants">Tambahkan URL indeks (opsional, satu per baris)</Label>
                <textarea
                  id="participants"
                  className="obsidian-scroll min-h-24 w-full resize-y rounded-control border border-input bg-(--control) p-2.5 font-mono text-mono-caption text-foreground shadow-control outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  spellCheck={false}
                  value={manualText}
                  onChange={(event) => setManualText(event.target.value)}
                  placeholder="https://pod.mitra.example/chainify/public/index.jsonld"
                  aria-describedby="participants-help"
                />
                <p id="participants-help" className="text-caption text-muted-foreground">
                  Harus URL <span className="font-mono">.../chainify/public/index.jsonld</span>,
                  bukan profil atau dokumen listing. Disimpan di browser ini saja; alamat
                  non-publik ditolak sebelum permintaan keluar, dan peserta yang gagal
                  tidak menggagalkan yang lain.
                </p>
                {splitLines(manualText).length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-fit"
                    onClick={() => setManualText("")}
                  >
                    Hapus semua peserta manual
                  </Button>
                )}
              </div>
            </div>
          </details>
        </CardContent>
      </Card>

      {error && (
        <Alert>
          <Compass aria-hidden />
          <AlertTitle>Discovery tidak berjalan</AlertTitle>
          <AlertDescription>
            <p>{error}</p>
          </AlertDescription>
        </Alert>
      )}

      {running && !result && (
        <div className="grid-cards" aria-label="Memuat hasil">
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      )}

      {!running && !result && !error && participants.length === 0 && !directoryLoading && (
        <EmptyState
          icon={Compass}
          title="Belum ada peserta"
          description="Indeks publik toko yang terdaftar akan muncul otomatis di sini."
          action={<Link className={buttonVariants({ variant: "outline" })} href="/profile">Buka Toko</Link>}
        />
      )}

      {verification && (
        <Card>
          <CardHeader>
            <CardTitle>Pemeriksaan dokumen</CardTitle>
            <CardDescription className="break-all">
              {verification.url}
            </CardDescription>
            <CardAction>
              <VerdictBadge verdict={verification.verdict} />
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <ul className="flex flex-col">
              {verification.checks.map((check) => (
                <li key={check.id} className="metric-row">
                  <span className="metric-label">{check.label}</span>
                  <span className="flex flex-col gap-1">
                    <Badge
                      variant={
                        check.result === "fail"
                          ? "destructive"
                          : check.result === "pass"
                            ? "secondary"
                            : "outline"
                      }
                      className="w-fit font-normal"
                    >
                      {check.result}
                    </Badge>
                    <span className="text-caption text-muted-foreground">
                      {check.detail}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="rounded-control border border-border bg-muted p-3">
              <p className="eyebrow flex items-center gap-1.5">
                <ShieldQuestion aria-hidden className="size-3" />
                Batas pemeriksaan
              </p>
              <ul className="mt-2 flex flex-col gap-1 text-caption text-muted-foreground">
                {verification.limits.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      )}

      {result && (
        <>
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2>Status peserta</h2>
              <span className="text-caption text-muted-foreground">
                Dibaca {new Date(result.queriedAt).toLocaleString("id-ID")}
              </span>
            </div>
            <div className="grid-cards">
              {result.peers.map((peer) => (
                <div key={peer.participant} className="surface-quiet">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-body font-medium">
                        {peer.displayName || "Tanpa nama"}
                      </p>
                      <p className="mt-1 break-all font-mono text-mono-micro text-muted-foreground">
                        {peer.indexUrl || peer.participant}
                      </p>
                    </div>
                    <Badge
                      variant={peer.reachable ? "secondary" : "destructive"}
                      className="gap-1.5 font-normal"
                    >
                      <span
                        aria-hidden
                        className={
                          peer.reachable ? "status-dot status-dot-ok" : "status-dot"
                        }
                      />
                      {peer.reachable ? "Terbaca" : "Gagal"}
                    </Badge>
                  </div>
                  {peer.reachable ? (
                    <p className="mt-3 text-caption text-muted-foreground">
                      {peer.entryCount ?? peer.entries.length} entri
                      {peer.publishedAt
                        ? ` · index dibuat ${new Date(peer.publishedAt).toLocaleDateString("id-ID")}`
                        : ""}
                    </p>
                  ) : (
                    <div className="mt-3 flex flex-col gap-1">
                      <p className="text-caption text-muted-foreground">
                        {peer.error || "Index tidak dapat dibaca."}
                        {peer.errorCode ? ` (${peer.errorCode})` : ""}
                      </p>
                      {!peer.participant.includes("/public/index") && (
                        <p className="text-caption text-muted-foreground/80">
                          Peserta harus URL public index (.../chainify/public/index.jsonld),
                          bukan profil atau dokumen listing.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>Hasil gabungan</h2>
              {selected.size > 0 && (
                <Button onClick={() => void createDrafts()} disabled={creating || owner.status !== "ready"}>
                  {creating ? "Membuat draf…" : `Buat RFQ untuk yang dipilih (${selected.size})`}
                </Button>
              )}
            </div>
            {result.entries.length === 0 ? (
              <EmptyState
                icon={Compass}
                title="Tidak ada entri"
                description="Peserta terbaca, tetapi tidak ada baris yang cocok. Index yang kosong biasanya berarti pemiliknya belum menandai apa pun sebagai bisa ditemukan."
              />
            ) : (
              <div className="grid-cards">
                {result.entries.map((entry) => (
                  <Card key={entryKey(entry)} size="sm">
                    <CardHeader>
                      <CardTitle>{entry.url && entry.kind !== "profile" ? (
                        <Link href={publicListingHref(entry)} className="hover:underline">
                          {entry.title}
                        </Link>
                      ) : entry.title}</CardTitle>
                      <CardDescription>
                        {entry.category || "Tanpa kategori"}
                        {entry.location ? ` · ${entry.location}` : ""}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                      <div className="flex flex-wrap gap-2">
                        {entry.kind && (
                          <Badge variant="outline" className="font-normal">
                            {entry.kind === "offer"
                              ? "Penawaran"
                              : entry.kind === "demand" || entry.kind === "requirement"
                                ? "Permintaan"
                                : entry.kind === "listing"
                                  ? "Listing"
                                  : entry.kind === "profile"
                                    ? "Profil"
                                    : entry.kind}
                          </Badge>
                        )}
                        {entry.quantity && (
                          <Badge variant="secondary" className="font-normal">
                            {entry.quantity} {entry.unit ?? ""}
                          </Badge>
                        )}
                      </div>

                      <p className="text-caption text-muted-foreground">
                        Dari{" "}
                        <span className="text-foreground">
                          {entry.peer ?? peerName(entry.participant ?? "")}
                        </span>
                      </p>

                      <div className="action-rail">
                        {entry.url && sellerWebIdFor(entry) && ["listing", "offer"].includes(entry.kind) && <Link
                          href="/rfq"
                          onClick={() => setRfqPrefill(rfqPrefill(entry))}
                          className={buttonVariants({ size: "sm" })}
                        >
                          <MessageSquare aria-hidden />
                          Tanya penjual
                        </Link>}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void verify(entry)}
                          disabled={reading !== null || !entry.url}
                        >
                          <ShieldQuestion aria-hidden />
                          {reading === entry.url ? "Memeriksa…" : "Periksa"}
                        </Button>
                      </div>
                      {owner.status === "ready" && entry.url && sellerWebIdFor(entry) &&
                        ["listing", "offer"].includes(entry.kind) && (
                          <label className="flex items-center gap-2 text-caption">
                            <input type="checkbox" checked={selected.has(entryKey(entry))}
                              disabled={creating} onChange={() => toggleSelection(entry)} />
                            Pilih untuk draf RFQ
                          </label>
                        )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
            {more && (
              <Button variant="outline" className="self-center" onClick={loadMore} disabled={running}>
                {running ? "Memuat…" : "Muat lebih banyak"}
              </Button>
            )}
          </section>

          <div className="surface-quiet">
            <p className="eyebrow">Catatan dari node</p>
            <ul className="mt-2 flex flex-col gap-1.5 text-caption text-muted-foreground">
              {result.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
