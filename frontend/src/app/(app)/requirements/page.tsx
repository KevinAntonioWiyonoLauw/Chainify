"use client";

import { useCallback, useMemo, useState, type FormEvent } from "react";
import { ClipboardList, Plus } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/chainify/empty-state";
import { PodGate } from "@/components/chainify/pod-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { deleteRequirement, describeSkipped, listRequirements, publishIndex, saveRequirement, type RepositoryContext, type RequirementInput } from "@/lib/chainify/repository";
import { useOwner } from "@/lib/chainify/use-owner";
import { usePodList } from "@/lib/chainify/use-pod-list";
import { LISTING_CATEGORIES, LISTING_UNITS, type Requirement } from "@/lib/chainify/vocab";
import { useSolidSession } from "@/lib/solid/use-solid-session";

const EMPTY_DRAFT: RequirementInput = {
  title: "", category: "", description: "", quantity: "", unit: "kg",
  targetPrice: "", currency: "IDR", location: "", neededBy: "", visibility: "private",
};
const INPUTS = [
  ["title", "Judul", "text"], ["quantity", "Jumlah", "text"], ["location", "Lokasi kasar", "text"],
  ["neededBy", "Dibutuhkan pada", "date"], ["targetPrice", "Target harga", "text"], ["currency", "Mata uang", "text"],
] as const;
const SELECT = "h-control-md rounded-control border border-input bg-(--control) px-2.5 text-body";

async function refreshPublicIndex(ctx: RepositoryContext) {
  try {
    const result = await publishIndex(ctx);
    if (!result.registered) {
      toast.warning("Indeks ditulis, tapi belum bisa ditemukan lewat direktori node.");
    }
  } catch (cause) {
    toast.warning("Indeks publik gagal diperbarui. Coba perbarui dari halaman Profil usaha.", {
      description: cause instanceof Error ? cause.message : undefined,
    });
  }
}

export default function RequirementsPage() {
  const owner = useOwner(useSolidSession());
  const ctx = useMemo(() => owner.status === "ready"
    ? { storage: owner.storage, webId: owner.webId } : null, [owner]);
  const load = useCallback(() => listRequirements(ctx!), [ctx]);
  const { value, loading, error, reload } = usePodList(ctx ? load : null, ctx?.storage ?? "");
  const [draft, setDraft] = useState<RequirementInput | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  function update<K extends keyof RequirementInput>(key: K, value: RequirementInput[K]) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ctx || !draft || busy) return;
    const title = draft.title.trim();
    if (!title) {
      toast.error("Isi judul permintaan.");
      return;
    }
    setBusy(true);
    try {
      await saveRequirement(ctx, { ...draft, title });
      setDraft(null);
      reload();
      toast.success(draft.id ? "Permintaan diperbarui." : "Permintaan tersimpan di Pod.");
      if (draft.visibility === "discoverable" ||
          value?.requirements.some((item) => item.id === draft.id && item.visibility === "discoverable")) {
        await refreshPublicIndex(ctx);
      }
    } catch (cause) {
      toast.error("Permintaan gagal disimpan.", {
        description: cause instanceof Error ? cause.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: Requirement) {
    if (!ctx || busy) return;
    setBusy(true);
    try {
      await deleteRequirement(ctx, item.id);
      setConfirmId(null);
      if (draft?.id === item.id) setDraft(null);
      reload();
      toast.success("Permintaan dihapus.");
      if (item.visibility === "discoverable") await refreshPublicIndex(ctx);
    } catch (cause) {
      toast.error("Permintaan gagal dihapus.", {
        description: cause instanceof Error ? cause.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div>
          <h1>Permintaan</h1>
          <p className="page-lead mt-1.5">Catat kebutuhan usaha di Pod. Target harga tetap di dokumen milik Anda.</p>
        </div>
        {ctx && <Button size="sm" disabled={!!draft || busy} onClick={() => setDraft({ ...EMPTY_DRAFT })}>
          <Plus aria-hidden /> Permintaan baru
        </Button>}
      </div>
      <PodGate owner={owner}>
        {() => <>
          {draft && (
            <Card>
              <CardHeader><CardTitle>{draft.id ? "Ubah permintaan" : "Permintaan baru"}</CardTitle></CardHeader>
              <CardContent>
                <form className="flex flex-col gap-4" onSubmit={(event) => void save(event)}>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {INPUTS.map(([key, label, type]) => (
                      <div key={key} className="flex flex-col gap-2">
                        <Label htmlFor={`demand-${key}`}>{label}</Label>
                        <Input id={`demand-${key}`} type={type} required={key === "title"}
                          value={draft[key]} onChange={(event) => update(key, event.target.value)} />
                      </div>
                    ))}
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="demand-category">Kategori</Label>
                      <select className={SELECT} id="demand-category" value={draft.category}
                        onChange={(event) => update("category", event.target.value)}>
                        <option value="">Pilih kategori</option>
                        {LISTING_CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                      </select>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="demand-unit">Satuan</Label>
                      <select className={SELECT} id="demand-unit" value={draft.unit}
                        onChange={(event) => update("unit", event.target.value as Requirement["unit"])}>
                        {LISTING_UNITS.map((unit) => <option key={unit}>{unit}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="demand-description">Deskripsi</Label>
                    <Textarea id="demand-description" value={draft.description} onChange={(event) => update("description", event.target.value)} />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="demand-visibility">Visibilitas</Label>
                    <select className={SELECT} id="demand-visibility" value={draft.visibility}
                      onChange={(event) => update("visibility", event.target.value as Requirement["visibility"])}>
                      <option value="private">Privat</option>
                      <option value="discoverable">Bisa ditemukan</option>
                    </select>
                  </div>
                  <div className="action-rail">
                    <Button type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan ke Pod"}</Button>
                    <Button type="button" variant="ghost" disabled={busy} onClick={() => setDraft(null)}>Batal</Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
          {error != null && <p role="alert" className="surface-quiet">
            {error instanceof Error ? error.message : "Permintaan tidak bisa dibaca."}
          </p>}
          {value?.skipped.length ? <p className="text-caption text-muted-foreground">
            Dokumen dilewati: {describeSkipped(value.skipped).join(", ")}
          </p> : null}
          {loading ? <Skeleton className="h-32 rounded-xl" /> : !error && !value?.requirements.length ? (
            <EmptyState icon={ClipboardList} title="Belum ada permintaan" description="Buat permintaan untuk mencatat barang atau jasa yang dibutuhkan." />
          ) : (
            <div className="grid-cards">
              {value?.requirements.map((item) => (
                <Card key={item.id} size="sm">
                  <CardHeader>
                    <CardTitle>{item.title}</CardTitle>
                    <CardDescription>{[item.category, item.location].filter(Boolean).join(" · ")}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2">
                    <Badge variant="outline" className="w-fit">{item.visibility === "private" ? "Privat" : "Bisa ditemukan"}</Badge>
                    {item.quantity && <p>{item.quantity} {item.unit}</p>}
                    {item.neededBy && <p>Dibutuhkan {item.neededBy}</p>}
                    {item.description && <p>{item.description}</p>}
                    <div className="action-rail">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setDraft(item)}>Ubah</Button>
                      {confirmId === item.id ? <>
                        <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove(item)}>Konfirmasi hapus</Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmId(null)}>Batal</Button>
                      </> : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmId(item.id)}>Hapus</Button>}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </>}
      </PodGate>
    </div>
  );
}
