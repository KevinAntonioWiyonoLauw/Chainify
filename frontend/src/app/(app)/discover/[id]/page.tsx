import { PublicListingDetail } from "./public-listing-detail";

export const instant = false;

export default async function DiscoverListingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ indexUrl?: string | string[] }>;
}) {
  const [{ id }, { indexUrl }] = await Promise.all([params, searchParams]);
  return <PublicListingDetail key={`${id}|${indexUrl}`} url={id} indexUrl={typeof indexUrl === "string" ? indexUrl : undefined} />;
}
