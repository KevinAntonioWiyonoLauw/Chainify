import { PublicListingDetail } from "./public-listing-detail";

export const instant = false;

export default async function DiscoverListingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ url?: string | string[]; indexUrl?: string | string[] }>;
}) {
  const [{ id }, { url, indexUrl }] = await Promise.all([params, searchParams]);
  if (typeof url !== "string") return <p role="alert">Alamat listing tidak tersedia.</p>;
  const sourceIndex = typeof indexUrl === "string" ? indexUrl : undefined;
  return <PublicListingDetail key={`${id}|${url}|${sourceIndex}`} url={url} indexUrl={sourceIndex} />;
}
