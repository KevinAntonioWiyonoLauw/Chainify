"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { ActiveSessions } from "@/components/block/active-sessions";
import type { ActiveSession } from "@/components/block/active-sessions";
import { PodStatusCard } from "@/components/chainify/pod-status-card";
import { PodSummaryCard } from "@/components/chainify/pod-summary-card";
import { ProtectedNotice } from "@/components/chainify/protected-notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { probePod } from "@/lib/chainify/api";
import type { RepositoryContext } from "@/lib/chainify/repository";
import type { PodProbeResponse } from "@/lib/chainify/types";
import { useOwner } from "@/lib/chainify/use-owner";
import { useSolidSession } from "@/lib/solid/use-solid-session";

export default function DashboardPage() {
  const session = useSolidSession();
  const owner = useOwner(session);
  const storage = owner.status === "ready" ? owner.storage : null;

  // Reachability of the owner's own Pod root, probed by the stateless node. This is a
  // point-in-time observation, not a history: Phase 1 keeps no uptime record.
  const [probe, setProbe] = useState<PodProbeResponse | null>(null);
  const [probedFor, setProbedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!storage) return;
    const controller = new AbortController();
    probePod(storage, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setProbe(result);
        setProbedFor(storage);
      })
      .catch(() => {
        // An unreachable node leaves the probe undetermined; only the async callback
        // updates state so the effect body never triggers a cascading render.
        if (controller.signal.aborted) return;
        setProbe(null);
        setProbedFor(storage);
      });
    return () => controller.abort();
  }, [storage]);

  // A result from a previous storage must not be shown while the current one probes.
  const probeStatus =
    !storage
      ? "no_storage"
      : probedFor !== storage
        ? "loading"
        : probe
          ? "ready"
          : "error";

  // The Pod provider owns session revocation. This list is local to the
  // current browser session only; it is not a provider-wide device list.
  const sessions = useMemo<ActiveSession[]>(() => {
    if (!session.isLoggedIn || !session.sessionId) return [];
    return [
      {
        id: session.sessionId,
        device: "laptop",
        name: "This browser — Solid-OIDC session",
        lastActiveAt:
          (probeStatus === "ready" ? probe?.checkedAt : undefined) ??
          new Date().toISOString(),
        current: true,
      },
    ];
  }, [session, probe, probeStatus]);

  const probeState =
    probeStatus === "ready"
      ? probe?.reachable
        ? "Reachable"
        : "Unreachable"
      : probeStatus === "error"
        ? "Unknown"
        : probeStatus === "no_storage"
          ? "No storage"
          : "Checking";

  // The summary card reads the Pod through the same owner resolution every other page
  // uses, so it appears at the same moment the session becomes usable.
  const podContext = useMemo<RepositoryContext | null>(
    () =>
      owner.status === "ready"
        ? { storage: owner.storage, webId: owner.webId }
        : null,
    [owner],
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="page-header">
        <div className="max-w-2xl">
          <h1>Workspace overview</h1>
          <p className="page-lead mt-1.5">
            Live Solid identity, Pod resolution, and Pod connectivity. No
            business data is cached into a central database.
          </p>
        </div>
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/pod" />}>
          Open Pod access
          <ArrowUpRight aria-hidden />
        </Button>
      </div>

      {session.status === "loading" && (
        <div className="grid-dashboard" aria-label="Loading workspace">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      )}

      {session.status === "anonymous" && (
        <ProtectedNotice
          reason={session.webId ? "session-missing" : "session-required"}
        />
      )}

      {session.status === "authenticated" && session.webId && (
        <>
          <div className="grid-dashboard">
            {podContext ? (
              <PodSummaryCard ctx={podContext} />
            ) : (
              <Card>
                <CardHeader>
                  <CardTitle>Isi Pod Anda</CardTitle>
                  <CardDescription>
                    Menunggu storage Pod ditemukan dari WebID Anda…
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Skeleton className="h-24 w-full rounded-control" />
                </CardContent>
              </Card>
            )}

            <PodStatusCard webId={session.webId} />
          </div>

          <div className="grid-dashboard">
            <Card>
              <CardHeader>
                <CardTitle>Pod connectivity</CardTitle>
                <CardDescription className="break-words">
                  {storage
                    ? `${storage} — last probe.`
                    : "Menunggu alamat Pod Anda terbaca dari WebID…"}
                </CardDescription>
                <CardAction>
                  <Badge variant="secondary" className="gap-1.5 font-normal">
                    <span
                      aria-hidden
                      className={
                        probeStatus === "ready" && probe?.reachable
                          ? "status-dot status-dot-ok"
                          : "status-dot"
                      }
                    />
                    {probeState}
                  </Badge>
                </CardAction>
              </CardHeader>
              <CardContent>
                {probeStatus === "ready" && probe ? (
                  <dl className="text-body">
                    <div className="metric-row">
                      <dt className="metric-label">Status code</dt>
                      <dd className="metric-value">{probe.statusCode ?? "—"}</dd>
                    </div>
                    <div className="metric-row">
                      <dt className="metric-label">Latency</dt>
                      <dd className="metric-value">
                        {probe.latencyMs != null ? `${probe.latencyMs} ms` : "—"}
                      </dd>
                    </div>
                    <div className="metric-row">
                      <dt className="metric-label">Content type</dt>
                      <dd className="metric-value">{probe.contentType ?? "—"}</dd>
                    </div>
                    {probe.reason && (
                      <div className="metric-row">
                        <dt className="metric-label">Reason</dt>
                        <dd className="metric-value">{probe.reason}</dd>
                      </div>
                    )}
                    <div className="metric-row">
                      <dt className="metric-label">Checked at</dt>
                      <dd className="metric-value metric-value-muted">
                        <time dateTime={probe.checkedAt}>{probe.checkedAt}</time>
                      </dd>
                    </div>
                  </dl>
                ) : probeStatus === "error" ? (
                  <p className="text-body text-muted-foreground">
                    Node Chainify tidak dapat dihubungi untuk memeriksa Pod Anda.
                  </p>
                ) : (
                  <Skeleton className="h-24 w-full" />
                )}
                <p className="mt-4 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">
                  Titik waktu ini hanya satu probe nyata dari node Chainify; Chainify
                  tidak menyimpan riwayat uptime.
                </p>
              </CardContent>
            </Card>
          </div>

          <ActiveSessions
            sessions={sessions}
            heading="Current Solid session"
            headingLevel={2}
            description="Your browser's DPoP-bound session. Revocation is owned by the Pod provider; this list reflects only this browser."
          />
        </>
      )}
    </div>
  );
}
