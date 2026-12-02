"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getHealth, getMeta, probePod } from "@/lib/chainify/api";
import type { HealthResponse, MetaResponse, PodProbeResponse } from "@/lib/chainify/types";

function Values({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div className="metric-row" key={label}>
          <dt className="metric-label">{label}</dt>
          <dd className="metric-value break-all">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function DiagnosticsPage() {
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [storage, setStorage] = useState("");
  const [probe, setProbe] = useState<PodProbeResponse | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled([getMeta(controller.signal), getHealth(controller.signal)])
      .then(([metaResult, healthResult]) => {
        if (controller.signal.aborted) return;
        if (metaResult.status === "fulfilled") setMeta(metaResult.value);
        if (healthResult.status === "fulfilled") setHealth(healthResult.value);
        setLoading(false);
      });
    return () => controller.abort();
  }, []);

  async function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (probing || !storage.trim()) return;
    setProbing(true);
    setProbeError("");
    setProbe(null);
    try {
      setProbe(await probePod(storage.trim()));
    } catch (cause) {
      setProbeError(cause instanceof Error ? cause.message : "Pod belum dapat diperiksa.");
    } finally {
      setProbing(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <h1>Diagnostik node</h1>
      {!loading && (!meta || !health) && (
        <p role="alert" className="surface-quiet">Sebagian data node tidak tersedia. Periksa apakah layanan API sedang berjalan.</p>
      )}
      <div className="grid-dashboard">
        <Card>
          <CardHeader><CardTitle>Kesehatan node</CardTitle></CardHeader>
          <CardContent>
            {health ? <Values rows={[
              ["Status", health.status], ["Layanan", health.service], ["Versi", health.version],
              ["Commit", health.commit], ["Uptime (detik)", health.uptimeSeconds],
            ]} /> : <p>{loading ? "Memuat…" : "Kesehatan node tidak tersedia."}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Konfigurasi node</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            {meta ? <>
              <Values rows={[
                ["Issuer", meta.issuer ?? "Mengikuti provider tiap akun"],
                ["Origin diizinkan", meta.allowedOrigins.join(", ")],
                ["Fetch allowlist", meta.fetchAllowlist.join(", ")],
                ["Batas peserta", meta.maxParticipants],
                ["Timeout fetch (ms)", meta.fetchTimeoutMs],
                ["Batas profil (byte)", meta.maxProfileBytes],
              ]} />
              <ul className="list-disc pl-5 text-caption text-muted-foreground">
                {meta.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            </> : <p>{loading ? "Memuat…" : "Konfigurasi node tidak tersedia."}</p>}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Periksa alamat Pod</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form onSubmit={(event) => void inspect(event)} className="flex flex-col gap-2">
            <Label htmlFor="probe-storage">URL storage</Label>
            <div className="flex flex-wrap gap-2">
              <Input id="probe-storage" type="url" className="w-full sm:flex-1" value={storage} onChange={(event) => setStorage(event.target.value)} placeholder="https://pod.example/akun/" required />
              <Button type="submit" disabled={probing}>{probing ? "Memeriksa…" : "Periksa Pod"}</Button>
            </div>
          </form>
          {probeError && <p role="alert">{probeError}</p>}
          {probe && <Values rows={[
            ["Alamat", probe.url], ["Status HTTP", probe.statusCode], ["Latensi (ms)", probe.latencyMs],
            ["Content-Type", probe.contentType], ["Reason", probe.reason], ["Detail", probe.detail],
          ]} />}
        </CardContent>
      </Card>
    </div>
  );
}
